"""Ferramentas de desenho: paleta aurora, splat de partículas, bloom, texto e ondas.

Tudo é desenhado num espaço de projeto de 1080 x 1920 e escalado para a resolução de saída.
O buffer gráfico é float32 em luz linear (mistura aditiva); depois do tone mapping vira sRGB
e recebe as camadas de interface (texto, linhas), que ficam nítidas.
"""
from __future__ import annotations

from functools import lru_cache

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from numba import njit, prange
from scipy.ndimage import gaussian_filter

from ..config import FONTES

# --------------------------------------------------------------------------- cores
def hex_lin(h: str) -> np.ndarray:
    h = h.lstrip("#")
    srgb = np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255
    return srgb_para_linear(srgb)


def srgb_para_linear(c):
    c = np.asarray(c, dtype=np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def linear_para_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * np.power(c, 1 / 2.4) - 0.055)


TEXTO = "#EEF1F4"
TEXTO_2 = "#8B98A8"
TEXTO_3 = "#56616F"
FUNDO_TOPO = "#060A10"
FUNDO_BASE = "#020305"

# Paleta aurora por altura: âmbar nos graves, esmeralda / verde-água nos médios,
# turquesa e violeta / magenta nos agudos.
_PONTOS = [
    (0.00, "#FF9F3D"), (0.12, "#FFC15E"), (0.22, "#7BE08A"), (0.34, "#22E39A"),
    (0.50, "#2FF2C8"), (0.63, "#35D3F2"), (0.76, "#5B9DFF"), (0.88, "#9A6BFF"),
    (1.00, "#E055C8"),
]
_U = np.array([p[0] for p in _PONTOS], dtype=np.float32)
_C = np.stack([hex_lin(p[1]) for p in _PONTOS])
F_MIN, F_MAX = 40.0, 16000.0


def freq_para_u(f):
    f = np.clip(np.asarray(f, dtype=np.float64), F_MIN, F_MAX)
    return (np.log(f / F_MIN) / np.log(F_MAX / F_MIN)).astype(np.float32)


def paleta(u, sinal=None) -> np.ndarray:
    """Cor linear (N, 3) para u em [0, 1]. Sinal + puxa para o quente, - para o frio."""
    u = np.clip(np.asarray(u, dtype=np.float32), 0, 1)
    c = np.stack([np.interp(u, _U, _C[:, i]) for i in range(3)], axis=-1).astype(np.float32)
    if sinal is not None:
        s = np.asarray(sinal, dtype=np.float32)[..., None]
        quente = hex_lin("#FFF1C9")
        frio = hex_lin("#8FB6FF")
        c = np.where(s >= 0, 0.86 * c + 0.14 * quente * c.max(-1, keepdims=True),
                     0.80 * c + 0.20 * frio * c.max(-1, keepdims=True))
    return c


# --------------------------------------------------------------------------- tela
class Tela:
    def __init__(self, largura: int = 1080):
        self.s = largura / 1080.0
        self.W = int(round(1080 * self.s)) // 2 * 2
        self.H = int(round(1920 * self.s)) // 2 * 2
        self._fundo = None

    def p(self, v: float) -> float:
        return v * self.s

    def pi(self, v: float) -> int:
        return int(round(v * self.s))

    # zonas seguras do TikTok, no espaço de projeto
    SEGURA = dict(x0=64, x1=918, y0=196, y1=1440)

    def fundo(self) -> np.ndarray:
        if self._fundo is None:
            y = np.linspace(0, 1, self.H, dtype=np.float32)[:, None, None]
            a, b = hex_lin(FUNDO_TOPO), hex_lin(FUNDO_BASE)
            g = (1 - y) * a + y * b
            # brilho muito sutil atrás da área principal
            yy, xx = np.mgrid[0:self.H, 0:self.W].astype(np.float32)
            cx, cy = self.W * 0.45, self.H * 0.42
            r2 = ((xx - cx) / (self.W * 0.7)) ** 2 + ((yy - cy) / (self.H * 0.35)) ** 2
            g = g + np.exp(-r2)[..., None] * hex_lin("#0B2A2A") * 0.6
            self._fundo = np.broadcast_to(g, (self.H, self.W, 3)).astype(np.float32).copy()
        return self._fundo

    def novo(self) -> np.ndarray:
        return self.fundo().copy()


# --------------------------------------------------------------------------- splat
@njit(cache=True)
def _depositar(camada, x, y, cor):
    """Distribui cada partícula nos 4 pixels vizinhos (interpolação bilinear)."""
    H, W, C = camada.shape
    for i in range(x.size):
        xi, yi = x[i], y[i]
        if not (xi >= 0 and xi < W - 1 and yi >= 0 and yi < H - 1):
            continue
        x0, y0 = int(xi), int(yi)
        fx, fy = xi - x0, yi - y0
        w00, w01 = (1 - fx) * (1 - fy), fx * (1 - fy)
        w10, w11 = (1 - fx) * fy, fx * fy
        for c in range(C):
            v = cor[i, c]
            camada[y0, x0, c] += v * w00
            camada[y0, x0 + 1, c] += v * w01
            camada[y0 + 1, x0, c] += v * w10
            camada[y0 + 1, x0 + 1, c] += v * w11


def splat(img: np.ndarray, x, y, cor, sigma_px: float) -> None:
    """Soma partículas gaussianas (mesmo tamanho) no buffer linear `img` (H, W, 3); o pico
    de cada uma vale a sua cor (o brilho não depende do tamanho).

    Deposita as partículas numa grade (reduzida 2x ou 4x quando o núcleo é grande, já que
    uma gaussiana larga não tem detalhe fino), borra a grade inteira e amplia somando:
    custo O(pixels) em vez de O(partículas x núcleo)."""
    H, W, _ = img.shape
    x = np.asarray(x, dtype=np.float32).ravel()
    y = np.asarray(y, dtype=np.float32).ravel()
    cor = np.ascontiguousarray(np.broadcast_to(np.asarray(cor, dtype=np.float32), (x.size, 3)))
    if x.size == 0:
        return
    f = 1
    while f < 4 and sigma_px / (2 * f) >= 1.2:
        f *= 2
    if f == 1:
        camada = np.zeros((H, W, 3), np.float32)
        _depositar(camada, x, y, cor)
    else:
        camada = np.zeros((-(-H // f) + 1, -(-W // f) + 1, 3), np.float32)
        _depositar(camada, (x + 0.5) / f - 0.5, (y + 0.5) / f - 0.5, cor)
    sig = sigma_px / f
    if sig > 0.35:
        camada = gaussian_filter(camada, sigma=(sig, sig, 0), mode="constant", truncate=3.0)
        camada *= np.float32(2 * np.pi * sig ** 2)
    if f == 1:
        img += camada
    else:
        h, w = -(-H // f), -(-W // f)
        _amplia_somar(img, np.ascontiguousarray(camada[:h, :w]), np.float32(1.0))


# --------------------------------------------------------------------------- bloom
@njit(parallel=True, cache=True)
def _reduz_brilho(img, f, limiar):
    """Média de blocos f x f de max(img - limiar, 0)."""
    H, W, C = img.shape
    h, w = H // f, W // f
    out = np.zeros((h, w, C), np.float32)
    inv = np.float32(1.0 / (f * f))
    for i in prange(h):
        for j in range(w):
            for c in range(C):
                acc = np.float32(0.0)
                for di in range(f):
                    for dj in range(f):
                        v = img[i * f + di, j * f + dj, c] - limiar
                        if v > 0:
                            acc += v
                out[i, j, c] = acc * inv
    return out


@njit(parallel=True, cache=True)
def _amplia_somar(img, peq, forca):
    """img += forca * (peq ampliada por interpolação bilinear, centros alinhados)."""
    H, W, C = img.shape
    h, w, _ = peq.shape
    sy, sx = h / H, w / W
    for i in prange(H):
        fy = (i + 0.5) * sy - 0.5
        y0 = int(np.floor(fy))
        ty = fy - y0
        y1 = min(max(y0 + 1, 0), h - 1)
        y0 = min(max(y0, 0), h - 1)
        for j in range(W):
            fx = (j + 0.5) * sx - 0.5
            x0 = int(np.floor(fx))
            tx = fx - x0
            x1 = min(max(x0 + 1, 0), w - 1)
            x0 = min(max(x0, 0), w - 1)
            for c in range(C):
                a = peq[y0, x0, c] * (1 - tx) + peq[y0, x1, c] * tx
                b = peq[y1, x0, c] * (1 - tx) + peq[y1, x1, c] * tx
                img[i, j, c] += forca * (a * (1 - ty) + b * ty)


def ampliar(peq: np.ndarray, H: int, W: int) -> np.ndarray:
    out = np.zeros((H, W, peq.shape[2]), np.float32)
    _amplia_somar(out, np.ascontiguousarray(peq, dtype=np.float32), np.float32(1.0))
    return out


def bloom(img: np.ndarray, forca: float = 0.6, escalas=((4, 2.5, 0.5), (8, 3.0, 0.3), (16, 3.5, 0.2)),
          inplace: bool = False):
    """Bloom em 3 escalas (fator de redução, sigma na escala reduzida, peso). As três são
    somadas em 1/4 da resolução e ampliadas uma vez só."""
    img = np.ascontiguousarray(img, dtype=np.float32)
    H, W, _ = img.shape
    base = _reduz_brilho(img, 4, np.float32(0.02))
    acum = np.zeros_like(base)
    h, w, _ = base.shape
    for f, sig, peso in escalas:
        pequeno = base if f == 4 else _reduz_brilho(base, f // 4, np.float32(0.0))
        pequeno = gaussian_filter(pequeno, sigma=(sig, sig, 0), mode="constant")
        if f == 4:
            acum += peso * pequeno
        else:
            _amplia_somar(acum, pequeno.astype(np.float32), np.float32(peso))
    out = img if inplace else img.copy()
    _amplia_somar(out, acum, np.float32(forca))
    return out


_LUT_N = 16384
_LUT_SRGB = linear_para_srgb(np.linspace(0, 1, _LUT_N + 1)).astype(np.float32)


@njit(parallel=True, fastmath=True, cache=True)
def _tonemap_nb(img, expo, lut, out):
    H, W, _ = img.shape
    n = lut.size - 1
    for i in prange(H):
        for j in range(W):
            r = max(img[i, j, 0] * expo, 0.0)
            g = max(img[i, j, 1] * expo, 0.0)
            b = max(img[i, j, 2] * expo, 0.0)
            lum = max(r, max(g, b))
            if lum < 1e-7:
                out[i, j, 0] = lut[0]
                out[i, j, 1] = lut[0]
                out[i, j, 2] = lut[0]
                continue
            lt = 1.0 - np.exp(-lum)
            k = lt / lum
            r *= k
            g *= k
            b *= k
            e = min(max(lum - 1.2, 0.0) / (lum + 1e-6), 0.85)
            r += (lt - r) * e
            g += (lt - g) * e
            b += (lt - b) * e
            out[i, j, 0] = lut[min(int(r * n + 0.5), n)]
            out[i, j, 1] = lut[min(int(g * n + 0.5), n)]
            out[i, j, 2] = lut[min(int(b * n + 0.5), n)]


def tonemap(img: np.ndarray, exposicao: float = 1.0) -> np.ndarray:
    """Curva suave (1 - e^-x) com leve preservação de saturação; devolve sRGB [0,1].
    O que estoura vira branco de forma gradual (como filme)."""
    img = np.ascontiguousarray(img, dtype=np.float32)
    out = np.empty_like(img)
    _tonemap_nb(img, np.float32(exposicao), _LUT_SRGB, out)
    return out


# --------------------------------------------------------------------------- texto
@lru_cache(maxsize=None)
def fonte(nome: str, px: int) -> ImageFont.FreeTypeFont:
    arquivos = {
        "serif": "InstrumentSerif-Regular.ttf", "serif_i": "InstrumentSerif-Italic.ttf",
        "sans": "Poppins-Regular.ttf", "sans_m": "Poppins-Medium.ttf",
        "sans_sb": "Poppins-SemiBold.ttf", "mono": "IBMPlexMono-Regular.ttf",
        "mono_m": "IBMPlexMono-Medium.ttf", "mono_sb": "IBMPlexMono-SemiBold.ttf",
    }
    return ImageFont.truetype(str(FONTES / arquivos[nome]), max(px, 6))


def _hex_srgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


@lru_cache(maxsize=4096)
def rotulo(texto: str, nome_fonte: str, px: int, cor: str = TEXTO, espaco: float = 0.0):
    """Renderiza texto (com espaçamento entre letras opcional). Devolve (rgb, alfa, dx, dy).

    dx/dy: deslocamento do canto da imagem em relação à origem do texto (linha de base à
    esquerda), para posicionar com âncoras.
    """
    f = fonte(nome_fonte, px)
    asc, desc = f.getmetrics()
    if espaco == 0:
        larg = int(np.ceil(f.getlength(texto)))
    else:
        larg = int(np.ceil(sum(f.getlength(ch) for ch in texto) + espaco * px * (len(texto) - 1)))
    pad = int(px * 0.25) + 2
    im = Image.new("L", (larg + 2 * pad, asc + desc + 2 * pad), 0)
    d = ImageDraw.Draw(im)
    if espaco == 0:
        d.text((pad, pad), texto, font=f, fill=255)
    else:
        x = float(pad)
        for ch in texto:
            d.text((x, pad), ch, font=f, fill=255)
            x += f.getlength(ch) + espaco * px
    a = np.asarray(im, dtype=np.float32) / 255
    rgb = np.array(_hex_srgb(cor), dtype=np.float32) / 255
    return rgb, a, pad, pad + asc, larg, asc, desc


def colar_texto(frame: np.ndarray, tela: Tela, texto: str, x: float, y: float,
                nome_fonte: str = "sans", tam: float = 36, cor: str = TEXTO,
                alfa: float = 1.0, ancora: str = "esq", espaco: float = 0.0) -> float:
    """Desenha texto em `frame` (sRGB float). (x, y) = linha de base no espaço de projeto.
    ancora: esq | centro | dir. Devolve a largura em px de projeto."""
    if alfa <= 0.003 or not texto:
        return 0.0
    rgb, a, ox, oy, larg, *_ = rotulo(texto, nome_fonte, tela.pi(tam), cor, espaco)
    px = tela.p(x)
    if ancora == "centro":
        px -= larg / 2
    elif ancora == "dir":
        px -= larg
    X0 = int(round(px)) - ox
    Y0 = int(round(tela.p(y))) - oy
    compor(frame, rgb, a * alfa, X0, Y0)
    return larg / tela.s


def largura_texto(tela: Tela, texto: str, nome_fonte: str, tam: float, espaco: float = 0.0) -> float:
    return rotulo(texto, nome_fonte, tela.pi(tam), TEXTO, espaco)[4] / tela.s


def compor(frame: np.ndarray, rgb, alfa: np.ndarray, X0: int, Y0: int) -> None:
    """Mistura alfa de uma camada (cor única ou imagem rgb) em frame[Y0:, X0:]."""
    H, W, _ = frame.shape
    h, w = alfa.shape
    x0, y0 = max(X0, 0), max(Y0, 0)
    x1, y1 = min(X0 + w, W), min(Y0 + h, H)
    if x1 <= x0 or y1 <= y0:
        return
    a = alfa[y0 - Y0:y1 - Y0, x0 - X0:x1 - X0][..., None]
    alvo = frame[y0:y1, x0:x1]
    if np.ndim(rgb) == 1:
        alvo += (np.asarray(rgb, dtype=np.float32) - alvo) * a
    else:
        alvo += (rgb[y0 - Y0:y1 - Y0, x0 - X0:x1 - X0] - alvo) * a


def retangulo(frame: np.ndarray, tela: Tela, x0, y0, x1, y1, cor: str, alfa: float = 1.0) -> None:
    """Retângulo com bordas antisserrilhadas (cobertura fracionária)."""
    X0, X1, Y0, Y1 = tela.p(x0), tela.p(x1), tela.p(y0), tela.p(y1)
    xi0, xi1 = int(np.floor(X0)), int(np.ceil(X1))
    yi0, yi1 = int(np.floor(Y0)), int(np.ceil(Y1))
    if xi1 <= xi0 or yi1 <= yi0:
        return
    xs = np.arange(xi0, xi1, dtype=np.float32)
    ys = np.arange(yi0, yi1, dtype=np.float32)
    cx = np.clip(np.minimum(xs + 1, X1) - np.maximum(xs, X0), 0, 1)
    cy = np.clip(np.minimum(ys + 1, Y1) - np.maximum(ys, Y0), 0, 1)
    a = (cy[:, None] * cx[None, :]) * alfa
    compor(frame, np.array(_hex_srgb(cor), dtype=np.float32) / 255, a, xi0, yi0)


# --------------------------------------------------------------------------- ondas
def envelope_colunas(sinal: np.ndarray, n_colunas: int) -> tuple[np.ndarray, np.ndarray]:
    """Mínimo e máximo do sinal em cada coluna de pixel."""
    n = sinal.size
    bordas = np.linspace(0, n, n_colunas + 1).astype(np.int64)
    bordas[-1] = n
    lo = np.empty(n_colunas, dtype=np.float32)
    hi = np.empty(n_colunas, dtype=np.float32)
    for i in range(n_colunas):
        a, b = bordas[i], max(bordas[i + 1], bordas[i] + 1)
        seg = sinal[a:min(b, n)] if a < n else np.zeros(1)
        if seg.size == 0:
            seg = sinal[min(a, n - 1):min(a, n - 1) + 1]
        lo[i], hi[i] = seg.min(), seg.max()
    return lo, hi


def mascara_onda(lo: np.ndarray, hi: np.ndarray, altura_px: int, escala: float,
                 espessura_px: float = 1.2) -> np.ndarray:
    """Máscara alfa (altura, colunas) de uma forma de onda desenhada como faixa min/max."""
    meio = altura_px / 2
    ys = np.arange(altura_px, dtype=np.float32)[:, None] + 0.5
    topo = meio - hi[None, :] * escala * meio
    base = meio - lo[None, :] * escala * meio
    # garante espessura mínima e borda suave
    centro = (topo + base) / 2
    meia = np.maximum((base - topo) / 2, espessura_px / 2)
    d = np.abs(ys - centro) - meia
    return np.clip(0.5 - d, 0, 1).astype(np.float32)
