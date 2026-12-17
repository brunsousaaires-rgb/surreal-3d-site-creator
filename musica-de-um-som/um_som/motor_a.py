"""Motor A: a música como soma de cossenos janelados (MDCT), igual ao viral."""
from __future__ import annotations

import numpy as np

from . import mdct as M
from . import registros as R
from .config import FS, MDCT_N, PASSADAS


class MotorA:
    nome = "A"
    descricao = "uma única onda (cosseno janelado)"

    def __init__(self, trecho: np.ndarray, n: int = MDCT_N, fs: int = FS):
        self.n, self.fs = n, fs
        self.n_amostras = trecho.shape[0]
        self.X = [M.mdct(trecho[:, c], n) for c in range(trecho.shape[1])]
        self.rank = [M.postos(X) for X in self.X]
        self.hop_s = n / fs

    # ----------------------------------------------------------------- dados
    def registros(self, k: int) -> dict:
        tabs = []
        freqs = M.frequencias(self.n, self.fs)
        for c, (X, rk) in enumerate(zip(self.X, self.rank)):
            mask = rk < (k if k > 0 else self.n)
            t, kk = np.nonzero(mask & (X != 0))
            coef = X[t, kk]
            tabs.append(R.tabela(
                t_inicio=(t * self.n - self.n) / self.fs,   # a janela começa N antes do centro
                canal=np.full(t.size, c), freq=freqs[kk], nivel_db=M.nivel_db(coef, self.n),
                sinal=np.sign(coef), passada=np.full(t.size, k), quadro=t, atomo=kk,
                ganho=coef, posto=rk[t, kk]))
        return R.concatenar(tabs)

    def sintetizar(self, reg: dict, n_amostras: int | None = None) -> np.ndarray:
        """Áudio estéreo a partir dos registros (nada além deles)."""
        n_amostras = n_amostras or self.n_amostras
        canais = []
        for c in range(len(self.X)):
            sel = reg["canal"] == c
            X = np.zeros_like(self.X[c])
            X[reg["quadro"][sel], reg["atomo"][sel]] = reg["ganho"][sel].astype(np.float64)
            canais.append(M.imdct(X, n_amostras, self.n))
        return np.stack(canais, axis=1)

    def forma_da_copia(self, freq: float, ganho: float) -> np.ndarray:
        """A onda de uma cópia (para desenhar): cosseno janelado de 2N amostras."""
        k = int(round(freq * 2 * self.n / self.fs - 0.5))
        m = np.arange(2 * self.n)
        return ganho * np.sqrt(2.0 / self.n) * M.janela_seno(self.n) * \
            np.cos(np.pi / self.n * (m + 0.5 + self.n / 2) * (k + 0.5))

    def t_visual(self, reg: dict) -> np.ndarray:
        """Instante em que a cópia "acontece" na tela: o centro da fatia."""
        return reg["t_inicio"] + self.n / self.fs

    def onda(self, reg: dict, i: int) -> np.ndarray:
        """A onda da cópia i, começando em reg["t_inicio"][i]."""
        return self.forma_da_copia(float(reg["freq"][i]), float(reg["ganho"][i]))

    def passadas(self) -> dict[int, dict]:
        return {k: self.registros(k) for k in PASSADAS}
