"""Cenas 6 e 7: a música inteira em time-lapse e a aurora boreal com o trecho.
Cada ponto e cada partícula é uma cópia dos registros; o contador conta registros."""
from __future__ import annotations

import numpy as np
from numba import njit, prange

from ..config import FS
from . import tela as T
from .cenas import CenaPassadas, Cena, fmt_int, fmt_num, partes_nome, sai, suave

ACENTO = "#2FF2C8"


def fmt_tempo(s: float) -> str:
    s = int(round(s))
    return f"{s // 60}:{s % 60:02d}"


def _encaixar(a: np.ndarray, n: int, fade_s: float = 0.5) -> np.ndarray:
    """Corta/completa o áudio estéreo em n amostras, com rampa no fim se cortou."""
    y = np.zeros((n, 2))
    m = min(n, a.shape[0])
    y[:m] = a[:m]
    if a.shape[0] > n:
        r = min(int(fade_s * FS), m)
        y[m - r:m] *= np.linspace(1, 0, r)[:, None] ** 2
    return y


# =============================================================================
# Cena 6 — escala: a música inteira, acelerada, com o contador subindo
# =============================================================================
class CenaEscala(CenaPassadas):
    T_VARRE = (0.35, 5.1)

    def __init__(self, ctx, duracao: float = 7.0):
        Cena.__init__(self, ctx)
        self.numero, self.rotulo = 6, "ESCALA"
        self.duracao = duracao
        self.segmentos = []

    def preparar(self):
        ctx, tl, ex = self.ctx, self.tela, self.ctx.extras
        reg = ex["musica_reg"]
        self.dur_m = float(ex["musica_s"])
        self.K = int(ex.get("musica_k", 0))
        self.n_total = int(reg["t_inicio"].size)
        t = reg["t_inicio"].astype(np.float64)
        self.t_ord = np.sort(t)
        u = T.freq_para_u(reg["freq"])
        x = self.X0 + (self.X1 - self.X0) * t / self.dur_m
        r = reg["canal"] == 1
        y = np.where(r, self.Y_MEIO - self.FOLGA - u * self.MEIA, self.Y_MEIO + self.FOLGA + u * self.MEIA)
        topo = float(np.percentile(reg["nivel_db"], 99.9))
        b = np.clip((reg["nivel_db"] - (topo - 60)) / 60, 0, 1) ** 1.7
        cor = T.paleta(u, reg["sinal"]) * b[:, None]
        img = np.zeros((tl.H, tl.W, 3), np.float32)
        T.splat(img, tl.p(x), tl.p(y), cor, 1.1 * tl.s)
        # ganho: a textura fica clara sem estourar, qualquer que seja a densidade
        lum = img.max(axis=2)
        ref = float(np.percentile(lum[lum > 1e-6], 99.0)) if np.any(lum > 1e-6) else 1.0
        img *= 1.4 / max(ref, 1e-6)
        self.img = T.bloom(img, 0.7)
        a = ex["musica_audio"].mean(axis=1)
        cols = tl.pi(self.X1 - self.X0)
        self.env_onda_m = T.envelope_colunas(a / (np.abs(a).max() + 1e-12), cols)
        self.t_ini, self.t_fim = float(ex["inicio_s"]), float(ex["inicio_s"] + ctx.trecho_s)
        _, resto, do_mesmo = partes_nome(ctx.nome_som)
        self.leg_fim = f"{fmt_int(self.n_total)} cópias {do_mesmo} {resto}."

    def audio(self):
        return _encaixar(self.ctx.extras["audio_escala"], int(round(self.duracao * FS)))

    def desenhar(self, t):
        tl = self.tela
        p = suave((t - self.T_VARRE[0]) / (self.T_VARRE[1] - self.T_VARRE[0]))
        tm = p * self.dur_m
        xc = tl.p(self.X0 + (self.X1 - self.X0) * p)
        cols = np.arange(tl.W, dtype=np.float32)
        frente = np.clip(xc - cols + 0.5, 0, 1)
        aparece = suave(t / 0.4)
        img = tl.novo()
        img += self.img * ((0.07 + 0.93 * frente)[None, :, None] * aparece)
        if t < self.T_VARRE[1] + 0.2:
            g = np.exp(-0.5 * ((cols - xc) / tl.p(3.0)) ** 2)[None, :, None]
            y0, y1 = tl.pi(self.Y_MEIO - self.MEIA - 20), tl.pi(self.Y_MEIO + self.MEIA + 20)
            img[y0:y1] += g * T.hex_lin("#BFFFF0") * 0.35
        frame = T.tonemap(img)
        self._eixos(frame, aparece)
        # o trecho do vídeo, marcado no fim da varredura
        a_tr = suave((t - self.T_VARRE[1] - 0.1) / 0.5)
        if a_tr > 0:
            xa = self.X0 + (self.X1 - self.X0) * self.t_ini / self.dur_m
            xb = self.X0 + (self.X1 - self.X0) * self.t_fim / self.dur_m
            xb = max(xb, xa + 3)
            ya, yb = self.Y_MEIO - self.MEIA - 18, self.Y_MEIO + self.MEIA + 18
            T.retangulo(frame, tl, xa, ya, xb, yb, ACENTO, 0.12 * a_tr)
            for xx in (xa, xb):
                T.retangulo(frame, tl, xx - 1, ya, xx + 1, yb, ACENTO, 0.85 * a_tr)
            T.colar_texto(frame, tl, "o trecho", xb + 10 if xb < 760 else xa - 10, ya + 26, "mono_m", 22,
                          ACENTO, a_tr, ancora="esq" if xb < 760 else "dir")
        lo, hi = self.env_onda_m
        m = T.mascara_onda(lo, hi, tl.pi(self.H_ONDA), 0.9, 1.2 * tl.s)
        corte = int(np.clip(xc - tl.p(self.X0), 0, m.shape[1]))
        ma = m.copy()
        ma[:, corte:] *= 0.22
        T.compor(frame, np.array([0.88, 0.93, 0.95]), ma * aparece, tl.pi(self.X0), tl.pi(self.Y_ONDA))
        n = int(np.searchsorted(self.t_ord, tm, side="right"))
        self.cabecalho(frame, t, "A música inteira")
        T.colar_texto(frame, tl, fmt_int(n), 64, 1372, "mono_m", 76, T.TEXTO, aparece)
        w = T.largura_texto(tl, fmt_int(n), "mono_m", 76)
        T.colar_texto(frame, tl, "cópias" if n != 1 else "cópia", 64 + w + 16, 1372, "sans", 34,
                      T.TEXTO_2, aparece)
        por = f"{self.K} POR FATIA · " if self.K else ""
        T.colar_texto(frame, tl, f"{por}DO COMEÇO AO FIM", 64, 1420, "sans_m", 22, T.TEXTO_3, aparece,
                      espaco=0.18)
        if t < self.T_VARRE[1]:
            seg = fmt_num(self.T_VARRE[1] - self.T_VARRE[0], 0)
            self.legenda(frame, f"A música toda: {fmt_tempo(self.dur_m)} em {seg} segundos.",
                         suave((t - 0.3) / 0.5), y=470, uma_linha=True)
        else:
            self.legenda(frame, self.leg_fim, suave((t - self.T_VARRE[1]) / 0.4), y=470, uma_linha=True)
        return frame


# =============================================================================
# Cena 7 — resultado: aurora boreal com o trecho inteiro e o fechamento
# =============================================================================
@njit(parallel=True, cache=True)
def _raios(img, y_meio, a, ganho):
    """Raios de aurora: cada pixel solta um rastro exponencial para fora do horizonte
    (para cima na metade de cima, para baixo na de baixo)."""
    H, W, C = img.shape
    for x in prange(W):
        for c in range(C):
            s = 0.0
            ant = img[y_meio, x, c]
            for y in range(y_meio - 1, -1, -1):
                s = a * (s + ant)
                ant = img[y, x, c]
                img[y, x, c] += ganho * s
            s = 0.0
            ant = img[y_meio, x, c]
            for y in range(y_meio + 1, H):
                s = a * (s + ant)
                ant = img[y, x, c]
                img[y, x, c] += ganho * s


class CenaAurora(Cena):
    numero = 7
    rotulo = "RESULTADO"
    # geometria (espaço de projeto): "agora" em X_NOW; o passado escorre para a esquerda
    X_NOW, VEL = 720.0, 118.0          # px por segundo
    Y_MEIO, GAP, SPAN = 850.0, 12.0, 500.0
    IDADE_MAX = 6.0
    N_MAX = 9000
    FECHA = 3.6                        # segundos de fechamento depois do trecho
    RAIO_PX = 58.0                     # comprimento dos raios (px de projeto)
    PARA_S = 1.3                       # depois do trecho, a rolagem para em ~1,3 s

    def __init__(self, ctx):
        super().__init__(ctx)
        self.duracao = ctx.trecho_s + self.FECHA

    def preparar(self):
        ctx, tl = self.ctx, self.tela
        reg = ctx.passadas[0]
        o = np.argsort(reg["t_inicio"], kind="stable")
        self.t = reg["t_inicio"][o].astype(np.float64)
        self.u = T.freq_para_u(reg["freq"][o])
        self.r = reg["canal"][o] == 1
        topo = float(np.percentile(reg["nivel_db"], 99.9))
        self.b0 = (np.clip((reg["nivel_db"][o] - (topo - 48)) / 48, 0, 1) ** 1.8).astype(np.float32)
        self.cor = T.paleta(self.u, reg["sinal"][o])
        self.n_total = int(self.t.size)
        rng = np.random.default_rng(7)
        self.fases = rng.uniform(0, 2 * np.pi, 8)
        # áudio: o trecho com a cauda natural das últimas cópias
        n = int(round(self.duracao * FS))
        y = ctx.motor.sintetizar(reg, n_amostras=int(round((ctx.trecho_s + 3.0) * FS)))
        self._audio = _encaixar(y, n, 0.8)
        m = self._audio.mean(axis=1)
        jan = int(0.05 * FS)
        rms = np.sqrt(np.convolve(m ** 2, np.ones(jan) / jan, mode="same"))
        self.rms = rms / (np.percentile(rms[rms > 0], 95) + 1e-12) if np.any(rms > 0) else rms
        # buffer de trabalho em meia resolução (nada de detalhe de 1 px)
        self.Hh, self.Wh = tl.H // 2, tl.W // 2
        self.ws = tl.s / 2
        xs = np.arange(self.Wh, dtype=np.float32)
        ys = np.arange(self.Hh, dtype=np.float32)
        xn = self.X_NOW * self.ws
        larg = 9.0 * self.ws
        perfil = np.exp(-0.5 * ((ys - self.Y_MEIO * self.ws) / (0.45 * self.SPAN * self.ws)) ** 2)
        x_lo, x_hi = int(max(xn - 5 * larg, 0)), int(min(xn + 5 * larg + 1, self.Wh))
        coluna = np.exp(-0.5 * ((xs[x_lo:x_hi] - xn) / larg) ** 2)
        self.faixa = ((perfil[:, None] * coluna[None, :])[..., None] * T.hex_lin("#A8FFF0")).astype(np.float32)
        self.faixa_x = (x_lo, x_hi)
        self.perfil = ctx.extras.get("perfil", "")
        # exposição automática: mede alguns quadros e ajusta o ganho para a mesma aparência
        # com qualquer densidade de cópias
        self.ganho = 1.0
        amostras = []
        for tt in np.linspace(0.6, max(ctx.trecho_s - 0.2, 0.7), 8):
            c = self._camada(float(tt))
            lum = c.max(axis=2)
            if np.any(lum > 1e-6):
                amostras.append(float(np.percentile(lum[lum > 1e-6], 99.5)))
        self.ganho = 0.85 / max(float(np.median(amostras)) if amostras else 1.0, 1e-6)

    def audio(self):
        return self._audio

    def _rolagem(self, t):
        """Distância rolada até t (px): velocidade constante durante o trecho e freando
        até parar no fechamento, para a aurora assentar atrás do texto."""
        te = self.ctx.trecho_s
        t = np.asarray(t, dtype=np.float64)
        depois = np.maximum(t - te, 0)
        return self.VEL * (np.minimum(t, te) + self.PARA_S * (1 - np.exp(-depois / self.PARA_S)))

    def _cortina(self, y, t):
        """Deslocamento horizontal ondulado (cortinas), em px de projeto."""
        f = self.fases
        return (22 * np.sin(y * 0.0105 + t * 0.9 + f[0]) + 10 * np.sin(y * 0.023 - t * 1.4 + f[1])
                + 4 * np.sin(y * 0.051 + t * 2.1 + f[2]))

    def _dobras(self, t):
        """Brilho por coluna (dobras da cortina), entre ~0,3 e 1."""
        x = np.arange(self.Wh, dtype=np.float32) / self.ws
        f = self.fases
        d = (np.sin(x * 0.012 + t * 0.35 + f[3]) + 0.6 * np.sin(x * 0.031 - t * 0.6 + f[4])
             + 0.35 * np.sin(x * 0.074 + t * 0.9 + f[5]))
        return (0.66 + 0.34 * d / 1.95).astype(np.float32)

    def _camada(self, t):
        """Partículas (as N mais brilhantes do instante) + raios, em meia resolução."""
        lo = int(np.searchsorted(self.t, t - self.IDADE_MAX))
        hi = int(np.searchsorted(self.t, t, side="right"))
        camada = np.zeros((self.Hh, self.Wh, 3), np.float32)
        if hi > lo:
            idade = t - self.t[lo:hi]
            env = ((1 - np.exp(-idade / 0.015)) * (0.34 + 0.66 * np.exp(-idade / 0.25))
                   * np.exp(-idade / 3.2)).astype(np.float32)
            b = self.b0[lo:hi] * env
            sel = np.arange(b.size)
            if b.size > self.N_MAX:
                sel = np.argpartition(-b, self.N_MAX)[: self.N_MAX]
            b, idade = b[sel], idade[sel]
            u = self.u[lo:hi][sel]
            r = self.r[lo:hi][sel]
            b0 = self.b0[lo:hi][sel]
            dist = self.GAP + u * self.SPAN + np.minimum(idade, 3.0) * 8.0   # sobe devagar
            y = np.where(r, self.Y_MEIO - dist, self.Y_MEIO + dist)
            rolou = self._rolagem(t) - self._rolagem(self.t[lo:hi][sel])
            x = self.X_NOW - rolou + self._cortina(y, t) * np.minimum(idade / 0.8, 1)
            cor = self.cor[lo:hi][sel] * (self.ganho * b)[:, None]
            tam = 1.6 + 2.6 * b0 + 1.6 * np.minimum(idade, 2.5)
            for a_, z_, sig in ((0, 2.6, 1.8), (2.6, 4.4, 3.0), (4.4, 99, 5.0)):
                m = (tam >= a_) & (tam < z_)
                if np.any(m):
                    T.splat(camada, x[m] * self.ws, y[m] * self.ws, cor[m], sig * self.ws)
        _raios(camada, int(self.Y_MEIO * self.ws), np.float32(np.exp(-1.0 / (self.RAIO_PX * self.ws))),
               np.float32(0.06))
        camada *= self._dobras(t)[None, :, None]
        return camada

    def desenhar(self, t):
        tl = self.tela
        camada = self._camada(t)
        # faixa do "agora", pulsando com o volume
        i = min(int(t * FS), self.rms.size - 1)
        fim = suave((t - (self.ctx.trecho_s + 0.2)) / 1.0)
        pulso = (0.015 + 0.10 * float(np.clip(self.rms[i], 0, 1.4))) * (1 - fim)
        x_lo, x_hi = self.faixa_x
        camada[:, x_lo:x_hi] += self.faixa * pulso
        camada = T.bloom(camada, 0.9, inplace=True)
        img = tl.novo()
        T._amplia_somar(img, camada, np.float32(1.0 - 0.6 * fim))
        frame = T.tonemap(img)
        # contador discreto enquanto toca
        n = int(np.searchsorted(self.t, t, side="right"))
        a_c = suave(t / 0.5) * (1 - suave((t - self.ctx.trecho_s) / 0.5))
        if a_c > 0:
            T.colar_texto(frame, tl, fmt_int(n), 64, 1400, "mono_m", 34, T.TEXTO, 0.85 * a_c)
            w = T.largura_texto(tl, fmt_int(n), "mono_m", 34)
            T.colar_texto(frame, tl, "cópias", 64 + w + 10, 1400, "sans", 24, T.TEXTO_2, 0.85 * a_c)
        # fechamento: "1 som. N cópias." + @
        tf = t - (self.ctx.trecho_s + 0.45)
        if tf > 0:
            a1, a2, a3 = sai(tf / 0.5), sai((tf - 0.45) / 0.5), sai((tf - 0.95) / 0.5)
            T.colar_texto(frame, tl, "1 som.", 64, 760 - 12 * (1 - a1), "serif", 172, T.TEXTO, a1)
            T.colar_texto(frame, tl, f"{fmt_int(self.n_total)} cópias.", 64, 905 - 12 * (1 - a2), "serif",
                          124, T.TEXTO, a2)
            if self.perfil:
                T.colar_texto(frame, tl, self.perfil, 66, 1010, "sans_m", 40, ACENTO, a3)
        return frame
