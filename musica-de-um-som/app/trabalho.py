"""Roda um trabalho do app num processo separado (a memória volta toda no fim):

    python -m app.trabalho dados/trabalhos/<id>

Lê params.json, escreve o andamento em estado.json (troca atômica: o servidor lê a
qualquer momento) e deixa o vídeo e os áudios em <pasta>/saida/.
"""
from __future__ import annotations

import json
import os
import sys
import time
import traceback
from pathlib import Path

# o que cada qualidade custa: "rapida" para testar, "final" para postar
QUALIDADES = {
    "rapida": dict(largura=720, fps=30, preset="veryfast", crf=18, k_musica=16),
    "final": dict(largura=1080, fps=60, preset="medium", crf=16, k_musica=32),
}


def escrever_estado(pasta: Path, **campos) -> dict:
    arq = pasta / "estado.json"
    try:
        est = json.loads(arq.read_text())
    except (OSError, ValueError):
        est = {}
    est.update(campos)
    est["atualizado"] = time.time()
    tmp = arq.with_name(f"estado.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(est, ensure_ascii=False, default=float))
    os.replace(tmp, arq)
    return est


def rodar(pasta: Path) -> int:
    p = json.loads((pasta / "params.json").read_text())
    q = QUALIDADES[p["qualidade"]]
    escrever_estado(pasta, status="rodando", inicio=time.time(), progresso=0.0,
                    texto="preparando o som")

    from um_som import pipeline as P

    P.VIDEO = dict(P.VIDEO, k_musica=q["k_musica"])
    e = P.Entrada(Path(p["som"]), Path(p["musica"]), float(p["inicio_s"]), float(p["duracao_s"]),
                  p["perfil"], pasta / "saida", p.get("nome_som", ""), p.get("titulo", ""),
                  p.get("instrumento", ""))
    ultimo = [0.0]

    def progresso(f: float, texto: str = "") -> None:
        agora = time.time()
        if agora - ultimo[0] >= 0.5 or f >= 1.0:
            ultimo[0] = agora
            escrever_estado(pasta, progresso=round(min(max(f, 0.0), 1.0), 4), texto=texto)

    try:
        info = P.etapa_video(e, largura=q["largura"], fps=q["fps"], preset=q["preset"], crf=q["crf"],
                             nome="video.mp4", progresso=progresso)
    except Exception as ex:  # noqa: BLE001 - o erro vai para a página
        escrever_estado(pasta, status="erro", erro=_mensagem(ex), fim=time.time(),
                        detalhe=traceback.format_exc()[-3000:])
        traceback.print_exc()
        return 1
    escrever_estado(pasta, status="pronto", progresso=1.0, texto="pronto", fim=time.time(),
                    resultado=dict(copias_trecho=info["copias_trecho"], copias_musica=info["copias_musica"],
                                   duracao_s=info["duracao_s"], lufs=info["lufs"],
                                   true_peak_dbtp=info["true_peak_dbtp"], nome_som=e.nome_som,
                                   instrumento=info.get("instrumento", ""),
                                   segundos_render=info["segundos_render"]))
    return 0


def _mensagem(ex: Exception) -> str:
    """Erro em português, sem caminho de arquivo do servidor."""
    txt = str(ex) or ex.__class__.__name__
    if isinstance(ex, MemoryError):
        return "o servidor ficou sem memória: tente uma música mais curta ou a qualidade rápida"
    return txt.replace(str(Path.cwd()), "")[:300]


if __name__ == "__main__":
    sys.exit(rodar(Path(sys.argv[1])))
