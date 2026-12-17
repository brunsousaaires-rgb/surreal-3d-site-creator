"""Etapas do programa, chamadas por fazer_video.py."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import audio as AU
from . import mdct as M
from . import registros as R
from .config import FS, PASSADAS


@dataclass
class Entrada:
    som: Path
    musica: Path
    inicio_s: float
    duracao_s: float
    perfil: str
    saida: Path


def carregar_trecho(e: Entrada) -> tuple[np.ndarray, np.ndarray]:
    """Devolve (música inteira, trecho) estéreo a 48 kHz. O trecho ganha rampas curtas
    para não estalar (10 ms na entrada, 250 ms na saída)."""
    musica = AU.carregar(e.musica, 2)
    a = int(round(e.inicio_s * FS))
    b = a + int(round(e.duracao_s * FS))
    if a >= musica.shape[0]:
        raise ValueError(f"início ({e.inicio_s:.1f} s) depois do fim da música "
                         f"({musica.shape[0] / FS:.1f} s)")
    trecho = AU.rampas(musica[a:b], 0.01, 0.25)
    return musica, trecho


def nome_passada(k: int) -> str:
    return "todas" if k == 0 else f"{k:02d}_por_fatia"


def etapa_motor_a(e: Entrada, preview: bool = True) -> dict:
    """Motor A: MDCT, passadas 1/6/32/todas, um wav por passada, atoms_motor_a.npz."""
    from .motor_a import MotorA

    _, trecho = carregar_trecho(e)
    pasta = e.saida / "motor_a"
    pasta.mkdir(parents=True, exist_ok=True)
    A = MotorA(trecho)
    passadas = A.passadas()
    linhas, audios = [], {}
    for k in PASSADAS:
        y = A.sintetizar(passadas[k])
        audios[k] = y
        snr = M.snr_db(trecho, y)
        AU.salvar(pasta / f"passada_{nome_passada(k)}.wav", AU.normalizar_ganho(y)[0])
        linhas.append((k, R.tamanho(passadas[k]), snr))
    # teste obrigatório: a passada "todas" reconstrói com SNR > 60 dB
    snr_todas = linhas[-1][2]
    assert snr_todas > 60, f"reconstrução falhou: SNR {snr_todas:.1f} dB"
    meta = dict(motor="A", fs=FS, n=A.n, hop_s=A.hop_s, inicio_s=e.inicio_s,
                duracao_s=e.duracao_s, musica=str(e.musica), passadas=list(PASSADAS))
    R.salvar_npz(pasta / "atoms_motor_a.npz", {"trecho": passadas}, meta)
    print("\nMotor A (MDCT, janela seno 4096, 2048 coef./fatia, fatia = "
          f"{A.hop_s * 1000:.2f} ms)")
    print(f"{'passada':>10} {'cópias':>10} {'SNR (dB)':>10}")
    for k, n, snr in linhas:
        print(f"{nome_passada(k):>10} {n:>10,} {snr:>10.1f}".replace(",", "."))
    resultado = {"linhas": linhas, "snr_todas": snr_todas, "pasta": str(pasta)}
    if preview:
        resultado["preview"] = str(preview_cenas_2a5(A, passadas, audios, e, pasta))
    (pasta / "resumo.json").write_text(json.dumps(
        {"passadas": [{"k": k, "copias": n, "snr_db": round(s, 2)} for k, n, s in linhas]},
        ensure_ascii=False, indent=2))
    return resultado


def roteiro_passadas(ctx, motor, janela_s: float):
    """Cenas 3 a 5 (iguais para os dois motores)."""
    from .video import cenas as C

    hop = C.fmt_num(motor.hop_s * 1000, 1)
    return [
        C.CenaPassadas(ctx, 3, "PASSADA 1",
                       [(1, janela_s, "Passada 1", f"Uma cópia a cada {hop} milissegundos.")],
                       janela_s),
        C.CenaPassadas(ctx, 4, "PASSADAS 2 E 3",
                       [(6, janela_s, "Passada 2", "6 cópias por fatia."),
                        (32, janela_s, "Passada 3", "32 cópias por fatia.")], janela_s),
        C.CenaPassadas(ctx, 5, "TODAS",
                       [(0, janela_s + 1.0, "Todas", "Todas as alturas ao mesmo tempo.")],
                       janela_s + 1.0),
    ]


def preview_cenas_2a5(motor, passadas, audios, e: Entrada, pasta: Path, largura: int = 480) -> Path:
    from .video import cenas as C
    from .video import render as Rn
    from .video import tela as T

    tl = T.Tela(largura)
    ctx = C.Contexto(tl, motor, passadas, audios, e.duracao_s, nome_som="cosseno")
    ctx.extras["legenda_instante"] = "6 cópias da mesma onda, cada uma no seu tom."
    janela = min(6.0, e.duracao_s - 1.0)
    cenas = [C.CenaInstante(ctx)] + roteiro_passadas(ctx, motor, janela)
    destino = pasta / f"preview_cenas2a5_{largura}p.mp4"
    info = Rn.renderizar(cenas, tl, destino, fps=60, crf=18, preset="medium")
    print(f"preview: {destino}  ({info['lufs']:.1f} LUFS, {info['true_peak_dbtp']:.1f} dBTP)")
    return destino


# =============================================================================
# Etapa 2: Motor B — as 3 variações de 10 s (PARADA 1)
# =============================================================================
VARIACOES = {
    "1_cru": dict(atomo="cru", hop=2048, descricao="grão cru do ataque, fatias de 42,7 ms"),
    "2_afinado": dict(atomo="afinado", hop=2048,
                      descricao="grão excitando uma corda (Karplus-Strong), fatias de 42,7 ms"),
    "3_afinado_denso": dict(atomo="afinado", hop=1024,
                            descricao="afinado com o dobro de densidade: fatias de 21,3 ms"),
}
METODOS = ("nmf", "mp")
NOME_METODO = {"nmf": "NMF-KL + sinal por projeção", "mp": "matching pursuit no tempo"}


def preparar_atomos(e: Entrada, pasta: Path | None = None):
    from .atomo import atomo_afinado, atomo_cru, preparar_som

    som = preparar_som(e.som)
    atomos = {"cru": atomo_cru(som), "afinado": atomo_afinado(som)}
    if pasta is not None:
        AU.salvar(pasta / "som_x_preparado.wav", np.stack([som.original] * 2, 1) * 0.89)
        for nome, a in atomos.items():
            AU.salvar(pasta / f"atomo_{nome}.wav", np.stack([a.onda] * 2, 1) * 0.89)
    return som, atomos


def escolher_metodo(m: dict[str, dict]) -> tuple[str, str]:
    """Regra: LSD e SC (as métricas pedidas) decidem se concordarem. Se discordarem, desempata
    a maioria nas quatro (LSD, SC, croma, ataques)."""
    a, b = METODOS
    menor = lambda k: a if m[a][k] < m[b][k] else b  # noqa: E731
    maior = lambda k: a if m[a][k] > m[b][k] else b  # noqa: E731
    v_lsd, v_sc = menor("lsd_db"), menor("sc")
    if v_lsd == v_sc:
        return v_lsd, f"LSD e SC concordam ({NOME_METODO[v_lsd]})"
    votos = [v_lsd, v_sc, maior("croma"), maior("ataques")]
    ga = votos.count(a)
    if ga == 2:
        return v_sc, "empate 2 x 2; fica o melhor em SC"
    ven = a if ga > 2 else b
    return ven, (f"LSD prefere {v_lsd.upper()}, SC prefere {v_sc.upper()}; "
                 f"croma/ataques desempatam: {ven.upper()} ({votos.count(ven)} de 4)")


def etapa_variacoes(e: Entrada) -> dict:
    from .metricas import metricas, tabela
    from .motor_b import Dicionario, MotorB

    pasta = e.saida / "variacoes"
    pasta.mkdir(parents=True, exist_ok=True)
    _, trecho = carregar_trecho(e)
    som, atomos = preparar_atomos(e, pasta)
    print("\nSOM X preparado: %.2f s; ataque em %.1f ms" % (som.duracao_s, som.ataque / FS * 1000))
    for nome, a in atomos.items():
        print(f"  átomo {nome}: {a.onda.size / FS * 1000:.0f} ms, f_ref = {a.f_ref:.1f} Hz ({a.metodo_f})")
    dics = {nome: Dicionario(a) for nome, a in atomos.items()}
    linhas, resumo = [], {}
    for var, cfg in VARIACOES.items():
        print(f"\n== variação {var}: {cfg['descricao']}")
        res_var = {}
        for metodo in METODOS:
            B = MotorB(trecho, atomos[cfg["atomo"]], hop=cfg["hop"], metodo=metodo,
                       dic=dics[cfg["atomo"]])
            P = B.passadas()
            sub = pasta / var / metodo
            sub.mkdir(parents=True, exist_ok=True)
            ms = {}
            for k, reg in P.items():
                y = B.sintetizar(reg)
                AU.salvar(sub / f"passada_{nome_passada(k)}.wav", y)
                ms[k] = metricas(trecho, y)
                rot = "todas" if k == 0 else str(k)
                if metodo == "mp" and k == 0:
                    rot = f"todas ({B.k_mp_todas}/fatia)"
                linhas.append((f"{var} {metodo.upper()} K={rot}", ms[k] | {"n": R.tamanho(reg)}))
            meta = dict(motor="B", metodo=metodo, variacao=var, atomo=cfg["atomo"], hop=cfg["hop"],
                        hop_s=B.hop_s, f_ref=atomos[cfg["atomo"]].f_ref, fs=FS,
                        inicio_s=e.inicio_s, duracao_s=e.duracao_s, passadas=list(PASSADAS),
                        k_mp_todas=B.k_mp_todas)
            R.salvar_npz(sub / "atoms.npz", {"trecho": P}, meta)
            res_var[metodo] = ms
        venc, motivo = escolher_metodo({m: res_var[m][0] for m in METODOS})
        resumo[var] = {"vencedor": venc, "motivo": motivo,
                       "metricas": {m: {str(k): v for k, v in res_var[m].items()} for m in METODOS}}
        print(f"  -> {var}: {NOME_METODO[venc]} ({motivo})")
    # método do vídeo: o que vence mais variações
    contagem = {m: sum(r["vencedor"] == m for r in resumo.values()) for m in METODOS}
    metodo_final = max(contagem, key=contagem.get)
    outro = [m for m in METODOS if m != metodo_final][0]
    (pasta / "comparacao").mkdir(exist_ok=True)
    for var in VARIACOES:
        for m, destino in ((metodo_final, pasta / f"variacao_{var}.wav"),
                           (outro, pasta / "comparacao" / f"variacao_{var}_{outro}.wav")):
            y = AU.carregar(pasta / var / m / "passada_todas.wav", 2)
            # arquivos de escuta com o mesmo volume (-19 LUFS, só ganho) para comparar
            AU.salvar(destino, AU.normalizar_ganho(y, -19.0)[0])
    txt = tabela([(n, m) for n, m in linhas],
                 "Métricas contra o alvo (trecho de %.1f s). LSD e SC: menor é melhor; "
                 "croma e ataques: maior é melhor." % e.duracao_s)
    txt += "\n\n" + "\n".join(f"{v}: {NOME_METODO[r['vencedor']]} — {r['motivo']}"
                              for v, r in resumo.items())
    txt += f"\n\nMétodo escolhido para as variações: {NOME_METODO[metodo_final]} " \
           f"(vence {contagem[metodo_final]} de {len(VARIACOES)} variações)"
    txt += "\nArquivos de escuta (variacao_*.wav e comparacao/) igualados em -19 LUFS."
    print("\n" + txt)
    (pasta / "metricas.txt").write_text(txt + "\n")
    (pasta / "metricas.json").write_text(json.dumps(
        {"metodo_final": metodo_final, "variacoes": resumo,
         "atomos": {n: {"f_ref": a.f_ref, "metodo": a.metodo_f, "ms": a.onda.size / FS * 1000,
                        **{k: v for k, v in a.info.items()}} for n, a in atomos.items()}},
        ensure_ascii=False, indent=2, default=float))
    return {"metodo_final": metodo_final, "resumo": resumo, "texto": txt}
