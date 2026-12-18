"""Mede o modo cantarolar: cada voz sintética vira nota-base e remonta o mesmo trecho
(10 s do Brahms de teste), com a configuração do vídeo. Compara com o modo clássico.
Uso: python scripts/medir_voz.py [instrumento ...]"""
import json, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from scripts.gerar_teste import voz_sintetica
from um_som import audio as AU
from um_som import voz as V
from um_som.atomo import atomo_afinado, preparar_som
from um_som.config import FS
from um_som.metricas import metricas, tabela
from um_som.motor_b import Dicionario, MotorB
from um_som.pipeline import VIDEO

pasta = Path("saida/voz"); pasta.mkdir(parents=True, exist_ok=True)
x = AU.carregar("entrada/teste_brahms.ogg", 2)
tr = AU.rampas(x[:10 * FS], 0.01, 0.25)
tipos = sys.argv[1:] or ["violino", "flauta", "trompete", "piano", "violao", "baixo", "bateria", "voz"]
linhas, res = [], {}
for tipo in ["classico"] + tipos:
    if tipo == "classico":
        som = preparar_som("entrada/teste_porta.wav"); a = atomo_afinado(som)
    else:
        arq = pasta / f"entrada_{tipo}.wav"
        AU.salvar(arq, np.stack([voz_sintetica(tipo, 0)] * 2, 1))
        som = preparar_som(arq, max_s=8.0)
        a = V.atomo_instrumento(som, tipo, V.analisar(som.original))
    t0 = time.time()
    B = MotorB(tr, a, hop=VIDEO["hop"], metodo="mp", dic=Dicionario(a), k_mp_todas=VIDEO["k_todas"], verbose=False)
    p = B.passadas()
    final = 0 if 0 in p else max(p)          # 0 = a passada "todas" (64 por fatia), a do vídeo
    y = B.sintetizar(p[final])
    dt = time.time() - t0
    m = metricas(tr, y); m["tempo_s"] = dt; m["copias"] = int(p[final]["t_inicio"].size)
    res[tipo] = m
    linhas.append((tipo, m))
    AU.salvar(pasta / f"reconstrucao_{tipo}.wav", AU.normalizar_ganho(y, -19.0)[0])
    print(f"{tipo:9s} {dt:5.1f} s  LSD {m['lsd_db']:.2f}  SC {m['sc']:.3f}  croma {m['croma']:.3f}  ataques {m['ataques']:.3f}", flush=True)
print(tabela(linhas, "cantarolar: 10 s do Brahms, passada todas (64 por fatia)"))
(pasta / "metricas.json").write_text(json.dumps(res, indent=2, default=float))
