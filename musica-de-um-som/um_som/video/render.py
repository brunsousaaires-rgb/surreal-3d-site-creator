"""Renderização: quadros em numpy enviados por pipe para o ffmpeg, com o áudio das cenas."""
from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from .. import audio as AU
from ..config import FS
from . import tela as T


def sobrepor_interface(frame: np.ndarray, tela: T.Tela, cena, t: float, t_total: float,
                       dur_total: float, n_cenas: int) -> None:
    """Barra de progresso fina e numeração discreta da cena (dentro da zona segura)."""
    x0, x1, y = 64, 918, 214
    T.retangulo(frame, tela, x0, y, x1, y + 3, "#8B98A8", 0.22)
    T.retangulo(frame, tela, x0, y, x0 + (x1 - x0) * min(t_total / dur_total, 1), y + 3, "#EEF1F4", 0.85)
    a = min(1.0, t / 0.4)
    if cena.numero == 0:  # o gancho fica limpo (é a capa do vídeo)
        return
    T.colar_texto(frame, tela, f"{cena.numero:02d}", 64, 262, "mono_m", 24, "#2FF2C8", a)
    T.colar_texto(frame, tela, f"/{n_cenas - 1:02d}", 98, 262, "mono", 24, T.TEXTO_3, a)
    if cena.rotulo:
        T.colar_texto(frame, tela, cena.rotulo, 160, 262, "sans_m", 22, T.TEXTO_2, a, espaco=0.2)


def montar_audio(cenas, fps: int = 60) -> np.ndarray:
    """Cada cena começa no seu quadro; áudio além da duração da cena (cauda) se soma ao
    começo da seguinte, para as transições não cortarem notas no meio."""
    inicios, acum = [], 0
    for c in cenas:
        inicios.append(int(round(acum / fps * FS)))
        acum += c.n_quadros(fps)
    total = int(round(acum / fps * FS))
    y = np.zeros((total, 2))
    for c, a0 in zip(cenas, inicios):
        a = c.audio()
        m = min(a.shape[0], total - a0)
        y[a0:a0 + m] += a[:m]
    return y


def renderizar(cenas, tela: T.Tela, saida: Path, fps: int = 60, crf: int = 16,
               preset: str = "slow", n_cenas_total: int = 8, audio_master: np.ndarray | None = None,
               progresso=None) -> dict:
    """Renderiza as cenas em sequência. Devolve informações de áudio (LUFS, pico)."""
    saida = Path(saida)
    saida.parent.mkdir(parents=True, exist_ok=True)
    for c in cenas:
        c.preparar()
    info = {}
    if audio_master is None:
        bruto = montar_audio(cenas, fps)
        audio_master, info = AU.masterizar(bruto)
    wav = saida.with_suffix(".audio.wav")
    AU.salvar(wav, audio_master)
    dur_total = sum(c.n_quadros(fps) for c in cenas) / fps
    cmd = ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", f"{tela.W}x{tela.H}", "-r", str(fps), "-i", "-", "-i", str(wav),
           "-c:v", "libx264", "-preset", preset, "-crf", str(crf), "-pix_fmt", "yuv420p",
           "-profile:v", "high", "-c:a", "aac", "-b:a", "320k", "-ar", str(FS),
           "-movflags", "+faststart", "-shortest", str(saida)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    t_ini = time.time()
    q_total = 0
    total_q = sum(c.n_quadros(fps) for c in cenas)
    try:
        for c in cenas:
            nq = c.n_quadros(fps)
            for i in range(nq):
                t = i / fps
                frame = c.desenhar(t)
                sobrepor_interface(frame, tela, c, t, q_total / fps, dur_total, n_cenas_total)
                proc.stdin.write((np.clip(frame, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes())
                q_total += 1
                if q_total % 60 == 0:
                    vel = q_total / (time.time() - t_ini)
                    if progresso is not None:
                        progresso(q_total / total_q)
                    sys.stdout.write(f"\r  quadro {q_total}/{total_q}  ({vel:.1f} q/s)   ")
                    sys.stdout.flush()
    finally:
        proc.stdin.close()
        proc.wait()
    print()
    if proc.returncode != 0:
        raise RuntimeError("ffmpeg falhou")
    wav.unlink(missing_ok=True)
    info["segundos_render"] = time.time() - t_ini
    return info


def quadro_png(cena, tela: T.Tela, t: float, caminho: Path, t_total=0.0, dur_total=1.0, n_cenas=8):
    from PIL import Image

    frame = cena.desenhar(t)
    sobrepor_interface(frame, tela, cena, t, t_total, dur_total, n_cenas)
    Image.fromarray((np.clip(frame, 0, 1) * 255 + 0.5).astype(np.uint8)).save(caminho)
