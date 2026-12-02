"""Gera os modelos ONNX do Ultra HD a partir dos pesos do Real-ESRGAN.

Uso:
    python3 -I scripts/build_model.py <pasta-com-os-.pth> public/model

Precisa de: numpy, onnx. Não precisa de PyTorch: os .pth são lidos com um
unpickler restrito (só aceita tensores), então nenhum código do arquivo é executado.

Pesos (BSD-3, xinntao/Real-ESRGAN, release v0.2.5.0):
  realesr-general-x4v3.pth      (remove ruído com força)
  realesr-general-wdn-x4v3.pth  (preserva ruído/textura)

Saída:
  weights-strong.bin / weights-soft.bin   float32, mesmo layout byte a byte, para o
                                          app misturar (a*forte + (1-a)*suave) no
                                          navegador, como o "denoise strength" do
                                          Real-ESRGAN.
  ultrahd-k{1,2,4}[-f16].onnx              grafo SRVGGNetCompact x4 seguido de média
                                          k×k (k=4 → mesmo tamanho da entrada do
                                          modelo, k=2 → 2×, k=1 → 4×). Os pesos ficam
                                          fora do grafo, em "weights.bin".
"""

import io
import pickle
import sys
import zipfile
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper

NUM_FEAT = 64
NUM_CONV = 32
SCALE = 4
WEIGHTS_NAME = "weights.bin"


class _Storage:
    def __init__(self, dtype, key):
        self.dtype, self.key = dtype, key


_DTYPES = {"FloatStorage": np.float32, "HalfStorage": np.float16}


def _rebuild_tensor_v2(storage, offset, size, stride, *_):
    return ("tensor", storage, offset, tuple(size), tuple(stride))


class _SafeUnpickler(pickle.Unpickler):
    def find_class(self, module, name):
        if module == "torch._utils" and name == "_rebuild_tensor_v2":
            return _rebuild_tensor_v2
        if module == "torch" and name in _DTYPES:
            return name
        if module == "collections" and name == "OrderedDict":
            import collections

            return collections.OrderedDict
        raise pickle.UnpicklingError(f"classe não permitida no .pth: {module}.{name}")

    def persistent_load(self, pid):
        kind, storage_type, key, _location, _numel = pid
        assert kind == "storage"
        return _Storage(_DTYPES[storage_type], key)


def load_pth(path):
    z = zipfile.ZipFile(path)
    root = z.namelist()[0].split("/")[0]
    obj = _SafeUnpickler(io.BytesIO(z.read(f"{root}/data.pkl"))).load()
    params = obj.get("params_ema") or obj.get("params") or obj
    out = {}
    for name, (_t, storage, offset, size, stride) in params.items():
        raw = np.frombuffer(z.read(f"{root}/data/{storage.key}"), dtype=storage.dtype)
        n = int(np.prod(size)) if size else 1
        arr = raw[offset : offset + n].reshape(size)
        expected = tuple(int(np.prod(size[i + 1 :])) for i in range(len(size)))
        assert stride == expected, f"{name}: tensor não contíguo"
        out[name] = arr.astype(np.float32)
    return out


def param_list(sd):
    """Parâmetros na ordem do grafo: (nome_onnx, chave_pth, forma_onnx)."""
    items = []
    n_layers = 2 + NUM_CONV * 2 + 1  # conv, prelu, (conv, prelu)*N, conv
    for i in range(n_layers):
        if f"body.{i}.bias" in sd:  # Conv2d
            items.append((f"conv{i}_w", f"body.{i}.weight", sd[f"body.{i}.weight"].shape))
            items.append((f"conv{i}_b", f"body.{i}.bias", sd[f"body.{i}.bias"].shape))
        else:  # PReLU: inclinação por canal → [C,1,1] para broadcast em NCHW
            c = sd[f"body.{i}.weight"].shape[0]
            items.append((f"prelu{i}_a", f"body.{i}.weight", (c, 1, 1)))
    assert len(sd) == len(items), "arquitetura inesperada"
    return items


def write_blob(sd, items, path):
    layout, buf, off = [], bytearray(), 0
    for name, key, shape in items:
        data = sd[key].reshape(shape).astype("<f4").tobytes()
        layout.append({"name": name, "offset": off, "length": len(data), "shape": list(shape)})
        buf += data
        off += len(data)
    Path(path).write_bytes(bytes(buf))
    return layout


def build_graph(layout, pool_k, fp16):
    ft = TensorProto.FLOAT16 if fp16 else TensorProto.FLOAT
    width = 2 if fp16 else 4
    inits, nodes = [], []
    for p in layout:
        tensor = TensorProto()
        tensor.name = p["name"]
        tensor.data_type = ft
        tensor.dims.extend(p["shape"])
        tensor.data_location = TensorProto.EXTERNAL
        for k, v in (
            ("location", WEIGHTS_NAME),
            ("offset", str(p["offset"] // 4 * width)),
            ("length", str(p["length"] // 4 * width)),
        ):
            e = tensor.external_data.add()
            e.key, e.value = k, v
        inits.append(tensor)

    # Upsample "nearest" da entrada (o atalho do SRVGGNetCompact) como conv 1×1 fixa:
    # canal c*16+j recebe a entrada c; o DepthToSpace (CRD) espalha nos 4×4 pixels.
    ident = np.zeros((3 * SCALE * SCALE, 3, 1, 1), dtype=np.float16 if fp16 else np.float32)
    for c in range(3):
        ident[c * SCALE * SCALE : (c + 1) * SCALE * SCALE, c] = 1
    inits.append(onnx.numpy_helper.from_array(ident, "base_w"))
    np_ft = np.float16 if fp16 else np.float32
    inits.append(onnx.numpy_helper.from_array(np.array(0, np_ft), "zero"))
    inits.append(onnx.numpy_helper.from_array(np.array(1, np_ft), "one"))

    x = "input"
    if fp16:
        nodes.append(helper.make_node("Cast", [x], ["x16"], to=TensorProto.FLOAT16))
        x = "x16"
    cur = x
    names = {p["name"] for p in layout}
    i = 0
    while f"conv{i}_w" in names or f"prelu{i}_a" in names:
        if f"conv{i}_w" in names:
            nodes.append(
                helper.make_node("Conv", [cur, f"conv{i}_w", f"conv{i}_b"], [f"h{i}"], pads=[1, 1, 1, 1], kernel_shape=[3, 3])
            )
        else:
            nodes.append(helper.make_node("PRelu", [cur, f"prelu{i}_a"], [f"h{i}"]))
        cur = f"h{i}"
        i += 1
    nodes.append(helper.make_node("Conv", [x, "base_w"], ["base"], kernel_shape=[1, 1]))
    nodes.append(helper.make_node("Add", [cur, "base"], ["sum"]))
    nodes.append(helper.make_node("DepthToSpace", ["sum"], ["up"], blocksize=SCALE, mode="CRD"))
    nodes.append(helper.make_node("Clip", ["up", "zero", "one"], ["clipped"]))
    cur = "clipped"
    if pool_k > 1:
        nodes.append(helper.make_node("AveragePool", [cur], ["pooled"], kernel_shape=[pool_k, pool_k], strides=[pool_k, pool_k]))
        cur = "pooled"
    if fp16:
        nodes.append(helper.make_node("Cast", [cur], ["output"], to=TensorProto.FLOAT))
    else:
        nodes.append(helper.make_node("Identity", [cur], ["output"]))

    graph = helper.make_graph(
        nodes,
        f"ultrahd_k{pool_k}{'_f16' if fp16 else ''}",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 3, "h", "w"])],
        [helper.make_tensor_value_info("output", TensorProto.FLOAT, [1, 3, "oh", "ow"])],
        inits,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], producer_name="ultra-hd")
    model.ir_version = 8
    return model


def main():
    src, dst = Path(sys.argv[1]), Path(sys.argv[2])
    dst.mkdir(parents=True, exist_ok=True)
    strong = load_pth(src / "realesr-general-x4v3.pth")
    soft = load_pth(src / "realesr-general-wdn-x4v3.pth")
    items = param_list(strong)
    assert param_list(soft) == items
    layout = write_blob(strong, items, dst / "weights-strong.bin")
    assert write_blob(soft, items, dst / "weights-soft.bin") == layout
    for k in (1, 2, 4):
        for fp16 in (False, True):
            m = build_graph(layout, k, fp16)
            name = f"ultrahd-k{k}{'-f16' if fp16 else ''}.onnx"
            onnx.save(m, dst / name)
    total = sum(p["length"] for p in layout) // 4
    print(f"ok: {len(items)} tensores, {total} parâmetros")


if __name__ == "__main__":
    main()
