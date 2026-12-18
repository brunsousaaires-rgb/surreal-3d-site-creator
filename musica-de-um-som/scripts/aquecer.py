"""Roda um vídeo minúsculo (voz sintética + música sintética de 5 s) para compilar os
núcleos numba e conferir que ffmpeg, librosa e o pipeline funcionam na imagem.
Uso: python scripts/aquecer.py"""
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np

from scripts.gerar_teste import voz_sintetica
from um_som import audio as AU
from um_som.config import FS
from um_som.pipeline import Entrada, etapa_video

t0 = time.time()
with tempfile.TemporaryDirectory() as d:
    d = Path(d)
    t = np.arange(5 * FS) / FS
    x = sum(0.2 * np.sin(2 * np.pi * f * t) * (t > i) for i, f in enumerate((220, 277.2, 329.6)))
    AU.salvar(d / "musica.wav", np.stack([x, x], 1))
    AU.salvar(d / "voz.wav", np.stack([voz_sintetica("piano", 0)] * 2, 1))
    e = Entrada(d / "voz.wav", d / "musica.wav", 1.0, 3.0, "@teste", d / "saida", instrumento="auto")
    info = etapa_video(e, largura=108, fps=6, preset="ultrafast", crf=30, nome="v.mp4")
    assert (d / "saida" / "v.mp4").stat().st_size > 0
print(f"aquecido em {time.time() - t0:.0f} s ({info['copias_trecho']} cópias no trecho)")
