"""Experimento da "chuva" (chiado agudo) na variação 3: filtro de sampler e MP ponderado.

Roda o matching pursuit (64 rodadas, fatias de 21,3 ms, átomo afinado) com e sem cada
correção e imprime as métricas, incluindo o excesso de agudos. Uso (da raiz do projeto):
    python scripts/experimento_chuva.py
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from um_som.audio import carregar, rampas, salvar, normalizar_ganho
from um_som.atomo import preparar_som, atomo_afinado
from um_som.motor_b import Dicionario, matching_pursuit, registros_mp, sintetizar_registros, peso_perceptual
from um_som.metricas import metricas, tabela
from um_som import registros as R
D = 'saida/experimento_chuva/'
Path(D).mkdir(parents=True, exist_ok=True)
x = carregar('entrada/teste_brahms.ogg', 2); tr = rampas(x[:10*48000], 0.01, 0.25)
s = preparar_som('entrada/teste_porta.wav'); a = atomo_afinado(s)
cfgs = [('C0 base', None, None, None), ('C1 filtro 8h/12k', 8, 12000, None),
        ('C2 peso 0.5', None, None, 0.5), ('C3 peso 1.0', None, None, 1.0),
        ('C4 filtro+peso 0.5', 8, 12000, 0.5), ('C5 filtro+peso 1.0', 8, 12000, 1.0)]
linhas = []
for nome, nh, teto, gama in cfgs:
    t0 = time.time()
    d = Dicionario(a, filtro_harmonicos=nh, filtro_teto=teto)
    peso = None if gama is None else peso_perceptual(tr, gama)
    mp = matching_pursuit(tr, d, 1024, 64, verbose=False, peso=peso)
    for K in (32, 64):
        reg = registros_mp(mp, d, 1024, K)
        y = sintetizar_registros(reg, d, tr.shape[0])
        linhas.append((f"{nome} K={K}", metricas(tr, y)))
        if K == 64:
            salvar(D + nome.split()[0] + '.wav', normalizar_ganho(y, -19.0)[0])
    print(f"{nome}: {time.time()-t0:.0f} s", flush=True)
    print(tabela(linhas[-2:]), flush=True)
txt = tabela(linhas, 'Variação 3 (afinado denso), matching pursuit: correções da chuva')
print(txt)
open(D + 'metricas.txt', 'w').write(txt + '\n')
json.dump(linhas, open(D + 'linhas.json', 'w'), default=float)
