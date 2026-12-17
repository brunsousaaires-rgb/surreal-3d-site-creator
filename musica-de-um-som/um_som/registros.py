"""Registros: uma linha por cópia do som. É daqui que saem o áudio e o vídeo.

Cada passada (K = 1, 6, 32 ou 0 = todas) é uma tabela de colunas numpy:
    t_inicio  s      instante em que a cópia começa a soar (relativo ao início do trecho)
    canal     0 = L, 1 = R
    freq      Hz     altura da cópia
    nivel_db  dBFS   pico da cópia no tempo
    sinal     +1/-1
    passada   K
    quadro    índice da fatia
    atomo     índice da cópia no dicionário (Motor A: coeficiente k)
    ganho     ganho linear com sinal (o que a síntese usa)
    posto     posição da cópia na sua fatia (0 = a mais forte)
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

CAMPOS = {
    "t_inicio": np.float64, "canal": np.int8, "freq": np.float32, "nivel_db": np.float32,
    "sinal": np.int8, "passada": np.int16, "quadro": np.int32, "atomo": np.int32,
    "ganho": np.float32, "posto": np.int16,
}


def tabela(**colunas) -> dict[str, np.ndarray]:
    n = len(next(iter(colunas.values())))
    t = {}
    for nome, tipo in CAMPOS.items():
        v = colunas.get(nome)
        t[nome] = np.zeros(n, dtype=tipo) if v is None else np.asarray(v).astype(tipo)
    return t


def concatenar(tabelas: list[dict]) -> dict:
    return {c: np.concatenate([t[c] for t in tabelas]) for c in CAMPOS}


def filtrar(t: dict, mascara: np.ndarray) -> dict:
    return {c: v[mascara] for c, v in t.items()}


def tamanho(t: dict) -> int:
    return int(t["t_inicio"].size)


def salvar_npz(caminho: str | Path, conjuntos: dict[str, dict[int, dict]], meta: dict) -> None:
    """conjuntos: {"trecho": {1: tabela, 6: ..., 0: ...}, "musica": {0: tabela}}"""
    arrays = {"meta": np.array(json.dumps(meta, ensure_ascii=False))}
    for nome, passadas in conjuntos.items():
        for k, t in passadas.items():
            for c, v in t.items():
                arrays[f"{nome}/p{k}/{c}"] = v
    Path(caminho).parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(caminho, **arrays)


def carregar_npz(caminho: str | Path) -> tuple[dict, dict]:
    z = np.load(caminho, allow_pickle=False)
    meta = json.loads(str(z["meta"]))
    conjuntos: dict[str, dict[int, dict]] = {}
    for chave in z.files:
        if chave == "meta":
            continue
        nome, p, campo = chave.split("/")
        conjuntos.setdefault(nome, {}).setdefault(int(p[1:]), {})[campo] = z[chave]
    return conjuntos, meta
