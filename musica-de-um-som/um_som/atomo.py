"""Preparação do SOM X: corte, normalização, ataque, átomo cru e átomo afinado."""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy.signal import butter, lfilter, sosfilt

from . import audio as AU
from .config import FS


@dataclass
class Atomo:
    nome: str                 # "cru" ou "afinado"
    onda: np.ndarray          # mono, pico 1
    f_ref: float              # frequência de referência (Hz)
    metodo_f: str             # como f_ref foi estimada
    info: dict = field(default_factory=dict)


@dataclass
class SomX:
    original: np.ndarray      # mono 48 kHz, só o corte de silêncio e normalização
    ataque: int               # amostra do ataque dentro de `original`
    duracao_s: float


def _envelope(x: np.ndarray, ms: float = 5.0) -> np.ndarray:
    n = max(1, int(ms * 1e-3 * FS))
    return np.sqrt(np.convolve(x ** 2, np.ones(n) / n, mode="same"))


def preparar_som(caminho, limiar_db: float = -50.0, max_s: float = 2.0) -> SomX:
    x = AU.carregar(caminho, 1)[:, 0]
    x = sosfilt(butter(2, 20, "highpass", fs=FS, output="sos"), x)  # tira DC e ronco (causal: sem pré-eco)
    env = _envelope(x)
    pico = env.max()
    if pico <= 0:
        raise ValueError("o SOM X está em silêncio")
    acima = np.nonzero(env > pico * 10 ** (limiar_db / 20))[0]
    a = max(0, acima[0] - int(0.005 * FS))
    b = min(x.size, acima[-1] + int(0.02 * FS))
    b = min(b, a + int(max_s * FS))
    y = AU.rampas(x[a:b], 0.002, 0.02)
    y = y / np.max(np.abs(y))
    # ataque: primeiro ponto em que o envelope passa de 20 % do pico, recuado até 2 % (ou 3 ms)
    env = _envelope(y, 1.0)
    i20 = int(np.argmax(env > 0.2 * env.max()))
    antes = np.nonzero(env[:i20] < 0.02 * env.max())[0]
    i02 = int(antes[-1]) if antes.size else 0
    ataque = max(0, min(i02, i20 - int(0.003 * FS)))
    return SomX(original=y, ataque=ataque, duracao_s=y.size / FS)


def pico_espectral(x: np.ndarray, f_lo: float = 40.0, f_hi: float = 8000.0) -> float:
    """Pico do espectro suavizado em 1/6 de oitava (é o "tom" do grão)."""
    n = 1 << int(np.ceil(np.log2(max(x.size, 4096) * 4)))
    S = np.abs(np.fft.rfft(x * np.hanning(x.size), n))
    f = np.fft.rfftfreq(n, 1 / FS)
    grade = np.geomspace(f_lo, f_hi, 400)
    sm = np.array([S[(f >= g * 2 ** (-1 / 12)) & (f < g * 2 ** (1 / 12))].mean() for g in grade])
    i = int(np.argmax(sm))
    # refina no espectro fino perto do pico suavizado
    m = (f >= grade[i] * 2 ** (-1 / 12)) & (f < grade[i] * 2 ** (1 / 12))
    return float(f[m][np.argmax(S[m])])


def estimar_f0(x: np.ndarray, f_lo: float = 40.0, f_hi: float = 2000.0) -> float:
    """f0 por autocorrelação normalizada (estilo YIN simplificado) na parte estável."""
    seg = x[int(0.05 * FS): int(0.05 * FS) + int(0.25 * FS)]
    if seg.size < int(0.05 * FS):
        seg = x
    seg = seg - seg.mean()
    n = 1 << int(np.ceil(np.log2(seg.size * 2)))
    F = np.fft.rfft(seg, n)
    ac = np.fft.irfft(F * np.conj(F), n)[: seg.size]
    ac /= ac[0] + 1e-12
    lo, hi = int(FS / f_hi), min(int(FS / f_lo), seg.size - 2)
    lag = lo + int(np.argmax(ac[lo:hi]))
    # interpolação parabólica
    a, b, c = ac[lag - 1], ac[lag], ac[lag + 1]
    d = 0.5 * (a - c) / (a - 2 * b + c + 1e-12)
    return FS / (lag + d)


def atomo_cru(som: SomX, grao_ms: float = 80.0) -> Atomo:
    a = max(0, som.ataque - int(0.002 * FS))
    g = som.original[a: a + int(grao_ms * 1e-3 * FS)]
    g = AU.rampas(g, 0.002, min(0.025, g.size / FS / 3))
    g = g / np.max(np.abs(g))
    f = pico_espectral(g)
    return Atomo("cru", g, f, "pico espectral (1/6 de oitava)",
                 {"grao_ms": g.size / FS * 1000})


def atomo_afinado(som: SomX, grao_ms: float = 80.0, f0: float = 220.0,
                  sustentacao_s: float = 0.6, dur_max_s: float = 1.5) -> Atomo:
    """O grão excita uma corda de Karplus-Strong: vira nota com altura definida e o
    ataque continua sendo o próprio som."""
    cru = atomo_cru(som, grao_ms)
    L = max(2, int(round(FS / f0 - 0.5)))       # atraso do laço (o filtro média soma 0,5)
    periodos = sustentacao_s * FS / (L + 0.5)
    rho = 10 ** (-3 / periodos)                  # -60 dB em `sustentacao_s`
    n = int(dur_max_s * FS)
    x = np.zeros(n)
    x[: cru.onda.size] = cru.onda
    # y[n] = x[n] + rho/2 (y[n-L] + y[n-L-1])
    den = np.zeros(L + 2)
    den[0], den[L], den[L + 1] = 1.0, -rho / 2, -rho / 2
    y = lfilter([1.0], den, x)
    env = _envelope(y, 10.0)
    fim = np.nonzero(env > env.max() * 1e-3)[0][-1] + 1
    y = AU.rampas(y[:fim], 0.0, min(0.05, fim / FS / 4))
    y = y / np.max(np.abs(y))
    f_est = estimar_f0(y)
    return Atomo("afinado", y, f_est, "f0 por autocorrelação",
                 {"f0_projeto": FS / (L + 0.5), "laco": L, "rho": rho,
                  "sustentacao_s": sustentacao_s, "grao_ms": cru.info["grao_ms"]})
