"""Ferramentas de desenho: paleta aurora, splat de partículas, bloom, texto e ondas.

Tudo é desenhado num espaço de projeto de 1080 x 1920 e escalado para a resolução de saída.
O buffer gráfico é float32 em luz linear (mistura aditiva); depois do tone mapping vira sRGB
e recebe as camadas de interface (texto, linhas), que ficam nítidas.
"""
from __future__ import annotations

from functools import lru_cache

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter

from ..config import FONTES

# --------------------------------------------------------------------------- cores
def hex_lin(h: str) -> np.ndarray:
    h = h.lstrip("#")
    srgb = np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255
    return srgb_para_linear(srgb)


def srgb_para_linear(c):
    c = np.asarray(c, dtype=np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def linear_para_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * np.power(c, 1 / 2.4) - 0.055)


TEXTO = "#EEF1F4"
TEXTO_2 = "#8B98A8"
TEXTO_3 = "#56616F"
FUNDO_TOPO = "#060A10"
FUNDO_BASE = "#020305"

# Paleta aurora por altura: âmbar nos graves, esmeralda / verde-água nos médios,
# turquesa e violeta / magenta nos agudos.
_PONTOS = [
    (0.00, "#FF9F3D"), (0.12, "#FFC15E"), (0.22, "#7BE08A"), (0.34, "#22E39A"),
    (0.50, "#2FF2C8"), (0.63, "#35D3F2"), (0.76, "#5B9DFF"), (0.88, "#9A6BFF"),
    (1.00, "#E055C8"),
]
_U = np.array([p[0] for p in _PONTOS], dtype=np.float32)
_C = np.stack([hex_lin(p[1]) for p in _PONTOS])
F_MIN, F_MAX = 40.0, 16000.0


def freq_para_u(f):
    f = np.clip(np.asarray(f, dtype=np.float64), F_MIN, F_MAX)
    return (np.log(f / F_MIN) / np.log(F_MAX / F_MIN)).astype(np.float32)


def paleta(u, sinal=None) -> np.ndarray:
    """Cor linear (N, 3) para u em [0, 1]. Sinal + puxa para o quente, - para o frio."""
    u = np.clip(np.asarray(u, dtype=np.float32), 0, 1)
    c = np.stack([np.interp(u, _U, _C[:, i]) for i in range(3)], axis=-1).astype(np.float32)
    if sinal is not None:
        s = np.asarray(sinal, dtype=np.float32)[..., None]
        quente = hex_lin("#FFF1C9")
        frio = hex_lin("#8FB6FF")
        c = np.where(s >= 0, 0.86 * c + 0.14 * quente * c.max(-1, keepdims=True),
                     0.80 * c + 0.20 * frio * c.max(-1, keepdims=True))
    return c


# --------------------------------------------------------------------------- tela
class Tela:
    def __init__(self, largura: int = 1080):
        self.s = largura / 1080.0
        self.W = int(round(1080 * self.s)) // 2 * 2
        self.H = int(round(1920 * self.s)) // 2 * 2
        self._fundo = None

    def p(self, v: float) -> float:
        return v * self.s

    def pi(self, v: float) -> int:
        return int(round(v * self.s))

    # zonas seguras do TikTok, no espaço de projeto
    SEGURA = dict(x0=64, x1=918, y0=196, y1=1440)

    def fundo(self) -> np.ndarray:
        if self._fundo is None:
            y = np.linspace(0, 1, self.H, dtype=np.float32)[:, None, None]
            a, b = hex_lin(FUNDO_TOPO), hex_lin(FUNDO_BASE)
            g = (1 - y) * a + y * b
            # brilho muito sutil atrás da área principal
            yy, xx = np.mgrid[0:self.H, 0:self.W].astype(np.float32)
            cx, cy = self.W * 0.45, self.H * 0.42
            r2 = ((xx - cx) / (self.W * 0.7)) ** 2 + ((yy - cy) / (self.H * 0.35)) ** 2
            g = g + np.exp(-r2)[..., None] * hex_lin("#0B2A2A") * 0.6
            self._fundo = np.broadcast_to(g, (self.H, self.W, 3)).astype(np.float32).copy()
        return self._fundo

    def novo(self) -> np.ndarray:
        return self.fundo().copy()


# --------------------------------------------------------------------------- splat
def splat(img: np.ndarray, x, y, cor, sigma_px: float) -> None:
    """Soma partículas gaussianas (mesmo tamanho) no buffer linear `img` (H, W, 3).

    Distribui cada partícula por interpolação bilinear numa camada e depois borra a camada
    inteira: custo O(pixels) em vez de O(partículas x núcleo).
    """
    H, W, _ = img.shape
    x = np.asarray(x, dtype=np.float32)
    y = np.asarray(y, dtype=np.float32)
    cor = np.asarray(cor, dtype=np.float32)
    ok = (x >= 0) & (x < W - 1) & (y >= 0) & (y < H - 1)
    if not np.any(ok):
        return
    x, y, cor = x[ok], y[ok], cor[ok]
    x0 = np.floor(x).astype(np.int64)
    y0 = np.floor(y).astype(np.int64)
    fx, fy = x - x0, y - y0
    camada = np.zeros((H * W, 3), dtype=np.float32)
    for dy, dx, w in ((0, 0, (1 - fx) * (1 - fy)), (0, 1, fx * (1 - fy)),
                      (1, 0, (1 - fx) * fy), (1, 1, fx * fy)):
        idx = (y0 + dy) * W + (x0 + dx)
        for ch in range(3):
            camada[:, ch] += np.bincount(idx, weights=cor[:, ch] * w, minlength=H * W)
    camada = camada.reshape(H, W, 3)
    if sigma_px > 0.35:
        # normaliza para o pico do núcleo valer ~ 1 (brilho independe do tamanho)
        camada = gaussian_filter(camada, sigma=(sigma_px, sigma_px, 0), mode="constant",
                                 truncate=3.0) * (2 * np.pi * sigma_px ** 2)
    img += camada


# --------------------------------------------------------------------------- bloom
def _reduz(img: np.ndarray, f: int) -> np.ndarray:
    H, W, C = img.shape
    h, w = H // f, W // f
    return img[:h * f, :w * f].reshape(h, f, w, f, C).mean(axis=(1, 3))


def _amplia(img: np.ndarray, H: int, W: int) -> np.ndarray:
    out = np.empty((H, W, img.shape[2]), dtype=np.float32)
    for c in range(img.shape[2]):
        out[..., c] = np.asarray(Image.fromarray(img[..., c].astype(np.float32), mode="F")
                                 .resize((W, H), Image.BILINEAR))
    return out


def bloom(img: np.ndarray, forca: float = 0.6, escalas=((4, 2.5, 0.5), (8, 3.0, 0.3), (16, 3.5, 0.2))):
    """Bloom em 3 escalas (fator de redução, sigma na escala reduzida, peso)."""
    H, W, _ = img.shape
    brilho = np.maximum(img - 0.02, 0)
    acum = np.zeros_like(img)
    base = _reduz(brilho, 4)
    for f, sig, peso in escalas:
        pequeno = base if f == 4 else _reduz(base, f // 4)
        pequeno = gaussian_filter(pequeno, sigma=(sig, sig, 0), mode="constant")
        acum += peso * _amplia(pequeno, H, W)
    return img + forca * acum


def tonemap(img: np.ndarray, exposicao: float = 1.0) -> np.ndarray:
    """Curva suave (1 - e^-x) com leve preservação de saturação; devolve sRGB [0,1]."""
    x = np.maximum(img * exposicao, 0)
    lum = x.max(axis=-1, keepdims=True)
    lum_t = 1 - np.exp(-lum)
    y = x * (lum_t / np.maximum(lum, 1e-6))
    # o que estoura vira branco de forma gradual (como filme)
    estouro = np.clip(lum - 1.2, 0, None) / (lum + 1e-6)
    y = y + (lum_t - y) * np.clip(estouro, 0, 0.85)
    return linear_para_srgb(y).astype(np.float32)


# --------------------------------------------------------------------------- texto
@lru_cache(maxsize=None)
def fonte(nome: str, px: int) -> ImageFont.FreeTypeFont:
    arquivos = {
        "serif": "InstrumentSerif-Regular.ttf", "serif_i": "InstrumentSerif-Italic.ttf",
        "sans": "Poppins-Regular.ttf", "sans_m": "Poppins-Medium.ttf",
        "sans_sb": "Poppins-SemiBold.ttf", "mono": "IBMPlexMono-Regular.ttf",
        "mono_m": "IBMPlexMono-Medium.ttf", "mono_sb": "IBMPlexMono-SemiBold.ttf",
    }
    return ImageFont.truetype(str(FONTES / arquivos[nome]), max(px, 6))


def _hex_srgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


@lru_cache(maxsize=4096)
def rotulo(texto: str, nome_fonte: str, px: int, cor: str = TEXTO, espaco: float = 0.0):
    """Renderiza texto (com espaçamento entre letras opcional). Devolve (rgb, alfa, dx, dy).

    dx/dy: deslocamento do canto da imagem em relação à origem do texto (linha de base à
    esquerda), para posicionar com âncoras.
    """
    f = fonte(nome_fonte, px)
    asc, desc = f.getmetrics()
    if espaco == 0:
        larg = int(np.ceil(f.getlength(texto)))
    else:
        larg = int(np.ceil(sum(f.getlength(ch) for ch in texto) + espaco * px * (len(texto) - 1)))
    pad = int(px * 0.25) + 2
    im = Image.new("L", (larg + 2 * pad, asc + desc + 2 * pad), 0)
    d = ImageDraw.Draw(im)
    if espaco == 0:
        d.text((pad, pad), texto, font=f, fill=255)
    else:
        x = float(pad)
        for ch in texto:
            d.text((x, pad), ch, font=f, fill=255)
            x += f.getlength(ch) + espaco * px
    a = np.asarray(im, dtype=np.float32) / 255
    rgb = np.array(_hex_srgb(cor), dtype=np.float32) / 255
    return rgb, a, pad, pad + asc, larg, asc, desc


def colar_texto(frame: np.ndarray, tela: Tela, texto: str, x: float, y: float,
                nome_fonte: str = "sans", tam: float = 36, cor: str = TEXTO,
                alfa: float = 1.0, ancora: str = "esq", espaco: float = 0.0) -> float:
    """Desenha texto em `frame` (sRGB float). (x, y) = linha de base no espaço de projeto.
    ancora: esq | centro | dir. Devolve a largura em px de projeto."""
    if alfa <= 0.003 or not texto:
        return 0.0
    rgb, a, ox, oy, larg, *_ = rotulo(texto, nome_fonte, tela.pi(tam), cor, espaco)
    px = tela.p(x)
    if ancora == "centro":
        px -= larg / 2
    elif ancora == "dir":
        px -= larg
    X0 = int(round(px)) - ox
    Y0 = int(round(tela.p(y))) - oy
    compor(frame, rgb, a * alfa, X0, Y0)
    return larg / tela.s


def largura_texto(tela: Tela, texto: str, nome_fonte: str, tam: float, espaco: float = 0.0) -> float:
    return rotulo(texto, nome_fonte, tela.pi(tam), TEXTO, espaco)[4] / tela.s


def compor(frame: np.ndarray, rgb, alfa: np.ndarray, X0: int, Y0: int) -> None:
    """Mistura alfa de uma camada (cor única ou imagem rgb) em frame[Y0:, X0:]."""
    H, W, _ = frame.shape
    h, w = alfa.shape
    x0, y0 = max(X0, 0), max(Y0, 0)
    x1, y1 = min(X0 + w, W), min(Y0 + h, H)
    if x1 <= x0 or y1 <= y0:
        return
    a = alfa[y0 - Y0:y1 - Y0, x0 - X0:x1 - X0][..., None]
    alvo = frame[y0:y1, x0:x1]
    if np.ndim(rgb) == 1:
        alvo += (np.asarray(rgb, dtype=np.float32) - alvo) * a
    else:
        alvo += (rgb[y0 - Y0:y1 - Y0, x0 - X0:x1 - X0] - alvo) * a


def retangulo(frame: np.ndarray, tela: Tela, x0, y0, x1, y1, cor: str, alfa: float = 1.0) -> None:
    """Retângulo com bordas antisserrilhadas (cobertura fracionária)."""
    X0, X1, Y0, Y1 = tela.p(x0), tela.p(x1), tela.p(y0), tela.p(y1)
    xi0, xi1 = int(np.floor(X0)), int(np.ceil(X1))
    yi0, yi1 = int(np.floor(Y0)), int(np.ceil(Y1))
    if xi1 <= xi0 or yi1 <= yi0:
        return
    xs = np.arange(xi0, xi1, dtype=np.float32)
    ys = np.arange(yi0, yi1, dtype=np.float32)
    cx = np.clip(np.minimum(xs + 1, X1) - np.maximum(xs, X0), 0, 1)
    cy = np.clip(np.minimum(ys + 1, Y1) - np.maximum(ys, Y0), 0, 1)
    a = (cy[:, None] * cx[None, :]) * alfa
    compor(frame, np.array(_hex_srgb(cor), dtype=np.float32) / 255, a, xi0, yi0)


# --------------------------------------------------------------------------- ondas
def envelope_colunas(sinal: np.ndarray, n_colunas: int) -> tuple[np.ndarray, np.ndarray]:
    """Mínimo e máximo do sinal em cada coluna de pixel."""
    n = sinal.size
    bordas = np.linspace(0, n, n_colunas + 1).astype(np.int64)
    bordas[-1] = n
    lo = np.empty(n_colunas, dtype=np.float32)
    hi = np.empty(n_colunas, dtype=np.float32)
    for i in range(n_colunas):
        a, b = bordas[i], max(bordas[i + 1], bordas[i] + 1)
        seg = sinal[a:min(b, n)] if a < n else np.zeros(1)
        if seg.size == 0:
            seg = sinal[min(a, n - 1):min(a, n - 1) + 1]
        lo[i], hi[i] = seg.min(), seg.max()
    return lo, hi


def mascara_onda(lo: np.ndarray, hi: np.ndarray, altura_px: int, escala: float,
                 espessura_px: float = 1.2) -> np.ndarray:
    """Máscara alfa (altura, colunas) de uma forma de onda desenhada como faixa min/max."""
    meio = altura_px / 2
    ys = np.arange(altura_px, dtype=np.float32)[:, None] + 0.5
    topo = meio - hi[None, :] * escala * meio
    base = meio - lo[None, :] * escala * meio
    # garante espessura mínima e borda suave
    centro = (topo + base) / 2
    meia = np.maximum((base - topo) / 2, espessura_px / 2)
    d = np.abs(ys - centro) - meia
    return np.clip(0.5 - d, 0, 1).astype(np.float32)
