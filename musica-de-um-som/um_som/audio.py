"""Entrada e saída de áudio, conversão de tempo e masterização (LUFS / true peak)."""
from __future__ import annotations

import shutil
import subprocess
from fractions import Fraction
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

from .config import FS


def tempo_em_segundos(texto: str | float | int) -> float:
    """Aceita 48, "48", "0:48", "00:48.5" ou "1:02:03"."""
    if isinstance(texto, (int, float)):
        return float(texto)
    partes = str(texto).strip().split(":")
    total = 0.0
    for p in partes:
        total = total * 60 + float(p.replace(",", "."))
    return total


def _decodificar_ffmpeg(caminho: Path) -> tuple[np.ndarray, int]:
    if shutil.which("ffmpeg") is None:
        raise RuntimeError(
            "ffmpeg não encontrado. Instale: Windows `winget install Gyan.FFmpeg`, "
            "macOS `brew install ffmpeg`, Ubuntu `sudo apt install ffmpeg`."
        )
    sonda = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
         "stream=sample_rate,channels", "-of", "csv=p=0", str(caminho)],
        capture_output=True, text=True, check=True,
    ).stdout.strip().split(",")
    taxa, canais = int(sonda[0]), int(sonda[1])
    bruto = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(caminho), "-map", "a:0", "-f", "f32le",
         "-acodec", "pcm_f32le", "-"],
        capture_output=True, check=True,
    ).stdout
    x = np.frombuffer(bruto, dtype=np.float32).reshape(-1, canais).astype(np.float64)
    return x, taxa


def carregar(caminho: str | Path, canais: int, fs: int = FS) -> np.ndarray:
    """Lê wav/flac/ogg/mp3/m4a e devolve float64 (amostras, canais) em `fs`."""
    caminho = Path(caminho)
    if not caminho.exists():
        raise FileNotFoundError(f"arquivo não encontrado: {caminho}")
    try:
        x, taxa = sf.read(str(caminho), dtype="float64", always_2d=True)
    except Exception:  # m4a/mp3 e outros: via ffmpeg
        x, taxa = _decodificar_ffmpeg(caminho)
    if taxa != fs:
        r = Fraction(fs, taxa).limit_denominator(1000)
        x = resample_poly(x, r.numerator, r.denominator, axis=0)
    if canais == 1:
        x = x.mean(axis=1, keepdims=True)
    elif x.shape[1] == 1:
        x = np.repeat(x, canais, axis=1)
    elif x.shape[1] > canais:
        x = x[:, :canais]
    return np.ascontiguousarray(x)


def salvar(caminho: str | Path, x: np.ndarray, fs: int = FS) -> None:
    caminho = Path(caminho)
    caminho.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(caminho), np.asarray(x, dtype=np.float32), fs, subtype="FLOAT")


def rampas(x: np.ndarray, entrada_s: float, saida_s: float, fs: int = FS) -> np.ndarray:
    """Fade de entrada/saída (cosseno levantado) sem alterar o meio."""
    y = np.array(x, dtype=np.float64, copy=True)
    n = y.shape[0]
    a = min(int(entrada_s * fs), n)
    b = min(int(saida_s * fs), n)
    if a > 0:
        y[:a] *= (0.5 - 0.5 * np.cos(np.pi * (np.arange(a) + 0.5) / a))[:, None] if y.ndim == 2 \
            else 0.5 - 0.5 * np.cos(np.pi * (np.arange(a) + 0.5) / a)
    if b > 0:
        env = 0.5 + 0.5 * np.cos(np.pi * (np.arange(b) + 0.5) / b)
        y[n - b:] *= env[:, None] if y.ndim == 2 else env
    return y


# --------------------------------------------------------------------- loudness
def lufs(x: np.ndarray, fs: int = FS) -> float:
    import pyloudnorm as pyln

    x = np.atleast_2d(np.asarray(x, dtype=np.float64).T).T
    medidor = pyln.Meter(fs)
    if x.shape[0] < int(0.4 * fs):  # o medidor precisa de ao menos um bloco de 400 ms
        x = np.concatenate([x, np.zeros((int(0.4 * fs) - x.shape[0] + 1, x.shape[1]))])
    return float(medidor.integrated_loudness(x))


def true_peak_db(x: np.ndarray) -> float:
    """Pico real estimado com sobreamostragem 4x (BS.1770)."""
    x = np.atleast_2d(np.asarray(x, dtype=np.float64).T).T
    sobre = resample_poly(x, 4, 1, axis=0)
    pico = float(np.max(np.abs(sobre))) + 1e-20
    return 20 * np.log10(pico)


def _limitador(x: np.ndarray, teto_lin: float, fs: int = FS,
               antecipa_ms: float = 1.5, solta_ms: float = 80.0) -> np.ndarray:
    """Limitador com antecipação, detectando o pico em 4x. Devolve o sinal limitado."""
    x2 = np.atleast_2d(x.T).T
    det = np.max(np.abs(resample_poly(x2, 4, 1, axis=0)), axis=1)
    det = det.reshape(-1, 4).max(axis=1) if det.size % 4 == 0 else \
        np.pad(det, (0, (-det.size) % 4)).reshape(-1, 4).max(axis=1)
    det = det[: x2.shape[0]]
    alvo = np.minimum(1.0, teto_lin / np.maximum(det, 1e-12))
    la = max(1, int(antecipa_ms * 1e-3 * fs))
    # mínimo móvel à frente (antecipação) para o ganho já estar baixo quando o pico chega
    from scipy.ndimage import minimum_filter1d

    alvo = minimum_filter1d(alvo, size=2 * la + 1, mode="nearest")
    a_rel = np.exp(-1.0 / (solta_ms * 1e-3 * fs))
    from scipy.signal import lfilter

    # suaviza só a soltura (subida do ganho); a descida já veio antecipada.
    # Como g <= alvo (mínimo móvel) em toda a janela, a média móvel também fica abaixo.
    g = _soltura(alvo, a_rel)
    g = lfilter(np.full(la, 1.0 / la), [1.0], g)
    return (x2 * g[:, None]).reshape(x.shape)


def _soltura(alvo: np.ndarray, a_rel: float) -> np.ndarray:
    from numba import njit

    @njit(cache=True)
    def laco(alvo, a_rel):
        g = np.empty_like(alvo)
        atual = 1.0
        for i in range(alvo.size):
            v = alvo[i]
            if v < atual:
                atual = v
            else:
                atual = a_rel * atual + (1.0 - a_rel) * v
            g[i] = atual
        return g

    return laco(alvo, a_rel)


def masterizar(x: np.ndarray, alvo_lufs: float = -14.0, teto_dbtp: float = -1.0,
               fs: int = FS) -> tuple[np.ndarray, dict]:
    """Ganho para `alvo_lufs` e limitador para não passar de `teto_dbtp`."""
    info = {"lufs_antes": lufs(x, fs)}
    ganho_db = alvo_lufs - info["lufs_antes"]
    y = x * 10 ** (ganho_db / 20)
    teto = 10 ** ((teto_dbtp - 0.15) / 20)
    usou_limitador = False
    for _ in range(4):
        if true_peak_db(y) <= teto_dbtp:
            break
        usou_limitador = True
        y = _limitador(y, teto, fs)
        corr = alvo_lufs - lufs(y, fs)
        y = y * 10 ** (corr / 20)
        ganho_db += corr
    if true_peak_db(y) > teto_dbtp:  # garantia final: só ganho
        y = y * 10 ** ((teto_dbtp - 0.05 - true_peak_db(y)) / 20)
    info.update(ganho_db=float(ganho_db), limitador=usou_limitador,
                lufs=lufs(y, fs), true_peak_dbtp=true_peak_db(y))
    return y, info


def normalizar_ganho(x: np.ndarray, alvo_lufs: float = -14.0, teto_dbtp: float = -1.0,
                     fs: int = FS) -> tuple[np.ndarray, float]:
    """Só ganho (sem limitador): mira `alvo_lufs` mas nunca passa de `teto_dbtp`."""
    l = lufs(x, fs)
    g = alvo_lufs - l if np.isfinite(l) else 0.0
    tp = true_peak_db(x) + g
    if tp > teto_dbtp:
        g -= tp - teto_dbtp
    return x * 10 ** (g / 20), float(g)
