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
    r.update(chiado(xm, g * ym, fs))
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


def chiado(xm: np.ndarray, ym: np.ndarray, fs: int = FS) -> dict:
    """Excesso de agudos (a "chuva"): energia da reconstrução menos a do alvo, em dB, nas
    faixas de 8-16 kHz e 16-24 kHz, cada uma relativa à energia total do próprio sinal.
    0 = mesmo equilíbrio do alvo; positivo = chiado a mais."""
    from scipy.signal import butter, sosfiltfilt

    def rel(x, lo, hi):
        sos = butter(4, [lo, min(hi, 0.499 * fs)], "bandpass", fs=fs, output="sos")
        return 10 * np.log10(np.sum(sosfiltfilt(sos, x) ** 2) / max(np.sum(x ** 2), 1e-30) + 1e-12)

    return {"chiado_8_16": rel(ym, 8000, 16000) - rel(xm, 8000, 16000),
            "chiado_16_24": rel(ym, 16000, 23900) - rel(xm, 16000, 23900)}


def tabela(linhas: list[tuple[str, dict]], titulo: str = "") -> str:
    cab = (f"{'':<34}{'LSD (dB)':>9}{'SC':>8}{'croma':>8}{'ataques':>9}{'SNR':>8}"
           f"{'chiado 8-16k':>14}{'16-24k':>8}")
    out = [titulo, cab, "-" * len(cab)] if titulo else [cab, "-" * len(cab)]
    for nome, m in linhas:
        out.append(f"{nome:<34}{m['lsd_db']:>9.2f}{m['sc']:>8.3f}{m.get('croma', np.nan):>8.3f}"
                   f"{m.get('ataques', np.nan):>9.3f}{m['snr_db']:>8.1f}"
                   f"{m.get('chiado_8_16', np.nan):>+14.1f}{m.get('chiado_16_24', np.nan):>+8.1f}")
    return "\n".join(out)


def chuva(ref: np.ndarray, est: np.ndarray, fs: int = FS) -> dict:
    """Índice de "chuva" (crepitação): quanto o envelope das faixas agudas tremula rápido
    (modulações de 15 a 250 Hz), em dB, na estimativa menos no alvo. Milhares de ataques
    curtos e desencontrados aparecem como esse tremor. 0 = igual ao alvo; positivo = mais
    crepitante que o alvo. Calculado em 3 faixas (1-3, 3-8, 8-16 kHz) e na média delas."""
    from scipy.signal import butter, sosfiltfilt

    def tremor(x, lo, hi):
        sos = butter(4, [lo, hi], "bandpass", fs=fs, output="sos")
        b = sosfiltfilt(sos, x)
        env = np.abs(b)
        env = sosfiltfilt(butter(2, 400, "lowpass", fs=fs, output="sos"), env)
        env = np.maximum(env[:: fs // 2000], 1e-9)          # 2 kHz
        e = 20 * np.log10(env)
        lento = sosfiltfilt(butter(2, 15, "lowpass", fs=2000, output="sos"), e)
        rapido = sosfiltfilt(butter(2, 250, "lowpass", fs=2000, output="sos"), e) - lento
        ativo = lento > lento.max() - 50                     # ignora silêncio
        return float(np.sqrt(np.mean(rapido[ativo] ** 2)))

    xm, ym = _mono(ref), _mono(est)
    n = min(xm.size, ym.size)
    xm, ym = xm[:n], ym[:n]
    r = {}
    for lo, hi in ((1000, 3000), (3000, 8000), (8000, 16000)):
        r[f"{lo // 1000}-{hi // 1000}k"] = tremor(ym, lo, hi) - tremor(xm, lo, hi)
    r["chuva_db"] = float(np.mean(list(r.values())))
    return r
