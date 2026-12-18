"""Cenas do vídeo. Cada cena sabe o próprio áudio e desenha um quadro para um instante t.

Os números na tela vêm sempre dos registros (ou do áudio sintetizado a partir deles).
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from ..config import FS
from . import tela as T


def fmt_num(v: float, casas: int = 1) -> str:
    """Número no padrão brasileiro: 1.234,5"""
    s = f"{v:,.{casas}f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def fmt_int(v: int) -> str:
    return f"{int(v):,}".replace(",", ".")


def suave(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def sai(x):  # ease-out cúbico
    x = np.clip(x, 0, 1)
    return 1 - (1 - x) ** 3


@dataclass
class Contexto:
    """Tudo o que as cenas precisam: tela, motor, registros e áudio de cada passada."""
    tela: T.Tela
    motor: object
    passadas: dict            # K -> registros do trecho
    audio_passada: dict       # K -> áudio estéreo sintetizado dos registros
    trecho_s: float
    nome_som: str = "som"
    extras: dict = field(default_factory=dict)


class Cena:
    numero = 0
    rotulo = ""
    duracao = 5.0

    def __init__(self, ctx: Contexto):
        self.ctx = ctx
        self.tela = ctx.tela

    def n_quadros(self, fps: int) -> int:
        return int(round(self.duracao * fps))

    def audio(self) -> np.ndarray:
        return np.zeros((int(round(self.duracao * FS)), 2))

    def preparar(self) -> None:
        pass

    def desenhar(self, t: float) -> np.ndarray:
        raise NotImplementedError

    # elementos comuns -------------------------------------------------------
    def cabecalho(self, frame, t, titulo: str, legenda: str = "", alfa_legenda: float = 1.0,
                  sub: str = "") -> None:
        tl = self.tela
        a = suave(t / 0.45)
        T.colar_texto(frame, tl, titulo, 64, 372 - 14 * (1 - a), "serif", 104, T.TEXTO, a)
        if sub:
            T.colar_texto(frame, tl, sub, 66, 426, "mono", 26, T.TEXTO_2, a)
        if legenda:
            self.legenda(frame, legenda, alfa_legenda * suave((t - 0.25) / 0.5))

    def legenda(self, frame, texto: str, alfa: float, y: float = 1392, uma_linha: bool = False) -> None:
        """Legenda em sans, quebrando em até 2 linhas dentro da zona segura (ou, com
        uma_linha, numa linha só, encolhendo a fonte até caber)."""
        tl = self.tela
        if uma_linha:
            tam = 42.0
            while tam > 26 and T.largura_texto(tl, texto, "sans_m", tam) > 860:
                tam -= 1
            T.colar_texto(frame, tl, texto, 64, y, "sans_m", tam, T.TEXTO, alfa)
            return
        linhas = _quebrar(tl, texto, "sans_m", 42, 860)
        y0 = y - 54 * (len(linhas) - 1)
        for i, ln in enumerate(linhas):
            T.colar_texto(frame, tl, ln, 64, y0 + 54 * i, "sans_m", 42, T.TEXTO, alfa)


def partes_nome(nome: str) -> tuple[str, str, str]:
    """"um barulho de porta" -> ("UM", "barulho de porta", "do mesmo"). Sem artigo, usa "um"."""
    palavras = nome.strip().split()
    if palavras and palavras[0].lower() in ("um", "uma"):
        art, resto = palavras[0].lower(), " ".join(palavras[1:])
    else:
        art, resto = "um", " ".join(palavras)
    return art.upper(), resto, ("da mesma" if art == "uma" else "do mesmo")


def _linhas_rico(tela, tokens, largura, tam):
    esp = T.largura_texto(tela, " ", "serif", tam)
    linhas, atual, larg = [], [], 0.0
    for tok in tokens:
        w = T.largura_texto(tela, tok[0], tok[1], tam)
        if atual and larg + esp + w > largura:
            linhas.append(atual)
            atual, larg = [], 0.0
        atual.append((tok, w))
        larg += (esp if len(atual) > 1 else 0.0) + w
    if atual:
        linhas.append(atual)
    return linhas, esp


def texto_rico(frame, tela, tokens, x, y, largura, tam, entrelinha=1.08, alfa=1.0,
               equilibrar=True) -> float:
    """Texto com estilos por palavra: tokens = [(palavra, fonte, cor, alfa_extra)].
    Quebra as linhas dentro de `largura` (equilibradas: sem uma palavra sozinha na
    última linha); (x, y) = linha de base da primeira linha. Devolve a última linha de base."""
    linhas, esp = _linhas_rico(tela, tokens, largura, tam)
    if equilibrar and len(linhas) > 1:
        lw = largura
        while lw > largura * 0.5:
            tent, _ = _linhas_rico(tela, tokens, lw - 10, tam)
            if len(tent) > len(linhas):
                break
            lw -= 10
            linhas = tent
    yy = y
    for i, ln in enumerate(linhas):
        yy = y + i * tam * entrelinha
        xx = x
        for (txt, fnt, cor, a2), w in ln:
            T.colar_texto(frame, tela, txt, xx, yy, fnt, tam, cor, alfa * a2)
            xx += w + esp
    return yy


def _quebrar(tela, texto, nome, tam, largura_max):
    palavras = texto.split()
    linhas, atual = [], ""
    for p in palavras:
        teste = (atual + " " + p).strip()
        if T.largura_texto(tela, teste, nome, tam) <= largura_max or not atual:
            atual = teste
        else:
            linhas.append(atual)
            atual = p
    if atual:
        linhas.append(atual)
    return linhas


# =============================================================================
# Cena 2 — um instante: 6 cópias entram uma a uma e a soma vai se formando
# =============================================================================
class CenaInstante(Cena):
    numero = 2
    rotulo = "UM INSTANTE"
    duracao = 7.0
    K = 6

    def preparar(self):
        ctx = self.ctx
        reg = ctx.passadas[self.K]
        # fatia mais forte longe das bordas, no canal mais forte
        t_vis = ctx.motor.t_visual(reg)
        ok = (t_vis > 0.12 * ctx.trecho_s) & (t_vis < 0.8 * ctx.trecho_s)
        energia = {}
        for q, c, g in zip(reg["quadro"][ok], reg["canal"][ok], np.abs(reg["ganho"][ok])):
            energia[(q, c)] = energia.get((q, c), 0.0) + float(g) ** 2
        (q, c) = max(energia, key=energia.get)
        sel = np.nonzero((reg["quadro"] == q) & (reg["canal"] == c))[0]
        sel = sel[np.argsort(reg["posto"][sel])][: self.K]
        self.idx, self.quadro, self.canal = sel, int(q), int(c)
        self.reg = {k: v[sel] for k, v in reg.items()}
        # ondas de cada cópia no mesmo eixo de tempo
        inicio = self.reg["t_inicio"]
        ondas = [ctx.motor.onda(self.reg, i) for i in range(len(sel))]
        t0 = float(inicio.min())
        fim = max(float(inicio[i]) + ondas[i].size / FS for i in range(len(sel)))
        jan = min(fim - t0, max(0.4, 2 * ctx.motor.hop_s))
        n = int(round(jan * FS))
        self.ondas = np.zeros((len(sel), n))
        for i, o in enumerate(ondas):
            a = int(round((inicio[i] - t0) * FS))
            m = min(o.size, n - a)
            if m > 0:
                self.ondas[i, a:a + m] = o[:m]
        self.t0_janela = t0
        self.somas = np.cumsum(self.ondas, axis=0)
        self.entradas = 0.55 + 0.78 * np.arange(len(sel))
        self.t_soma = self.entradas[-1] + 0.9
        # instante central da fatia (o que o viral chama de centro da fatia)
        self.t_fatia = float(ctx.motor.t_visual(self.reg).mean())
        # pré-calcula envelopes (por coluna) das ondas e das somas
        tl = self.tela
        self.x0, self.x1 = 64, 900
        cols = tl.pi(self.x1 - self.x0)
        # cada cópia na própria escala (para ver a forma), encolhida conforme o nível
        db = self.reg["nivel_db"].astype(float)
        rel = 0.3 + 0.7 * np.clip((db - (db.max() - 30)) / 30, 0, 1)
        self.env_ondas = [T.envelope_colunas(o / (np.abs(o).max() + 1e-12) * r, cols)
                          for o, r in zip(self.ondas, rel)]
        picos = np.abs(self.somas).max(axis=1) + 1e-12
        pico_s = picos.max()
        self.env_somas = [T.envelope_colunas(s / pico_s, cols) for s in self.somas]
        self.cores = T.linear_para_srgb(T.paleta(T.freq_para_u(self.reg["freq"]), self.reg["sinal"]))

    def audio(self):
        n = int(round(self.duracao * FS))
        y = np.zeros(n)
        for i, t in enumerate(self.entradas):
            s = self.somas[i]
            a = int(t * FS)
            m = min(s.size, n - a)
            y[a:a + m] += s[:m]
        a = int(self.t_soma * FS)
        for rep in range(2):  # a soma completa, duas vezes
            b = a + rep * int(0.55 * FS)
            m = min(self.somas[-1].size, n - b)
            if m > 0:
                y[b:b + m] += self.somas[-1][:m]
        return np.stack([y, y], axis=1)

    def desenhar(self, t):
        ctx, tl = self.ctx, self.tela
        frame = T.tonemap(tl.novo())
        canal = "L" if self.canal == 0 else "R"
        self.cabecalho(frame, t, "Um instante",
                       sub=f"fatia {self.quadro} · {fmt_num(self.t_fatia, 3)} s · canal {canal}")
        # cabeçalho da tabela
        a_tab = suave((t - 0.3) / 0.4)
        y_tab = 512
        for txt, x in (("Nº", 64), ("ALTURA", 150), ("NÍVEL", 420), ("SINAL", 650)):
            T.colar_texto(frame, tl, txt, x, y_tab, "sans_m", 22, T.TEXTO_3, a_tab, espaco=0.18)
        lane_h, y_lane0 = 96, 540
        cols = tl.pi(self.x1 - self.x0)
        for i in range(len(self.idx)):
            te = t - self.entradas[i]
            if te < 0:
                continue
            a = sai(te / 0.35)
            y = y_lane0 + i * lane_h
            cor_hex = "#%02X%02X%02X" % tuple(int(255 * c) for c in self.cores[i])
            hz = float(self.reg["freq"][i])
            db = float(self.reg["nivel_db"][i])
            sg = "+" if self.reg["sinal"][i] >= 0 else "−"
            T.colar_texto(frame, tl, f"{i + 1}", 64, y + 30, "mono_m", 30, cor_hex, a)
            T.colar_texto(frame, tl, f"{fmt_num(hz, 1)} Hz", 150, y + 30, "mono", 30, T.TEXTO, a)
            T.colar_texto(frame, tl, f"{fmt_num(db, 1)} dB", 420, y + 30, "mono", 30, T.TEXTO_2, a)
            T.colar_texto(frame, tl, sg, 668, y + 30, "mono_m", 34, cor_hex, a)
            # a onda da cópia, desenhada da esquerda para a direita
            lo, hi = self.env_ondas[i]
            h = tl.pi(44)
            m = T.mascara_onda(lo, hi, h, 0.95, 1.4 * tl.s)
            vis = int(cols * sai(te / 0.5))
            m[:, vis:] = 0
            T.compor(frame, self.cores[i], m * a * 0.95, tl.pi(self.x0), tl.pi(y + 42))
        # soma
        k = int(np.sum(t >= self.entradas))
        if k > 0:
            y_s = 1150
            a = suave((t - self.entradas[0]) / 0.4)
            T.colar_texto(frame, tl, "SOMA", 64, y_s - 14, "sans_m", 22, T.TEXTO_3, a, espaco=0.18)
            T.colar_texto(frame, tl, f"{k} {'cópia' if k == 1 else 'cópias'}", 900, y_s - 14,
                          "mono", 24, T.TEXTO_2, a, ancora="dir")
            lo, hi = self.env_somas[k - 1]
            if k >= 2:  # transição suave entre a soma anterior e a nova
                f = sai((t - self.entradas[k - 1]) / 0.35)
                lo0, hi0 = self.env_somas[k - 2]
                lo, hi = lo0 + (lo - lo0) * f, hi0 + (hi - hi0) * f
            h = tl.pi(170)
            m = T.mascara_onda(lo, hi, h, 0.92, 1.6 * tl.s)
            brilho = 0.75 + 0.25 * suave((t - self.t_soma) / 0.3)
            T.compor(frame, np.array([0.93, 0.95, 0.97]) * brilho, m * a, tl.pi(self.x0), tl.pi(y_s))
        n_cop = len(self.idx)
        _, resto, do_mesmo = partes_nome(ctx.nome_som)
        self.legenda(frame, ctx.extras.get("legenda_instante",
                                           f"{n_cop} cópias {do_mesmo} {resto}, cada uma no seu tom."),
                     suave((t - self.t_soma) / 0.5))
        return frame


# =============================================================================
# Cenas 3 a 5 — passadas: gráfico de pontos dos dois canais, cursor e contador
# =============================================================================
class CenaPassadas(Cena):
    """segmentos: lista de (K, duração, título, legenda)."""

    def __init__(self, ctx, numero, rotulo, segmentos, janela_s):
        super().__init__(ctx)
        self.numero, self.rotulo = numero, rotulo
        self.segmentos = segmentos
        self.duracao = float(sum(s[1] for s in segmentos))
        self.janela_s = janela_s

    # geometria do gráfico (espaço de projeto)
    X0, X1 = 96, 904
    Y_MEIO, MEIA, FOLGA = 805, 300, 6
    Y_ONDA, H_ONDA = 1170, 120

    def _xy(self, reg):
        t = self.ctx.motor.t_visual(reg)
        u = T.freq_para_u(reg["freq"])
        x = self.X0 + (self.X1 - self.X0) * t / self.janela_s
        r = reg["canal"] == 1
        y = np.where(r, self.Y_MEIO - self.FOLGA - u * self.MEIA, self.Y_MEIO + self.FOLGA + u * self.MEIA)
        return x, y, t

    def preparar(self):
        ctx, tl = self.ctx, self.tela
        todas = ctx.passadas[0]
        tv = ctx.motor.t_visual(todas)
        ok = (tv >= 0) & (tv < self.janela_s)
        niveis = todas["nivel_db"][ok]
        self.topo_db = float(np.percentile(niveis, 99.95))
        self.faixa_db = 60.0
        self.camadas = {}
        for K, *_ in self.segmentos:
            reg = ctx.passadas[K]
            x, y, tvis = self._xy(reg)
            ok = (tvis >= 0) & (tvis < self.janela_s) & (reg["freq"] <= T.F_MAX) & (reg["freq"] >= T.F_MIN)
            x, y, tvis = x[ok], y[ok], tvis[ok]
            b = np.clip((reg["nivel_db"][ok] - (self.topo_db - self.faixa_db)) / self.faixa_db, 0, 1)
            cor = T.paleta(T.freq_para_u(reg["freq"][ok]), reg["sinal"][ok])
            densidade = np.count_nonzero(ok) / max(self.janela_s, 1e-3)
            img = np.zeros((tl.H, tl.W, 3), dtype=np.float32)
            if densidade < 3000:  # poucos pontos: grandes e brilhantes
                f = min(1.0, (400.0 / max(densidade, 1.0)) ** 0.25)
                classes = ((0.0, 0.35, 2.0 * f), (0.35, 0.7, 3.2 * f), (0.7, 1.01, 4.6 * f))
                ganho = 1.6 * min(1.0, (400.0 / max(densidade, 1.0)) ** 0.75)
            else:  # muitos pontos: vira textura, como um espectrograma
                classes = ((0.0, 0.5, 0.9), (0.5, 1.01, 1.4))
                ganho = 0.55
            for lo, hi, sig in classes:
                m = (b >= lo) & (b < hi)
                if np.any(m):
                    T.splat(img, tl.p(x[m]), tl.p(y[m]), cor[m] * (ganho * b[m] ** 1.7)[:, None],
                            sig * tl.s)
            img = T.bloom(img, 0.8)
            ordem = np.argsort(tvis)
            self.camadas[K] = dict(img=img, t_ord=tvis[ordem], n=int(tvis.size))
        # eixos e marcações
        self.eixo = np.zeros((tl.H, tl.W), dtype=np.float32)
        # forma de onda de cada passada (mono) para o rodapé
        cols = tl.pi(self.X1 - self.X0)
        self.env_onda = {}
        for K, *_ in self.segmentos:
            a = ctx.audio_passada[K][: int(self.janela_s * FS)].mean(axis=1)
            pico = np.abs(a).max() + 1e-12
            self.env_onda[K] = T.envelope_colunas(a / pico, cols)
        self.col_x = tl.pi(self.X0) + np.arange(tl.W)  # para máscaras por coluna

    def audio(self):
        partes = []
        for K, dur, *_ in self.segmentos:
            n = int(round(dur * FS))
            a = self.ctx.audio_passada[K][: min(n, int(self.janela_s * FS))]
            seg = np.zeros((n, 2))
            seg[: a.shape[0]] = a
            # rampa curta no fim do trecho tocado
            fim = a.shape[0]
            r = min(int(0.06 * FS), fim)
            seg[fim - r:fim] *= np.linspace(1, 0, r)[:, None]
            partes.append(seg)
        return np.concatenate(partes)

    def _segmento(self, t):
        acum = 0.0
        for i, s in enumerate(self.segmentos):
            if t < acum + s[1] or i == len(self.segmentos) - 1:
                return i, t - acum
            acum += s[1]

    def desenhar(self, t):
        ctx, tl = self.ctx, self.tela
        i, ts = self._segmento(t)
        K, dur, titulo, legenda = self.segmentos[i]
        cam = self.camadas[K]
        tocado = min(ts, self.janela_s)
        img = tl.novo()
        # pontos: já tocados em brilho total, os próximos apagados
        xc = tl.p(self.X0 + (self.X1 - self.X0) * tocado / self.janela_s)
        cols = np.arange(tl.W, dtype=np.float32)
        frente = np.clip(xc - cols + 0.5, 0, 1)  # 1 = já tocado
        aparece = suave(ts / 0.5)
        fator = (0.10 + 0.90 * frente)[None, :, None] * aparece
        img += cam["img"] * fator
        # cursor: faixa vertical luminosa
        largura = tl.p(3.0)
        g = np.exp(-0.5 * ((cols - xc) / largura) ** 2)[None, :, None]
        y0, y1 = tl.pi(self.Y_MEIO - self.MEIA - 20), tl.pi(self.Y_MEIO + self.MEIA + 20)
        img[y0:y1] += g * T.hex_lin("#BFFFF0") * 0.35 * (ts < self.janela_s + 0.3)
        frame = T.tonemap(img)
        # eixos: linha central, marcações de frequência e canais
        self._eixos(frame, aparece)
        # forma de onda da mistura
        lo, hi = self.env_onda[K]
        m = T.mascara_onda(lo, hi, tl.pi(self.H_ONDA), 0.9, 1.2 * tl.s)
        ncol = m.shape[1]
        corte = int(np.clip(xc - tl.p(self.X0), 0, ncol))
        ma = m.copy()
        ma[:, corte:] *= 0.22
        T.compor(frame, np.array([0.88, 0.93, 0.95]), ma * aparece, tl.pi(self.X0), tl.pi(self.Y_ONDA))
        # contador (dos registros: quantas cópias já soaram)
        n = int(np.searchsorted(cam["t_ord"], tocado, side="right"))
        self.cabecalho(frame, ts, titulo, legenda="", sub="")
        T.colar_texto(frame, tl, fmt_int(n), 64, 1372, "mono_m", 76, T.TEXTO, aparece)
        w = T.largura_texto(tl, fmt_int(n), "mono_m", 76)
        T.colar_texto(frame, tl, "cópias" if n != 1 else "cópia", 64 + w + 16, 1372, "sans", 34,
                      T.TEXTO_2, aparece)
        por = "todas as alturas por fatia" if K == 0 else (f"{K} por fatia" if K > 1 else "1 por fatia")
        T.colar_texto(frame, tl, por.upper(), 64, 1420, "sans_m", 22, T.TEXTO_3, aparece, espaco=0.18)
        self.legenda(frame, legenda, suave((ts - 0.3) / 0.5), y=470, uma_linha=True)
        return frame

    def _eixos(self, frame, a):
        tl = self.tela
        T.retangulo(frame, tl, self.X0, self.Y_MEIO - 0.5, self.X1, self.Y_MEIO + 0.5, "#9FB0C0", 0.25 * a)
        for f, txt in ((100, "100"), (1000, "1k"), (10000, "10k")):
            u = float(T.freq_para_u(f))
            for sgn in (-1, 1):
                y = self.Y_MEIO + sgn * (self.FOLGA + u * self.MEIA)
                T.retangulo(frame, tl, self.X0, y - 0.5, self.X1, y + 0.5, "#9FB0C0", 0.07 * a)
                T.colar_texto(frame, tl, txt, self.X0 - 10, y + 7, "mono", 18, T.TEXTO_3, a, ancora="dir")
        T.colar_texto(frame, tl, "R", self.X0 - 10, self.Y_MEIO - self.MEIA + 8, "mono_m", 22,
                      T.TEXTO_2, a, ancora="dir")
        T.colar_texto(frame, tl, "L", self.X0 - 10, self.Y_MEIO + self.MEIA + 8, "mono_m", 22,
                      T.TEXTO_2, a, ancora="dir")
