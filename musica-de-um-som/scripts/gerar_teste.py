"""Gera material de TESTE em entrada/ enquanto o som e a música reais não chegam.

- entrada/teste_porta.wav: uma porta batendo SINTÉTICA (modos de uma placa de madeira,
  clique do trinco, chacoalho e cauda de sala). Só para testar o programa.
- entrada/teste_brahms.ogg: Brahms, Dança Húngara nº 5, US Army Strings (domínio público,
  Public Domain Mark 1.0, via repositório de exemplos do librosa / Musopen).
"""
from __future__ import annotations

import sys
import urllib.request
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from um_som.audio import salvar  # noqa: E402
from um_som.config import FS, RAIZ  # noqa: E402

URL_BRAHMS = ("https://raw.githubusercontent.com/librosa/data/main/audio/"
              "Hungarian_Dance_number_5_-_Allegro_in_F_sharp_minor_(string_orchestra).hq.ogg")


def porta_sintetica(seed: int = 7) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = FS
    t = np.arange(n) / FS
    y = np.zeros(n)
    t0 = 0.12  # silêncio antes, para testar o corte automático

    def modos(inicio, freqs, t60s, amps, fase=None):
        tt = t - inicio
        m = tt >= 0
        s = np.zeros(n)
        for i, (f, t60, a) in enumerate(zip(freqs, t60s, amps)):
            ph = rng.uniform(0, 2 * np.pi) if fase is None else fase
            s[m] += a * np.exp(-6.91 * tt[m] / t60) * np.sin(2 * np.pi * f * tt[m] + ph)
        # ataque de 1 ms (a mão / a folha batendo)
        ataque = np.clip(tt / 0.001, 0, 1)
        return s * ataque

    # baque grave da folha de madeira contra o batente
    y += modos(t0, [58, 97, 131, 188, 247, 333, 418, 561, 702, 911],
               [0.32, 0.26, 0.22, 0.17, 0.14, 0.11, 0.09, 0.07, 0.05, 0.04],
               [1.0, 0.8, 0.55, 0.6, 0.45, 0.35, 0.3, 0.2, 0.16, 0.1])
    # clique metálico do trinco, 9 ms depois
    y += modos(t0 + 0.009, [1870, 2630, 3410, 4720, 6150],
               [0.03, 0.025, 0.02, 0.015, 0.01], [0.25, 0.3, 0.22, 0.15, 0.1])
    # ruído de impacto (banda larga, bem curto)
    imp = rng.standard_normal(n) * np.exp(-np.maximum(t - t0, 0) / 0.004) * (t >= t0)
    from scipy.signal import butter, sosfilt

    y += 0.35 * sosfilt(butter(2, [300, 6000], "bandpass", fs=FS, output="sos"), imp)
    # chacoalho: pequenos toques do vidro/fechadura
    for dt, a in [(0.045, 0.08), (0.083, 0.05), (0.131, 0.03)]:
        y += modos(t0 + dt, [1340, 2210, 2980], [0.02, 0.015, 0.012], [a, a * 0.7, a * 0.5])
    # cauda de sala curta
    cauda = rng.standard_normal(n) * np.exp(-np.maximum(t - t0, 0) / 0.09) * (t >= t0)
    y += 0.04 * sosfilt(butter(2, [150, 4000], "bandpass", fs=FS, output="sos"), cauda)
    # chão de ruído de celular
    y += 10 ** (-72 / 20) * rng.standard_normal(n)
    return 0.7 * y / np.max(np.abs(y))


def main() -> None:
    entrada = RAIZ / "entrada"
    entrada.mkdir(exist_ok=True)
    porta = entrada / "teste_porta.wav"
    salvar(porta, porta_sintetica())
    print(f"criado {porta}")
    brahms = entrada / "teste_brahms.ogg"
    if not brahms.exists():
        print("baixando Brahms (domínio público)...")
        urllib.request.urlretrieve(URL_BRAHMS, brahms)
    print(f"ok {brahms}")


if __name__ == "__main__":
    main()
