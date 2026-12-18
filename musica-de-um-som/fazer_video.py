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
from um_som.pipeline import Entrada, etapa_contato, etapa_motor_a, etapa_variacoes, etapa_video

ETAPAS = ("video", "contato", "tudo", "motor-a", "variacoes")


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--som", required=True, help="o SOM X (wav, m4a, mp3...)")
    p.add_argument("--musica", required=True, help="a MÚSICA ALVO (wav, m4a, mp3...)")
    p.add_argument("--inicio", default="0", help="início do trecho principal (mm:ss)")
    p.add_argument("--duracao", type=float, default=8.0, help="duração do trecho, 7 a 10 s")
    p.add_argument("--perfil", default="@seuperfil", help="assinatura no final")
    p.add_argument("--nome-som", default="",
                   help='como o som é chamado no gancho ("um barulho de porta"); vazio = automático')
    p.add_argument("--instrumento", default="",
                   help="cantarolar: o SOM X é uma voz imitando um instrumento (auto, piano, violao, "
                        "baixo, violino, flauta, trompete, bateria, voz). Vazio = modo clássico")
    p.add_argument("--titulo-musica", default="", help="opcional: nome da música, pequeno no gancho")
    p.add_argument("--saida", default="saida", help="pasta de saída")
    p.add_argument("--etapa", default="video", choices=ETAPAS,
                   help="video (padrão): o vídeo final; contato: só o contact sheet; tudo: os dois; "
                        "motor-a / variacoes: etapas de estudo")
    p.add_argument("--largura", type=int, default=1080, help="largura do vídeo (1080 = 1080x1920)")
    p.add_argument("--fps", type=int, default=60)
    p.add_argument("--preset", default="slow", help="preset do x264 (slow, medium, fast...)")
    p.add_argument("--sem-preview", action="store_true", help="motor-a: não gera o preview")
    a = p.parse_args(argv)
    if not 3 <= a.duracao <= 12:
        p.error("--duracao deve ficar entre 3 e 12 s (o ideal é 7 a 10 s)")
    if a.instrumento:
        from um_som.voz import INSTRUMENTOS

        if a.instrumento not in ("auto", *INSTRUMENTOS):
            p.error(f"--instrumento: use auto ou um de {', '.join(INSTRUMENTOS)}")
    perfil = a.perfil if a.perfil.startswith("@") or not a.perfil else "@" + a.perfil
    e = Entrada(Path(a.som), Path(a.musica), tempo_em_segundos(a.inicio), a.duracao,
                perfil, Path(a.saida), a.nome_som, a.titulo_musica, a.instrumento)
    if a.etapa == "motor-a":
        etapa_motor_a(e, preview=not a.sem_preview)
    elif a.etapa == "variacoes":
        etapa_variacoes(e)
    else:
        if a.etapa in ("contato", "tudo"):
            etapa_contato(e, a.largura)
        if a.etapa in ("video", "tudo"):
            etapa_video(e, a.largura, a.fps, a.preset)
    return 0


if __name__ == "__main__":
    sys.exit(main())
