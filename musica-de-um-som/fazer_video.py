#!/usr/bin/env python3
"""Uma música inteira feita com um único som — gera o vídeo vertical para TikTok.

Exemplo:
    python fazer_video.py --som entrada/porta.wav --musica entrada/musica.wav \
        --inicio 00:48 --duracao 8 --perfil @meuperfil
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from um_som.audio import tempo_em_segundos
from um_som.pipeline import Entrada, etapa_motor_a, etapa_variacoes

ETAPAS = ("motor-a", "variacoes")


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--som", required=True, help="o SOM X (wav, m4a, mp3...)")
    p.add_argument("--musica", required=True, help="a MÚSICA ALVO (wav, m4a, mp3...)")
    p.add_argument("--inicio", default="0", help="início do trecho principal (mm:ss)")
    p.add_argument("--duracao", type=float, default=8.0, help="duração do trecho, 7 a 10 s")
    p.add_argument("--perfil", default="@seuperfil", help="assinatura no final")
    p.add_argument("--saida", default="saida", help="pasta de saída")
    p.add_argument("--etapa", default="motor-a", choices=ETAPAS)
    p.add_argument("--sem-preview", action="store_true")
    a = p.parse_args(argv)
    if not 3 <= a.duracao <= 12:
        p.error("--duracao deve ficar entre 3 e 12 s (o ideal é 7 a 10 s)")
    e = Entrada(Path(a.som), Path(a.musica), tempo_em_segundos(a.inicio), a.duracao,
                a.perfil, Path(a.saida))
    if a.etapa == "motor-a":
        etapa_motor_a(e, preview=not a.sem_preview)
    elif a.etapa == "variacoes":
        etapa_variacoes(e)
    return 0


if __name__ == "__main__":
    sys.exit(main())
