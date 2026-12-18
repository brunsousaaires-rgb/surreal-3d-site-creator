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


# =============================================================================
# vozes sintéticas imitando instrumentos (para testar o modo cantarolar)
# =============================================================================
VOGAIS = {"a": (700, 1220, 2600), "o": (500, 900, 2500), "u": (320, 800, 2300),
          "i": (300, 2250, 2900), "e": (450, 1900, 2550)}


def _vogal(f0_t, vogal="a", inclinacao=1.2, sopro=0.0, seed=0):
    """Fonte glotal (harmônicos com queda 1/k^inclinação) passando por 3 formantes."""
    from scipy.signal import butter, sosfilt

    fase = 2 * np.pi * np.cumsum(f0_t) / FS
    n_h = int(9000 / max(f0_t.max(), 50))
    src = np.zeros_like(fase)
    for k in range(1, n_h + 1):
        src += np.sin(k * fase) / k ** inclinacao * (k * f0_t < 0.45 * FS)
    y = 0.15 * src
    for F, g in zip(VOGAIS[vogal], (1.0, 0.6, 0.35)):
        bw = 90 + 0.06 * F
        y += g * sosfilt(butter(2, [F - bw / 2, F + bw / 2], "bandpass", fs=FS, output="sos"), src)
    if sopro > 0:
        rng = np.random.default_rng(seed)
        ar = sosfilt(butter(2, [1500, 7000], "bandpass", fs=FS, output="sos"), rng.standard_normal(y.size))
        y = y / (np.abs(y).max() + 1e-12) + sopro * ar / (np.abs(ar).max() + 1e-12)
    return y


def _env(n, ataque, soltura=0.1, tau=None):
    t = np.arange(n) / FS
    e = np.clip(t / max(ataque, 1e-4), 0, 1)
    if tau:
        e = e * np.exp(-np.maximum(t - ataque, 0) / tau)
    r = int(soltura * FS)
    e[-r:] *= np.linspace(1, 0, r)
    return e


def voz_sintetica(tipo: str, seed: int = 0) -> np.ndarray:
    """Imitação vocal sintética de um instrumento (mono, 48 kHz), com silêncio nas pontas."""
    rng = np.random.default_rng(seed)
    pedacos = []

    def nota(f0, dur, ataque, vogal, inc=1.2, vib=(0, 0), tau=None, sopro=0.0, buzz=0.0, soltura=0.1):
        n = int(dur * FS)
        t = np.arange(n) / FS
        cents = vib[1] * np.sin(2 * np.pi * vib[0] * t) * np.clip((t - 0.1) / 0.2, 0, 1)
        y = _vogal(f0 * 2 ** (cents / 1200), vogal, inc, sopro, seed)
        if buzz:
            y = np.tanh(buzz * y / (np.abs(y).max() + 1e-12))
        return y / (np.abs(y).max() + 1e-12) * _env(n, ataque, soltura, tau)

    if tipo == "violino":
        pedacos = [nota(330, 2.0, 0.14, "i", 1.1, vib=(5.8, 30))]
    elif tipo == "flauta":
        pedacos = [nota(523, 1.6, 0.08, "u", 2.6, vib=(5.0, 10), sopro=0.35)]
    elif tipo == "trompete":
        pedacos = [nota(233, 1.3, 0.02, "a", 0.6, buzz=2.5)]
    elif tipo == "violao":
        pedacos = [nota(f, 0.45, 0.008, "o", 1.3, tau=0.12, soltura=0.05) for f in (196, 247, 294)]
    elif tipo == "piano":
        pedacos = [nota(f, 0.4, 0.003, "i", 0.8, tau=0.18, soltura=0.05) for f in (392, 494, 587)]
    elif tipo == "baixo":
        pedacos = [nota(f, 0.5, 0.01, "u", 1.5, tau=0.2, soltura=0.05) for f in (98, 82, 110)]
    elif tipo == "bateria":
        from scipy.signal import butter, sosfilt

        for i in range(8):
            n = int(0.25 * FS)
            t = np.arange(n) / FS
            ruido = rng.standard_normal(n)
            if i % 2 == 0:   # "tum"
                y = np.sin(2 * np.pi * 110 * t) * np.exp(-t / 0.06) + 0.4 * ruido * np.exp(-t / 0.015)
            else:            # "tss" / "pá"
                y = sosfilt(butter(2, 3000, "highpass", fs=FS, output="sos"), ruido) * np.exp(-t / 0.05)
            pedacos.append(y / np.abs(y).max())
    elif tipo == "voz":
        pedacos = [nota(200, 1.5, 0.05, "u", 1.4)]
    else:
        raise ValueError(tipo)
    sil = np.zeros(int(0.25 * FS))
    y = np.concatenate([sil] + [np.r_[p, np.zeros(int(0.06 * FS))] for p in pedacos] + [sil])
    y = 0.7 * y / np.abs(y).max() + 10 ** (-60 / 20) * rng.standard_normal(y.size)
    return y
