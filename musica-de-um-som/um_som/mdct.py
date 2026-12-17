"""Motor A: MDCT / IMDCT com reconstrução perfeita (TDAC, janela seno).

Convenção (ortonormal, também chamada MLT):
    X[t, k] = sqrt(2/N) * sum_n w[n] x[tN + n - N] cos(pi/N (n + 1/2 + N/2)(k + 1/2))
com janela seno w[n] = sin(pi (n + 1/2) / 2N), n = 0..2N-1. A fatia t fica centrada na
amostra t*N do sinal original (o viral: fatia 72 -> 72 * 2048 / 48000 = 3,072 s).
Como a base é ortonormal, cada "tom" é um cosseno janelado de energia 1, e o pico dele
no tempo é |X| * sqrt(2/N): é isso que chamamos de nível (dBFS).
"""
from __future__ import annotations

import numpy as np

from .config import FS, MDCT_N


def janela_seno(n: int) -> np.ndarray:
    return np.sin(np.pi * (np.arange(2 * n) + 0.5) / (2 * n))


def _quadros(n_amostras: int, n: int) -> int:
    # quadros t = 0..T-1 centrados em t*N; precisamos cobrir [0, n_amostras)
    return int(np.ceil(n_amostras / n)) + 1


def mdct(x: np.ndarray, n: int = MDCT_N) -> np.ndarray:
    """x: (amostras,) -> X: (quadros, n)."""
    x = np.asarray(x, dtype=np.float64)
    T = _quadros(x.size, n)
    pad = np.zeros((T + 1) * n)
    pad[n:n + x.size] = x
    idx = np.arange(T)[:, None] * n + np.arange(2 * n)[None, :]
    z = pad[idx] * janela_seno(n)[None, :]
    n0 = 0.5 + n / 2
    m = np.arange(2 * n)
    pre = np.exp(-1j * np.pi * m / (2 * n))
    F = np.fft.fft(z * pre[None, :], axis=1)[:, :n]
    k = np.arange(n)
    pos = np.exp(-1j * np.pi * n0 * (k + 0.5) / n)
    return np.sqrt(2.0 / n) * np.real(F * pos[None, :])


def imdct(X: np.ndarray, n_amostras: int, n: int = MDCT_N) -> np.ndarray:
    """X: (quadros, n) -> x: (n_amostras,). Sobreposição-soma de 50 %."""
    X = np.asarray(X, dtype=np.float64)
    T = X.shape[0]
    n0 = 0.5 + n / 2
    k = np.arange(n)
    Y = np.zeros((T, 2 * n), dtype=np.complex128)
    Y[:, :n] = X * np.exp(1j * np.pi * n0 * k / n)[None, :]
    m = np.arange(2 * n)
    y = np.real(np.fft.ifft(Y, axis=1) * (2 * n) * np.exp(1j * np.pi * (m + n0) / (2 * n))[None, :])
    y *= np.sqrt(2.0 / n) * janela_seno(n)[None, :]
    saida = np.zeros((T + 1) * n)
    for t in range(T):
        saida[t * n:t * n + 2 * n] += y[t]
    return saida[n:n + n_amostras]


def frequencias(n: int = MDCT_N, fs: int = FS) -> np.ndarray:
    """Frequência central de cada coeficiente: (k + 0,5) * fs / 2N."""
    return (np.arange(n) + 0.5) * fs / (2 * n)


def nivel_db(coef: np.ndarray, n: int = MDCT_N) -> np.ndarray:
    """Pico no tempo do cosseno janelado, em dBFS."""
    return 20 * np.log10(np.abs(coef) * np.sqrt(2.0 / n) + 1e-30)


def postos(X: np.ndarray) -> np.ndarray:
    """Posto de cada coeficiente dentro da sua fatia (0 = maior magnitude)."""
    ordem = np.argsort(-np.abs(X), axis=1, kind="stable")
    r = np.empty_like(ordem)
    np.put_along_axis(r, ordem, np.arange(X.shape[1])[None, :].repeat(X.shape[0], 0), axis=1)
    return r


def passada(X: np.ndarray, k: int, rank: np.ndarray | None = None) -> np.ndarray:
    """Mantém só os top-k por fatia (k = 0 -> todos)."""
    if k <= 0 or k >= X.shape[1]:
        return X.copy()
    rank = postos(X) if rank is None else rank
    return np.where(rank < k, X, 0.0)


def snr_db(ref: np.ndarray, est: np.ndarray) -> float:
    ruido = np.sum((ref - est) ** 2)
    return float(10 * np.log10(np.sum(ref ** 2) / max(ruido, 1e-300)))
