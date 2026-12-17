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
