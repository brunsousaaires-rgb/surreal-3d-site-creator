"""Motor B: a música reconstruída só com cópias do SOM X (audio mosaicing por NMF).

Inspirado em "Let It Bee — Towards NMF-Inspired Audio Mosaicing" (Driedger, Prätzlich e
Müller, ISMIR 2015), com duas diferenças:
  1. o dicionário não são quadros do som-fonte, e sim cópias inteiras do átomo
     reamostradas como num sampler (1/4 de semitom de 40 Hz a 12 kHz);
  2. como cada cópia dura várias fatias, o modelo é convolutivo (NMFD): a ativação numa
     fatia "dispara" a cópia inteira, com toda a sua evolução no tempo.
As ativações saem de atualizações multiplicativas com divergência KL, dicionário fixo,
penalidade de esparsidade e as restrições de repetição e polifonia do Let It Bee (aplicadas
de forma gradual ao longo das iterações). A passada K é a solução com no máximo K cópias
por fatia e por canal.

Na síntese, cada cópia ganha um ajuste fino de posição (até meia fatia) e o sinal (+/-)
que maximizam a correlação com o alvo naquele ponto (projeção por mínimos quadrados).
"""
from __future__ import annotations

import time

import numpy as np
from scipy import fft as sfft
from scipy.ndimage import maximum_filter1d
from scipy.signal import butter, fftconvolve, oaconvolve, sosfilt
from scipy.signal import resample as resample_fft
from numba import njit, prange

from . import audio as AU
from . import registros as R
from .atomo import Atomo
from .config import FS, PASSADAS


# =============================================================================
# dicionário: cópias do átomo reamostradas (sampler)
# =============================================================================
class Dicionario:
    def __init__(self, atomo: Atomo, f_min: float = 40.0, f_max: float = 12000.0,
                 por_oitava: int = 48, dur_max_s: float = 1.0, soltura_s: float = 0.06,
                 filtro_harmonicos: float | None = 8.0, filtro_teto: float | None = 12000.0):
        """filtro_harmonicos / filtro_teto: o filtro passa-baixa de um sampler, igual para
        todas as cópias, com corte que acompanha a tecla: min(teto, harmônicos x altura).
        Evita que o ataque das cópias reamostradas para cima vire um clique até 24 kHz."""
        self.atomo = atomo
        self.filtro = (filtro_harmonicos, filtro_teto)
        n = int(np.floor(por_oitava * np.log2(f_max / f_min) + 1e-9)) + 1
        alvo = f_min * 2.0 ** (np.arange(n) / por_oitava)
        L = atomo.onda.size
        self.copias: list[np.ndarray] = []
        freqs, taxas = [], []
        n_max = int(dur_max_s * FS)
        for f in alvo:
            r = f / atomo.f_ref
            # o comprimento final é inteiro; com zeros a mais na base, o arredondamento
            # erra a altura em menos de 0,5 cent (m >= 3500 amostras)
            base = np.zeros(max(L + L // 8 + 16, int(np.ceil(3500 * r))))
            base[:L] = atomo.onda
            m = max(8, int(round(base.size / r)))
            c = resample_fft(base, m)
            r_real = base.size / m
            c = c[: max(8, int(round(L / r_real)))]
            if c.size > n_max:  # nota longa demais: o "sampler" solta a tecla
                c = AU.rampas(c[:n_max], 0.0, soltura_s)
            fc = _corte(atomo.f_ref * r_real, filtro_harmonicos, filtro_teto)
            if fc is not None:  # filtro causal: nada soa antes do ataque
                c = sosfilt(butter(4, fc, "lowpass", fs=FS, output="sos"), c)
            c = c / (np.max(np.abs(c)) + 1e-20)
            self.copias.append(c.astype(np.float32))
            freqs.append(atomo.f_ref * r_real)
            taxas.append(r_real)
        self.freqs = np.array(freqs)
        self.taxas = np.array(taxas)
        self.normas = np.array([np.linalg.norm(c) for c in self.copias])
        self.tamanhos = np.array([c.size for c in self.copias])

    def __len__(self):
        return len(self.copias)


def _corte(f: float, harmonicos: float | None, teto: float | None) -> float | None:
    fc = None
    if harmonicos:
        fc = harmonicos * f
    if teto:
        fc = teto if fc is None else min(fc, teto)
    if fc is None or fc >= 0.45 * FS:
        return None
    return max(fc, 60.0)


def peso_perceptual(trecho: np.ndarray, gama: float = 0.5, reforco_max_db: float = 40.0,
                    taps: int = 2048) -> np.ndarray:
    """Filtro FIR de ponderação do erro (como nos codecs): reforça as frequências em que a
    música é fraca, para que o MP não espalhe chiado ali. Ganho = (espectro médio)^-gama,
    suavizado em 1/3 de oitava, normalizado em 1 entre 200 Hz e 4 kHz e limitado a
    `reforco_max_db`. Só muda a ESCOLHA das cópias; a síntese continua sendo a soma delas."""
    from scipy.signal import welch

    f, P = welch(np.asarray(trecho).mean(axis=1) if np.ndim(trecho) == 2 else trecho,
                 fs=FS, nperseg=4096)
    S = np.sqrt(P)
    sm = np.empty_like(S)
    for i, fi in enumerate(f):  # 1/3 de oitava, com pelo menos o próprio bin
        m = (f >= fi * 2 ** (-1 / 6)) & (f <= fi * 2 ** (1 / 6))
        m[i] = True
        sm[i] = S[m].mean()
    sm = np.maximum(sm, sm.max() * 1e-5)
    w = (sm / sm.max()) ** (-gama)
    ref = np.median(w[(f >= 200) & (f <= 4000)])
    w = np.minimum(w / ref, 10 ** (reforco_max_db / 20))
    fg = np.fft.rfftfreq(taps, 1 / FS)
    wg = np.interp(fg, f, w)
    h = np.roll(np.fft.irfft(wg, taps), taps // 2) * np.hanning(taps)
    return h


# =============================================================================
# espectrograma em escala mista (linear nos graves, 1/4 de semitom acima de 800 Hz)
# =============================================================================
class Espectro:
    def __init__(self, n_fft: int = 4096, hop: int = 2048, f_lin: float = 800.0,
                 f_max: float = 16000.0, por_oitava: int = 48):
        self.n_fft, self.hop = n_fft, hop
        self.janela = np.hanning(n_fft + 1)[:-1].astype(np.float32)
        f = np.fft.rfftfreq(n_fft, 1 / FS)
        lin = np.nonzero(f < f_lin)[0]
        linhas = []
        for k in lin[1:]:  # pula o DC
            v = np.zeros(f.size, dtype=np.float32)
            v[k] = 1
            linhas.append(v)
        n_b = int(np.floor(por_oitava * np.log2(f_max / f_lin)))
        centros = f_lin * 2.0 ** (np.arange(-1, n_b + 2) / por_oitava)
        for i in range(1, centros.size - 1):
            a, c, b = centros[i - 1], centros[i], centros[i + 1]
            v = np.clip(np.minimum((f - a) / (c - a), (b - f) / (b - c)), 0, None).astype(np.float32)
            v[f < f_lin] = 0
            if v.sum() > 0:
                linhas.append(v)
        P = np.stack(linhas)
        # cada bin acima de f_lin soma 1 entre as bandas (preserva a "massa" do espectro)
        col = P.sum(axis=0)
        P[:, col > 0] /= col[col > 0]
        self.P = P

    def n_quadros(self, n_amostras: int) -> int:
        return 1 + n_amostras // self.hop

    def mag(self, x: np.ndarray, n_quadros: int | None = None) -> np.ndarray:
        """|STFT| agrupado em bandas: (bandas, quadros). Quadro t centrado em t*hop."""
        x = np.asarray(x, dtype=np.float32)
        N = n_quadros or self.n_quadros(x.size)
        tot = (N - 1) * self.hop + self.n_fft
        pad = np.zeros(tot, dtype=np.float32)
        h = self.n_fft // 2
        m = min(x.size, tot - h)
        pad[h:h + m] = x[:m]
        idx = np.arange(N)[:, None] * self.hop + np.arange(self.n_fft)[None, :]
        S = np.abs(sfft.rfft(pad[idx] * self.janela, axis=1, workers=-1)).astype(np.float32)
        return self.P @ S.T


# =============================================================================
# NMFD com dicionário fixo (divergência KL)
# =============================================================================
class NMFD:
    def __init__(self, dic: Dicionario, esp: Espectro):
        self.dic, self.esp = dic, esp
        Tk = np.array([esp.n_quadros(c.size) for c in dic.copias])
        # garante Tk não crescente com o índice (cópias graves duram mais)
        Tk = np.maximum.accumulate(Tk[::-1])[::-1]
        self.T = int(Tk.max())
        B, K = esp.P.shape[0], len(dic)
        W = np.zeros((self.T, B, K), dtype=np.float32)
        for k, c in enumerate(dic.copias):
            S = esp.mag(c, Tk[k])
            W[: Tk[k], :, k] = S.T
        self.W = W
        self.nat = np.array([int(np.sum(Tk > t)) for t in range(self.T)])
        self.colsum = W.sum(axis=1)                    # (T, K)
        self.cum = np.cumsum(self.colsum, axis=0)       # (T, K)

    def reconstruir(self, H: np.ndarray) -> np.ndarray:
        B, N = self.W.shape[1], H.shape[1]
        L = np.zeros((B, N), dtype=np.float32)
        for t in range(min(self.T, N)):
            a = self.nat[t]
            L[:, t:] += self.W[t][:, :a] @ H[:a, : N - t]
        return L

    def _numerador(self, Q: np.ndarray) -> np.ndarray:
        K, N = self.W.shape[2], Q.shape[1]
        num = np.zeros((K, N), dtype=np.float32)
        for t in range(min(self.T, N)):
            a = self.nat[t]
            num[:a, : N - t] += self.W[t][:, :a].T @ Q[:, t:]
        return num

    def _denominador(self, N: int) -> np.ndarray:
        # den[k, n] = soma dos pesos da cópia k que ainda cabem até o fim do trecho
        resto = np.minimum(self.T - 1, N - 1 - np.arange(N))
        return self.cum[resto].T.copy()                 # (K, N)

    def ajustar(self, V: np.ndarray, K_poli: int = 0, rep: int = 1, n_iter: int = 150,
                esparsidade: float = 0.02, H0: np.ndarray | None = None) -> np.ndarray:
        eps = 1e-9
        N = V.shape[1]
        escala = float(V.mean()) + eps
        Vn = (V / escala).astype(np.float32)
        den = self._denominador(N)
        lam = esparsidade * float(np.median(den[den > 0]))
        den = den + lam
        if H0 is None:
            H = np.ones((len(self.dic), N), dtype=np.float32)
            H *= float(Vn.mean() / (self.reconstruir(H).mean() + eps))
        else:
            H = (H0 / escala).astype(np.float32) + 1e-6
        for it in range(n_iter):
            L = self.reconstruir(H) + eps
            H *= self._numerador(Vn / L) / den
            fator = 1.0 - (it + 1) / n_iter              # restrições graduais (Let It Bee)
            if rep > 0:
                mx = maximum_filter1d(H, size=2 * rep + 1, axis=1, mode="constant")
                H = np.where(H >= mx, H, H * fator)
            if K_poli > 0:
                kth = -np.partition(-H, K_poli - 1, axis=0)[K_poli - 1]
                H = np.where(H >= kth[None, :], H, H * fator)
            H[H < 1e-12] = 0.0  # evita denormais (deixam o float32 muito lento)
        if K_poli > 0:  # garante exatamente <= K por fatia
            kth = -np.partition(-H, K_poli - 1, axis=0)[K_poli - 1]
            H = np.where(H >= kth[None, :], H, 0.0)
        return H * escala

    def divergencia(self, V, H) -> float:
        L = self.reconstruir(H) + 1e-9
        return float(np.sum(V * np.log((V + 1e-9) / L) - V + L))


# =============================================================================
# Motor B
# =============================================================================
# escolhas por fatia em cada rodada do MP: uma por rodada até a passada 6 (as que se
# ouvem sozinhas no vídeo), duas até a 32 e quatro daí em diante (2,8x mais rápido que uma
# por rodada, com LSD/SC praticamente iguais; ver scripts/bench_mp.py)
ESCADA_MP = ((6, 1), (32, 2), (64, 4))


class MotorB:
    nome = "B"

    def __init__(self, trecho: np.ndarray, atomo: Atomo, hop: int = 2048, n_iter: int = 150,
                 esparsidade: float = 0.02, rep_s: float = 0.0, piso_db: float = -90.0,
                 dur_max_s: float = 1.0, ganhos: str = "nmf", dic: Dicionario | None = None,
                 metodo: str = "nmf", k_mp_todas: int = 64, peso_gama: float | None = 0.5,
                 mp_M=None, mp_bloco_s: float | None = None, progresso=None,
                 verbose: bool = True):
        self.trecho = np.asarray(trecho, dtype=np.float64)
        self.n_amostras = self.trecho.shape[0]
        self.atomo = atomo
        self.hop = hop
        self.hop_s = hop / FS
        self.n_iter, self.esparsidade, self.piso_db = n_iter, esparsidade, piso_db
        self.rep = max(1, int(np.floor(rep_s / self.hop_s))) if rep_s > 0 else 0
        self.ganhos = ganhos
        self.metodo = metodo
        self.k_mp_todas = k_mp_todas
        self.peso_gama = peso_gama
        self.mp_M = ESCADA_MP if mp_M is None else mp_M
        # trechos curtos num bloco só; músicas inteiras em blocos de 8 s (memória limitada)
        self.mp_bloco_s = mp_bloco_s if mp_bloco_s is not None else (
            None if self.trecho.shape[0] <= 15 * FS else 8.0)
        self.progresso = progresso
        self._mp = None
        self.verbose = verbose
        t0 = time.time()
        self.dic = dic or Dicionario(atomo, dur_max_s=dur_max_s)
        self.H: dict[tuple[int, int], np.ndarray] = {}
        if metodo != "nmf":  # o MP trabalha direto no tempo: sem espectrograma
            self._log(f"dicionário: {len(self.dic)} cópias ({time.time() - t0:.1f} s)")
            return
        self.esp = Espectro(hop=hop)
        self.nmfd = NMFD(self.dic, self.esp)
        self.N = self.esp.n_quadros(self.n_amostras)
        self.V = [self.esp.mag(self.trecho[:, c], self.N) for c in range(self.trecho.shape[1])]
        self._log(f"dicionário: {len(self.dic)} cópias, {self.esp.P.shape[0]} bandas, "
                  f"{self.N} fatias de {self.hop_s * 1000:.2f} ms, modelo de {self.nmfd.T} fatias "
                  f"({time.time() - t0:.1f} s)")

    def _log(self, s):
        if self.verbose:
            print("  " + s, flush=True)

    # --------------------------------------------------------------- ativações
    def ativacoes(self, canal: int, K: int) -> np.ndarray:
        if (canal, K) not in self.H:
            t0 = time.time()
            self.H[(canal, K)] = self.nmfd.ajustar(self.V[canal], K_poli=K, rep=self.rep,
                                                   n_iter=self.n_iter, esparsidade=self.esparsidade)
            self._log(f"NMF canal {'LR'[canal]} passada {K or 'todas'}: {time.time() - t0:.1f} s")
        return self.H[(canal, K)]

    # --------------------------------------------------------------- registros
    def passadas(self, ks=PASSADAS) -> dict[int, dict]:
        if self.metodo == "mp":
            return self._passadas_mp(ks)
        if self.metodo != "nmf":
            raise ValueError(self.metodo)
        brutos = {}
        for K in ks:
            tabs = []
            for c in range(self.trecho.shape[1]):
                H = self.ativacoes(c, K)
                piso = 10 ** (self.piso_db / 20)
                a, q = np.nonzero(H > piso)
                h = H[a, q]
                tabs.append(dict(canal=np.full(a.size, c), atomo=a, quadro=q, h=h))
            brutos[K] = {k: np.concatenate([t[k] for t in tabs]) for k in tabs[0]}
        # posição fina e sinal: uma correlação por cópia do dicionário, válida para todas as passadas
        self._alinhar(brutos)
        out = {}
        for K, b in brutos.items():
            if self.ganhos == "nmf":
                g = b["sinal"] * b["h"]
            elif self.ganhos == "nmf_sem_alinhar":  # ablação: tudo +, sem ajuste fino
                g = b["h"].copy()
                b["desloc"][:] = 0
            elif self.ganhos == "projecao":
                g = self._projecao_sequencial(b)
            else:
                raise ValueError(self.ganhos)
            out[K] = self._normalizar(self._tabela(b, g, K))
        return out

    def _passadas_mp(self, ks) -> dict[int, dict]:
        if self._mp is None:
            t0 = time.time()
            kmax = max(k if k > 0 else self.k_mp_todas for k in ks)
            peso = peso_perceptual(self.trecho, self.peso_gama) if self.peso_gama else None
            self._mp = matching_pursuit(self.trecho, self.dic, self.hop, K_max=kmax,
                                        verbose=self.verbose, peso=peso, M=self.mp_M,
                                        bloco_s=self.mp_bloco_s, progresso=self.progresso)
            self._log(f"matching pursuit (até {kmax} por fatia): {time.time() - t0:.1f} s")
        out = {}
        for K in ks:
            reg = registros_mp(self._mp, self.dic, self.hop, K if K > 0 else self.k_mp_todas)
            reg["passada"][:] = K
            out[K] = self._normalizar(reg)
        return out

    def _normalizar(self, reg: dict) -> dict:
        """Cada passada sai normalizada (-14 LUFS, sem passar de -1 dBTP). O ganho entra nos
        registros, então o áudio continua sendo exatamente a soma das cópias."""
        y = self.sintetizar(reg)
        _, gdb = AU.normalizar_ganho(y)
        reg["ganho"] = (reg["ganho"] * 10 ** (gdb / 20)).astype(np.float32)
        reg["nivel_db"] = (20 * np.log10(np.abs(reg["ganho"]) + 1e-30)).astype(np.float32)
        # cópias abaixo do piso são inaudíveis: não entram (nem no áudio, nem no contador)
        return R.filtrar(reg, reg["nivel_db"] >= self.piso_db)

    def _tabela(self, b: dict, g: np.ndarray, K: int) -> dict:
        t_ini = (b["quadro"] * self.hop + b["desloc"]) / FS
        # posto dentro da fatia e do canal, pela ativação
        chave = b["canal"].astype(np.int64) * 10_000_000 + b["quadro"].astype(np.int64)
        ordem = np.lexsort((-b["h"], chave))
        posto = np.empty(ordem.size, dtype=np.int64)
        ch_ord = chave[ordem]
        inicio_grupo = np.r_[0, np.nonzero(np.diff(ch_ord))[0] + 1]
        tam = np.diff(np.r_[inicio_grupo, ordem.size])
        posto[ordem] = np.arange(ordem.size) - np.repeat(inicio_grupo, tam)
        return R.tabela(t_inicio=t_ini, canal=b["canal"], freq=self.dic.freqs[b["atomo"]],
                        nivel_db=20 * np.log10(np.abs(g) + 1e-30), sinal=np.where(g >= 0, 1, -1),
                        passada=np.full(g.size, K), quadro=b["quadro"], atomo=b["atomo"],
                        ganho=g, posto=np.minimum(posto, 32767))

    def _alinhar(self, brutos: dict) -> None:
        """Para cada cópia: deslocamento em [-hop/2, hop/2) e sinal pela maior |correlação|."""
        t0 = time.time()
        S = self.hop // 2
        n = self.n_amostras
        nfft = sfft.next_fast_len(n + int(self.dic.tamanhos.max()))
        for b in brutos.values():
            b["desloc"] = np.zeros(b["h"].size, dtype=np.int64)
            b["sinal"] = np.ones(b["h"].size)
            b["proj"] = np.zeros(b["h"].size)
        for c in range(self.trecho.shape[1]):
            X = sfft.rfft(self.trecho[:, c], nfft, workers=-1)
            usados = np.unique(np.concatenate([b["atomo"][b["canal"] == c] for b in brutos.values()]))
            for k in usados:
                cop = self.dic.copias[k].astype(np.float64)
                cc = sfft.irfft(X * np.conj(sfft.rfft(cop, nfft, workers=-1)), nfft, workers=-1)[:n]
                for b in brutos.values():
                    sel = np.nonzero((b["canal"] == c) & (b["atomo"] == k))[0]
                    if sel.size == 0:
                        continue
                    p0 = b["quadro"][sel] * self.hop
                    lags = p0[:, None] + np.arange(-S, S)[None, :]
                    valido = (lags >= 0) & (lags < n)
                    v = np.where(valido, cc[np.clip(lags, 0, n - 1)], 0.0)
                    j = np.argmax(np.abs(v), axis=1)
                    melhor = v[np.arange(sel.size), j]
                    b["desloc"][sel] = j - S
                    b["sinal"][sel] = np.where(melhor >= 0, 1.0, -1.0)
                    b["proj"][sel] = melhor / (self.dic.normas[k] ** 2)
        self._log(f"posição fina e sinal por correlação: {time.time() - t0:.1f} s")

    def _projecao_sequencial(self, b: dict) -> np.ndarray:
        """Ganho de cada cópia = projeção (mínimos quadrados) no resíduo, da mais forte para
        a mais fraca; o resíduo é atualizado a cada cópia."""
        g = np.zeros(b["h"].size)
        n = self.n_amostras
        for c in range(self.trecho.shape[1]):
            r = self.trecho[:, c].copy()
            sel = np.nonzero(b["canal"] == c)[0]
            for i in sel[np.argsort(-b["h"][sel])]:
                cop = self.dic.copias[b["atomo"][i]]
                p = int(b["quadro"][i] * self.hop + b["desloc"][i])
                if p < 0 or p >= n:
                    continue
                m = min(cop.size, n - p)
                seg = cop[:m]
                gi = float(np.dot(r[p:p + m], seg)) / (self.dic.normas[b["atomo"][i]] ** 2)
                r[p:p + m] -= gi * seg
                g[i] = gi
        return g

    # --------------------------------------------------------------- síntese
    def sintetizar(self, reg: dict, n_amostras: int | None = None, canais: int = 2) -> np.ndarray:
        """Soma das cópias descritas nos registros (nada mais entra no áudio)."""
        n = n_amostras or self.n_amostras
        return sintetizar_registros(reg, self.dic, n, canais)

    def t_visual(self, reg: dict) -> np.ndarray:
        return reg["t_inicio"]

    def onda(self, reg: dict, i: int) -> np.ndarray:
        return self.dic.copias[int(reg["atomo"][i])].astype(np.float64) * float(reg["ganho"][i])


def sintetizar_registros(reg: dict, dic: Dicionario, n: int, canais: int = 2) -> np.ndarray:
    y = np.zeros((n, canais))
    pos_all = np.round(reg["t_inicio"] * FS).astype(np.int64)
    for c in range(canais):
        selc = reg["canal"] == c
        if not np.any(selc):
            continue
        atomos = reg["atomo"][selc]
        pos = pos_all[selc]
        gan = reg["ganho"][selc].astype(np.float64)
        ordem = np.argsort(atomos, kind="stable")
        atomos, pos, gan = atomos[ordem], pos[ordem], gan[ordem]
        cortes = np.r_[0, np.nonzero(np.diff(atomos))[0] + 1, atomos.size]
        for a, b in zip(cortes[:-1], cortes[1:]):
            k = int(atomos[a])
            cop = dic.copias[k].astype(np.float64)
            p, g = pos[a:b], gan[a:b]
            ok = (p >= 0) & (p < n)
            p, g = p[ok], g[ok]
            if p.size == 0:
                continue
            if p.size * cop.size < 4_000_000:  # poucas cópias: soma direta
                for pi, gi in zip(p, g):
                    m = min(cop.size, n - pi)
                    y[pi:pi + m, c] += gi * cop[:m]
            else:  # muitas: trem de impulsos convolvido com a cópia
                trem = np.zeros(n)
                np.add.at(trem, p, g)
                y[:, c] += oaconvolve(trem, cop)[:n]
    return y


# =============================================================================
# matching pursuit no domínio do tempo
# =============================================================================
@njit(parallel=True, cache=True)
def _melhor_por_quadro(cc, nf, hop, q_ok0, q_ok1, inv_norma):
    """Para cada cópia (linha de cc) e cada fatia, o maior |correlação| e onde ele está.
    As posições locais válidas são [q_ok0, q_ok1); a fatia i cobre [i*hop, (i+1)*hop)."""
    A = cc.shape[0]
    v = np.zeros((A, nf), np.float32)
    j = np.zeros((A, nf), np.int64)
    for a in prange(A):
        for f in range(nf):
            q0 = max(f * hop, q_ok0)
            q1 = min((f + 1) * hop, q_ok1)
            melhor = np.float32(0.0)
            bj = q0
            for q in range(q0, q1):
                x = abs(cc[a, q])
                if x > melhor:
                    melhor = x
                    bj = q
            v[a, f] = melhor * inv_norma[a]
            j[a, f] = bj
    return v, j


@njit(parallel=True, cache=True)
def _produto(Rf, C, saida):
    """saida[i] = Rf * C[i] (o produto do numpy usa um núcleo só)."""
    for i in prange(C.shape[0]):
        for f in range(C.shape[1]):
            saida[i, f] = Rf[f] * C[i, f]


def _agenda(M, K_max: int) -> list[int]:
    """Quantas escolhas por fatia em cada rodada. M é um inteiro ou uma escada
    ((posto_limite, M), ...), por exemplo ((6, 1), (32, 2), (64, 4)): uma por rodada até o
    posto 6, duas até o 32, quatro daí em diante."""
    escada = ((K_max, int(M)),) if np.isscalar(M) else tuple(M)
    agenda, posto = [], 0
    while posto < K_max:
        m = next((mm for lim, mm in escada if posto < lim), escada[-1][1])
        lim = next((lim for lim, mm in escada if posto < lim), K_max)
        m = max(1, min(m, K_max - posto, max(1, lim - posto)))
        agenda.append(m)
        posto += m
    return agenda


@njit(cache=True)
def _subtrair(r, plano, inicio, tam, normas2, ks, ps, vals, redundancia):
    """Subtrai as cópias escolhidas em ordem, cada uma com a projeção exata no resíduo
    atual. Se a correlação de uma cópia caiu abaixo de `redundancia` x a da escolha
    (as anteriores já explicaram aquele som), ela é descartada."""
    g = np.zeros(ks.size)
    ok = np.zeros(ks.size, np.bool_)
    n = r.size
    for i in range(ks.size):
        k = ks[i]
        p = ps[i]
        L = min(tam[k], n - p)
        o = inicio[k]
        s = 0.0
        for t in range(L):
            s += r[p + t] * plano[o + t]
        gi = s / normas2[k]
        if abs(gi) * np.sqrt(normas2[k]) < redundancia * vals[i] or gi == 0.0:
            continue
        for t in range(L):
            r[p + t] -= gi * plano[o + t]
        g[i] = gi
        ok[i] = True
    return g, ok


def matching_pursuit(trecho: np.ndarray, dic: Dicionario, hop: int, K_max: int = 32,
                     verbose: bool = True, peso: np.ndarray | None = None, M=1,
                     bloco_s: float | None = None, separacao: int = 4,
                     redundancia: float = 0.0, progresso=None) -> dict:
    """MP "paralelo": a cada rodada escolhe, em cada fatia, as M cópias (altura + posição)
    de maior correlação normalizada com o resíduo (alturas separadas por pelo menos
    `separacao` quartos de tom) e subtrai na ordem (escolha 1 de todas as fatias, da mais
    forte para a mais fraca; depois a escolha 2; ...), com a projeção exata no resíduo
    atual. O posto de uma cópia é (escolhas das rodadas anteriores) + ordem, e a passada
    K = postos 0..K-1. M pode ser uma escada (ver _agenda) para as primeiras passadas
    usarem uma escolha por rodada (melhores) e as densas, várias (mais rápidas).

    Músicas longas são processadas em blocos de `bloco_s` segundos sobre um resíduo
    global: cada rodada passa por todos os blocos em ordem (as cópias do fim de um bloco
    já descontam o começo do seguinte), então o resultado é o do MP sem blocos, mas a
    memória e o tamanho do FFT não crescem com a duração. Devolve {"canal","atomo","pos","ganho",
    "rodada"} (rodada = posto)."""
    n, n_canais = trecho.shape
    # com ponderação: alvo e cópias passam pelo mesmo filtro (LTI), então a posição p de
    # uma cópia continua valendo; os ganhos são os da soma sem filtro
    if peso is not None:
        alvo_w = np.stack([fftconvolve(trecho[:, c], peso) for c in range(n_canais)], 1)
        copias_w = [fftconvolve(c.astype(np.float64), peso) for c in dic.copias]
    else:
        alvo_w = np.asarray(trecho, dtype=np.float64)
        copias_w = [c.astype(np.float64) for c in dic.copias]
    Kd = len(dic)
    tam = np.array([c.size for c in copias_w], dtype=np.int64)
    inicio = np.r_[0, np.cumsum(tam)[:-1]].astype(np.int64)
    plano = np.concatenate(copias_w)
    normas2 = np.array([float(np.dot(c, c)) for c in copias_w])
    inv_norma = (1.0 / np.sqrt(normas2)).astype(np.float32)
    L_max = int(tam.max())

    N = 1 + n // hop
    meio = hop // 2
    nf = N if not bloco_s else int(min(N, max(1, round(bloco_s * FS / hop))))
    n_blocos = -(-N // nf)
    nfft = sfft.next_fast_len(nf * hop + L_max, real=True)
    C = np.empty((Kd, nfft // 2 + 1), dtype=np.complex64)
    for k, c in enumerate(copias_w):
        C[k] = np.conj(sfft.rfft(c, nfft, workers=-1))
    del copias_w
    lote = max(1, min(32, int(2.5e8 // (nfft * 12))))
    agenda = _agenda(M, K_max)
    base = np.r_[0, np.cumsum(agenda)[:-1]]
    rodadas = len(agenda)
    prod = np.empty((lote, nfft // 2 + 1), dtype=np.complex64)
    idx_atomo = np.arange(Kd)[:, None]
    seg = np.zeros(nfft)
    saida = {c: [] for c in ("canal", "atomo", "pos", "ganho", "rodada")}
    total, feito = n_canais * n_blocos * rodadas, 0
    for canal in range(n_canais):
        r = alvo_w[:, canal].copy()
        for rodada in range(rodadas):
            t0 = time.time()
            Mr = agenda[rodada]
            for b in range(n_blocos):
                f0 = b * nf
                P0 = f0 * hop - meio                # posição global da amostra local 0
                q_ok0 = max(0, -P0)
                q_ok1 = min(nf * hop, n - P0, (N - f0) * hop)
                lo, hi = max(P0, 0), min(P0 + nfft, r.size)
                seg[:] = 0.0
                seg[lo - P0:hi - P0] = r[lo:hi]
                Rf = sfft.rfft(seg, workers=-1).astype(np.complex64)
                V = np.empty((Kd, nf), np.float32)
                J = np.empty((Kd, nf), np.int64)
                for a in range(0, Kd, lote):
                    z = min(Kd, a + lote)
                    _produto(Rf, C[a:z], prod[:z - a])
                    cc = sfft.irfft(prod[:z - a], nfft, axis=1, workers=-1)
                    V[a:z], J[a:z] = _melhor_por_quadro(cc, nf, hop, q_ok0, q_ok1, inv_norma[a:z])
                # Mr escolhas por fatia, com alturas separadas
                ar = np.arange(nf)
                ordem_m, ks, qs, vals = [], [], [], []
                for m in range(Mr):
                    k = V.argmax(axis=0)
                    v = V[k, ar]
                    ok = v > 0
                    ordem_m.append(np.full(ok.sum(), m))
                    ks.append(k[ok])
                    qs.append(J[k, ar][ok])
                    vals.append(v[ok].astype(np.float64))
                    if m + 1 < Mr:
                        V[np.abs(idx_atomo - k[None, :]) < separacao] = 0.0
                ordem_m, ks = np.concatenate(ordem_m), np.concatenate(ks)
                qs, vals = np.concatenate(qs), np.concatenate(vals)
                o = np.lexsort((-vals, ordem_m))
                ordem_m, ks, ps, vals = ordem_m[o], ks[o], qs[o] + P0, vals[o]
                g, ok = _subtrair(r, plano, inicio, tam, normas2, ks, ps, vals, redundancia)
                saida["canal"].append(np.full(ok.sum(), canal))
                saida["atomo"].append(ks[ok])
                saida["pos"].append(ps[ok])
                saida["ganho"].append(g[ok])
                saida["rodada"].append(base[rodada] + ordem_m[ok])
                feito += 1
                if progresso is not None:
                    progresso(feito / total)
            if verbose and (rodada + 1) % 4 == 0:
                print(f"  MP canal {'LR'[canal]} rodada {rodada + 1}/{rodadas} "
                      f"({time.time() - t0:.1f} s/rodada, {n_blocos} bloco(s))", flush=True)
    return {k: (np.concatenate(v) if v else np.zeros(0)) for k, v in saida.items()}


def registros_mp(mp: dict, dic: Dicionario, hop: int, K: int) -> dict:
    sel = mp["rodada"] < (K if K > 0 else 10 ** 9)
    g = mp["ganho"][sel]
    return R.tabela(t_inicio=mp["pos"][sel] / FS, canal=mp["canal"][sel],
                    freq=dic.freqs[mp["atomo"][sel]], nivel_db=20 * np.log10(np.abs(g) + 1e-30),
                    sinal=np.where(g >= 0, 1, -1), passada=np.full(g.size, K),
                    quadro=np.round(mp["pos"][sel] / hop), atomo=mp["atomo"][sel], ganho=g,
                    posto=mp["rodada"][sel])
