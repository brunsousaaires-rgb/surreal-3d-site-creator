"""Cenas 0 e 1: o gancho e o som. Tudo o que aparece vem do próprio SOM X e do átomo
(duração, ataque, tamanho do grão, frequência da nota)."""
from __future__ import annotations

import numpy as np

from .. import audio as AU
from ..config import FS
from ..voz import INSTRUMENTOS
from . import tela as T
from .cenas import Cena, fmt_num, partes_nome, sai, suave, texto_rico

ACENTO = "#2FF2C8"


def _colocar(y: np.ndarray, x: np.ndarray, t: float, ganho: float = 1.0, fade_s: float = 0.04):
    """Soma o som mono x em y (estéreo) a partir de t, cortando no fim com rampa."""
    a = int(round(t * FS))
    m = min(x.size, y.shape[0] - a)
    if m <= 0:
        return
    seg = x[:m] * ganho
    if m < x.size:
        r = min(int(fade_s * FS), m)
        seg = seg.copy()
        seg[m - r:] *= np.linspace(1, 0, r)
    y[a:a + m] += seg[:, None]


def _pico(x: np.ndarray, alvo: float = 0.7) -> float:
    return alvo / (np.abs(x).max() + 1e-12)


def _brilho_cabeca(img, tela, x, y, intensidade, cor="#BFFFF0"):
    """Partícula luminosa na posição da cabeça de leitura."""
    if intensidade <= 0.003:
        return
    c = T.hex_lin(cor)
    T.splat(img, [tela.p(x)], [tela.p(y)], (c * intensidade)[None], 5.0 * tela.s)
    T.splat(img, [tela.p(x)], [tela.p(y)], (c * intensidade * 0.25)[None], 22.0 * tela.s)


# =============================================================================
# Cena 0 — gancho
# =============================================================================
class CenaGancho(Cena):
    numero = 0
    rotulo = ""
    duracao = 3.0
    T_SOM = 0.45
    X0, X1 = 64, 900
    Y_ONDA, H_ONDA = 1010, 150

    def preparar(self):
        ex = self.ctx.extras
        som = ex["som"]
        self.max_s = self.duracao - self.T_SOM - 0.1
        self.onda = som.original[: int(self.max_s * FS)]
        self.dur = self.onda.size / FS
        self.ganho = _pico(som.original)
        cols = self.tela.pi(self.X1 - self.X0)
        self.env = T.envelope_colunas(self.onda / (np.abs(self.onda).max() + 1e-12), cols)
        # envelope para o brilho da cabeça de leitura
        n = max(1, int(0.01 * FS))
        e = np.sqrt(np.convolve(self.onda ** 2, np.ones(n) / n, mode="same"))
        self.env_rms = e / (e.max() + 1e-12)
        art, resto, _ = partes_nome(self.ctx.nome_som)
        self.tokens = [(w, "serif", T.TEXTO, 1.0) for w in "Essa música foi feita com".split()]
        self.tokens.append((art, "serif_i", ACENTO, 1.0))
        palavras = (resto + ".").split()
        self.tokens += [(w, "serif", T.TEXTO, 1.0) for w in palavras]

    def audio(self):
        y = np.zeros((int(round(self.duracao * FS)), 2))
        _colocar(y, self.onda, self.T_SOM, self.ganho)
        return y

    def desenhar(self, t):
        tl = self.tela
        img = tl.novo()
        prog = (t - self.T_SOM) / max(self.dur, 1e-3)
        yc = self.Y_ONDA + self.H_ONDA / 2
        if 0 <= prog <= 1:
            i = min(int(prog * self.onda.size), self.onda.size - 1)
            xh = self.X0 + (self.X1 - self.X0) * prog
            _brilho_cabeca(img, tl, xh, yc, 0.5 + 2.5 * float(self.env_rms[i]))
        frame = T.tonemap(T.bloom(img, 0.9, inplace=True))
        # título: visível desde o primeiro quadro (vira a capa do vídeo)
        sobe = 10 * (1 - sai(t / 0.35))
        texto_rico(frame, tl, self.tokens, 64, 560 + sobe, 840, 118, 1.04)
        # a onda do som: tocada em claro, o resto apagado
        lo, hi = self.env
        m = T.mascara_onda(lo, hi, tl.pi(self.H_ONDA), 0.92, 1.4 * tl.s)
        corte = int(np.clip(prog, 0, 1) * m.shape[1]) if t >= self.T_SOM else 0
        ma = m * 0.28
        ma[:, :corte] = m[:, :corte] * 0.95
        T.compor(frame, np.array([0.93, 0.95, 0.97]), ma, tl.pi(self.X0), tl.pi(self.Y_ONDA))
        tit = self.ctx.extras.get("musica_titulo")
        yr = self.Y_ONDA + self.H_ONDA + 52
        w = T.colar_texto(frame, tl, "O SOM ORIGINAL", 64, yr, "sans_m", 22, T.TEXTO_3, 1.0, espaco=0.18)
        T.colar_texto(frame, tl, f"{fmt_num(self.ctx.extras['som'].duracao_s, 2)} s", 64 + w + 18, yr,
                      "mono", 22, T.TEXTO_2, 1.0)
        if tit:
            T.colar_texto(frame, tl, f"música: {tit}", 64, self.Y_ONDA + self.H_ONDA + 92, "sans",
                          26, T.TEXTO_2, 1.0)
        return frame


# =============================================================================
# Cena 1 — o som: a onda inteira, o zoom no ataque e a nota afinada
# =============================================================================
class CenaSom(Cena):
    numero = 1
    rotulo = "O SOM"
    duracao = 6.0
    T_PLAY = 0.35
    T_ZOOM = (2.05, 2.85)
    T_GRAO = 3.0
    T_NOTA = 3.7
    X0, X1 = 64, 900
    Y_A, H_A = 560, 210
    Y_B, H_B = 930, 150

    def preparar(self):
        ex = self.ctx.extras
        self.som, self.atomo, self.cru = ex["som"], ex["atomo"], ex["atomo_cru"]
        x = self.som.original
        self.max_s = self.T_ZOOM[0] - self.T_PLAY + 0.05
        self.x = x
        self.pico = np.abs(x).max() + 1e-12
        self.dur = x.size / FS
        self.dur_toca = min(self.dur, self.max_s)
        info = self.atomo.info
        if "regiao" in info:        # cantarolar: o pedaço da voz que virou a nota-base
            r0, r1 = info["regiao"]
            self.grao = AU.rampas(x[r0:r1].copy(), 0.002, min(0.025, (r1 - r0) / FS / 3))
            self.regiao_rot = info.get("regiao_rotulo", "ataque")
        else:
            r0 = max(0, self.som.ataque - int(0.002 * FS))
            r1 = r0 + self.cru.onda.size
            self.grao, self.regiao_rot = self.cru.onda, "ataque"
        self.g0, self.g1 = r0 / FS, r1 / FS
        self.grao_ms = (r1 - r0) / FS * 1000
        self.inst = info.get("instrumento")
        self.analise = info.get("analise", {})
        n = max(1, int(0.01 * FS))
        e = np.sqrt(np.convolve(x ** 2, np.ones(n) / n, mode="same"))
        self.env_rms = e / (e.max() + 1e-12)
        self.cols = self.tela.pi(self.X1 - self.X0)
        self.env_cheio = T.envelope_colunas(x / self.pico, self.cols)
        self.afinado = self.atomo.nome == "afinado" or self.inst is not None
        nota = self.atomo.onda[: int(0.75 * FS)]
        self.nota = nota
        self.env_nota = T.envelope_colunas(nota / (np.abs(nota).max() + 1e-12), self.cols)
        cor = T.paleta(T.freq_para_u([self.atomo.f_ref]), [1])[0]
        self.cor_nota = T.linear_para_srgb(cor)
        self.cor_nota_hex = "#%02X%02X%02X" % tuple(int(255 * c) for c in self.cor_nota)
        d = self.som.duracao_s
        if 0.95 <= d < 1.05:
            self.txt_dur = "1 segundo."
        else:
            self.txt_dur = f"{fmt_num(d, 1)} {'segundo' if d < 2 else 'segundos'}."

    def audio(self):
        y = np.zeros((int(round(self.duracao * FS)), 2))
        x = self.x[: int(self.dur_toca * FS)]
        _colocar(y, x, self.T_PLAY, _pico(self.x))
        _colocar(y, self.grao, self.T_GRAO, _pico(self.grao))
        if self.afinado:
            _colocar(y, self.atomo.onda, self.T_NOTA, 0.6)
        return y

    def _vista(self, t):
        z = suave((t - self.T_ZOOM[0]) / (self.T_ZOOM[1] - self.T_ZOOM[0]))
        m = 0.06 * (self.g1 - self.g0)
        v0 = (1 - z) * 0.0 + z * (self.g0 - m)
        v1 = (1 - z) * self.dur + z * (self.g1 + m)
        return v0, v1, z

    def desenhar(self, t):
        tl = self.tela
        img = tl.novo()
        v0, v1, z = self._vista(t)
        X = lambda s: self.X0 + (self.X1 - self.X0) * (s - v0) / (v1 - v0)  # noqa: E731
        yc = self.Y_A + self.H_A / 2
        prog = (t - self.T_PLAY) / self.dur_toca
        if 0 <= prog <= 1:
            i = min(int(prog * self.dur_toca * FS), self.x.size - 1)
            _brilho_cabeca(img, tl, X(prog * self.dur_toca), yc, 0.4 + 2.2 * float(self.env_rms[i]))
        tg = t - self.T_GRAO
        if 0 <= tg < 0.5:  # o grão "acende" quando toca
            _brilho_cabeca(img, tl, (self.X0 + self.X1) / 2, yc, 1.6 * np.exp(-tg / 0.12), "#7BFFE0")
        if self.afinado and t >= self.T_NOTA:
            tn = t - self.T_NOTA
            xb = self.X0 + (self.X1 - self.X0) * min(tn / 0.75, 1)
            _brilho_cabeca(img, tl, xb, self.Y_B + self.H_B / 2,
                           1.4 * np.exp(-tn / 0.5) * (tn < 0.75), self.cor_nota_hex)
        frame = T.tonemap(T.bloom(img, 0.9, inplace=True))
        if self.inst and self.analise.get("nota"):
            sub = f"{fmt_num(self.som.duracao_s, 2)} s · voz em {self.analise['nota']}"
        else:
            sub = f"{fmt_num(self.som.duracao_s, 2)} s · ataque em {fmt_num(self.som.ataque / FS * 1000, 0)} ms"
        self.cabecalho(frame, t, "O som", sub=sub)
        # painel A: a onda (zoom contínuo até o ataque)
        if z <= 0.001:
            lo, hi = self.env_cheio
        else:
            a, b = int(max(v0, 0) * FS), int(min(v1, self.dur) * FS)
            seg = np.zeros(int(round((v1 - v0) * FS)) + 1)
            o = int(round((max(v0, 0) - v0) * FS))
            seg[o:o + (b - a)] = self.x[a:b][: seg.size - o]
            lo, hi = T.envelope_colunas(seg / self.pico, self.cols)
        m = T.mascara_onda(lo, hi, tl.pi(self.H_A), 0.92, 1.3 * tl.s)
        a_onda = suave(t / 0.3)
        if t < self.T_PLAY + self.dur_toca:
            corte = int(np.clip(prog, 0, 1) * self.dur_toca / self.dur * m.shape[1]) if prog >= 0 else 0
            ma = m * 0.3
            ma[:, :corte] = m[:, :corte] * 0.95
        else:
            ma = m * 0.95
        T.compor(frame, np.array([0.93, 0.95, 0.97]), ma * a_onda, tl.pi(self.X0), tl.pi(self.Y_A))
        # caixa do ataque (aparece antes do zoom e vira a tela inteira)
        a_box = suave((t - (self.T_ZOOM[0] - 0.45)) / 0.35)
        if a_box > 0:
            xa, xb = max(X(self.g0), self.X0), min(X(self.g1), self.X1)
            T.retangulo(frame, tl, xa, self.Y_A - 10, xb, self.Y_A + self.H_A + 10, ACENTO, 0.10 * a_box)
            for xx in (xa, xb):
                T.retangulo(frame, tl, xx - 1, self.Y_A - 10, xx + 1, self.Y_A + self.H_A + 10, ACENTO,
                            0.8 * a_box)
            T.colar_texto(frame, tl, f"{self.regiao_rot} · {fmt_num(self.grao_ms, 0)} ms", xa, self.Y_A - 22,
                          "mono_m", 24, ACENTO, a_box)
        # escala de tempo
        if z < 0.5:
            esq, dir_ = "0 s", f"{fmt_num(self.dur, 2)} s"
        else:
            esq, dir_ = "0 ms", f"{fmt_num(self.grao_ms, 0)} ms"
        a_esc = a_onda * (abs(z - 0.5) * 2) ** 0.5  # some no meio do zoom e volta
        T.colar_texto(frame, tl, esq, self.X0, self.Y_A + self.H_A + 44, "mono", 20, T.TEXTO_3, a_esc)
        T.colar_texto(frame, tl, dir_, self.X1, self.Y_A + self.H_A + 44, "mono", 20, T.TEXTO_3, a_esc,
                      ancora="dir")
        # painel B: a nota afinada (o átomo de onde saem todas as cópias)
        if t >= self.T_NOTA - 0.4:
            a_b = suave((t - (self.T_NOTA - 0.4)) / 0.4)
            rot = "a nota" if self.afinado else "a cópia base"
            if self.inst and self.inst != "voz":
                rot = f"a nota · {INSTRUMENTOS[self.inst]['rotulo']}"
            T.colar_texto(frame, tl, rot.upper(), self.X0, self.Y_B - 26, "sans_m", 22, T.TEXTO_3,
                          a_b, espaco=0.18)
            T.colar_texto(frame, tl, f"{fmt_num(self.atomo.f_ref, 1)} Hz", self.X1, self.Y_B - 24,
                          "mono_m", 30, self.cor_nota_hex, a_b, ancora="dir")
            if self.afinado:
                lo, hi = self.env_nota
                mb = T.mascara_onda(lo, hi, tl.pi(self.H_B), 0.92, 1.3 * tl.s)
                vis = int(mb.shape[1] * sai(max(t - self.T_NOTA, 0) / 0.75))
                mb[:, vis:] *= 0.0
            else:
                env = T.envelope_colunas(self.cru.onda / (np.abs(self.cru.onda).max() + 1e-12), self.cols)
                mb = T.mascara_onda(env[0], env[1], tl.pi(self.H_B), 0.92, 1.3 * tl.s)
            T.compor(frame, self.cor_nota, mb * a_b, tl.pi(self.X0), tl.pi(self.Y_B))
            if self.inst:
                T.colar_texto(frame, tl, self.atomo.info.get("descricao", ""),
                              self.X0, self.Y_B + self.H_B + 40, "mono", 20, T.TEXTO_3, a_b)
            elif self.afinado:
                T.colar_texto(frame, tl, f"o ataque fazendo vibrar uma corda · {fmt_num(self.grao_ms, 0)} ms "
                              f"+ {fmt_num(self.atomo.info.get('sustentacao_s', 0.6), 1)} s",
                              self.X0, self.Y_B + self.H_B + 40, "mono", 20, T.TEXTO_3, a_b)
        # legendas: a duração, o ataque, a nota
        if t < self.T_ZOOM[0] - 0.2:
            leg, a_l = f"{self.txt_dur} Um único som.", suave((t - 0.25) / 0.4) * (1 - suave((t - (self.T_ZOOM[0] - 0.45)) / 0.25))
        elif t < self.T_NOTA - 0.2:
            parte = {"ataque": "o ataque", "pedaço": "um pedaço", "batida": "a batida"}[self.regiao_rot]
            leg = f"Dele, só {parte}: {fmt_num(self.grao_ms, 0)} milissegundos."
            a_l = suave((t - (self.T_ZOOM[0] - 0.2)) / 0.3) * (1 - suave((t - (self.T_NOTA - 0.45)) / 0.25))
        else:
            if self.inst and self.inst != "voz":
                leg = f"Como {INSTRUMENTOS[self.inst]['nome']}. Todas as cópias saem daqui."
            elif self.afinado:
                leg = "Afinado numa nota. Todas as cópias saem daqui."
            else:
                leg = "Todas as cópias saem daqui."
            a_l = suave((t - (self.T_NOTA - 0.2)) / 0.3)
        self.legenda(frame, leg, a_l)
        return frame
