"""Métricas objetivas contra o alvo.

Antes de comparar, a estimativa recebe o ganho escalar ótimo (mínimos quadrados nas
magnitudes), porque cada passada sai com volume próprio.

- LSD (distância log-espectral, dB): raiz da média quadrática da diferença em dB entre os
  espectros de potência, por quadro, com piso de -80 dB abaixo do pico do alvo; média nos
  quadros não silenciosos. 0 = igual. Menor é melhor.
- SC (convergência espectral): || |S| - |Ŝ| ||_F / || |S| ||_F. Menor é melhor.
Extras (ajudam a julgar se dá para reconhecer a música):
- croma: similaridade de cosseno média dos cromagramas (notas/acordes). 1 = igual.
- ataques: correlação dos envelopes de ataque (ritmo). 1 = igual.
- SNR: relação sinal/erro da forma de onda (dB), só informativa.
"""
from __future__ import annotations

import numpy as np

from .config import FS


def _stft_mag(x: np.ndarray, n_fft: int = 2048, hop: int = 512) -> np.ndarray:
    w = np.hanning(n_fft + 1)[:-1]
    pad = np.pad(x, (n_fft // 2, n_fft // 2))
    n = 1 + (pad.size - n_fft) // hop
    idx = np.arange(n)[:, None] * hop + np.arange(n_fft)[None, :]
    return np.abs(np.fft.rfft(pad[idx] * w, axis=1)).T


def _mono(x):
    x = np.asarray(x, dtype=np.float64)
    return x.mean(axis=1) if x.ndim == 2 else x


def metricas(ref: np.ndarray, est: np.ndarray, fs: int = FS, extras: bool = True) -> dict:
    n = min(ref.shape[0], est.shape[0])
    ref, est = np.asarray(ref)[:n], np.asarray(est)[:n]
    canais_r = ref if ref.ndim == 2 else ref[:, None]
    canais_e = est if est.ndim == 2 else est[:, None]
    f = np.fft.rfftfreq(2048, 1 / fs)
    banda = (f >= 20) & (f <= 16000)
    lsd, sc = [], []
    for c in range(canais_r.shape[1]):
        R = _stft_mag(canais_r[:, c])[banda]
        E = _stft_mag(canais_e[:, c])[banda]
        a = float(np.sum(R * E) / max(np.sum(E * E), 1e-30))
        E = a * E
        sc.append(float(np.linalg.norm(R - E) / max(np.linalg.norm(R), 1e-30)))
        P, Q = R ** 2, E ** 2
        piso = P.max() * 1e-8                          # -80 dB
        d = 10 * np.log10((P + piso) / (Q + piso))
        ativo = P.max(axis=0) > piso * 100             # quadros não silenciosos
        lsd.append(float(np.mean(np.sqrt(np.mean(d[:, ativo] ** 2, axis=0)))))
    r = {"lsd_db": float(np.mean(lsd)), "sc": float(np.mean(sc))}
    xm, ym = _mono(ref), _mono(est)
    g = float(np.dot(xm, ym) / max(np.dot(ym, ym), 1e-30))
    r["snr_db"] = float(10 * np.log10(np.sum(xm ** 2) / max(np.sum((xm - g * ym) ** 2), 1e-30)))
    if extras:
        import librosa

        sr = 22050
        a = librosa.resample(xm, orig_sr=fs, target_sr=sr)
        b = librosa.resample(ym, orig_sr=fs, target_sr=sr)
        ca = librosa.feature.chroma_stft(y=a, sr=sr, hop_length=512)
        cb = librosa.feature.chroma_stft(y=b, sr=sr, hop_length=512)
        num = np.sum(ca * cb, axis=0)
        den = np.linalg.norm(ca, axis=0) * np.linalg.norm(cb, axis=0) + 1e-12
        r["croma"] = float(np.mean(num / den))
        oa = librosa.onset.onset_strength(y=a, sr=sr)
        ob = librosa.onset.onset_strength(y=b, sr=sr)
        m = min(oa.size, ob.size)
        r["ataques"] = float(np.corrcoef(oa[:m], ob[:m])[0, 1])
    return r


def tabela(linhas: list[tuple[str, dict]], titulo: str = "") -> str:
    cab = f"{'':<34}{'LSD (dB)':>9}{'SC':>8}{'croma':>8}{'ataques':>9}{'SNR':>8}"
    out = [titulo, cab, "-" * len(cab)] if titulo else [cab, "-" * len(cab)]
    for nome, m in linhas:
        out.append(f"{nome:<34}{m['lsd_db']:>9.2f}{m['sc']:>8.3f}{m.get('croma', np.nan):>8.3f}"
                   f"{m.get('ataques', np.nan):>9.3f}{m['snr_db']:>8.1f}")
    return "\n".join(out)
