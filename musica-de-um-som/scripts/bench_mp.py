"""Mede o MP acelerado (M escolhas por rodada, blocos) contra a referência, na variação 3.
Uso: python scripts/bench_mp.py [config ...]   (configs: nome=M,bloco_s,redundancia; M = 4 ou 6:1/32:2/64:4)"""
import json, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from um_som.audio import carregar, rampas
from um_som.atomo import preparar_som, atomo_afinado
from um_som.motor_b import Dicionario, matching_pursuit, registros_mp, sintetizar_registros, peso_perceptual
from um_som.metricas import metricas, tabela
x = carregar('entrada/teste_brahms.ogg', 2); tr = rampas(x[:10*48000], 0.01, 0.25)
s = preparar_som('entrada/teste_porta.wav'); a = atomo_afinado(s)
d = Dicionario(a); peso = peso_perceptual(tr, 0.5)
cfgs = []
for arg in sys.argv[1:]:
    nome, v = arg.split('=')
    M, bl, red = v.split(',')
    if ':' in M:
        M = tuple(tuple(int(t) for t in par.split(':')) for par in M.split('/'))
    else:
        M = int(M)
    cfgs.append((nome, M, float(bl) or None, float(red)))
linhas = []
for nome, M, bl, red in cfgs:
    t0 = time.time()
    mp = matching_pursuit(tr, d, 1024, 64, verbose=False, peso=peso, M=M, bloco_s=bl, redundancia=red)
    dt = time.time() - t0
    for K in (6, 32, 64):
        reg = registros_mp(mp, d, 1024, K)
        y = sintetizar_registros(reg, d, tr.shape[0])
        m = metricas(tr, y); m['copias'] = int(reg['atomo'].size); m['tempo_s'] = dt
        linhas.append((f"{nome} K={K}", m))
    print(f"{nome}: {dt:.0f} s", flush=True)
    print(tabela(linhas[-3:]), flush=True)
    print({k: linhas[-1][1][k] for k in ('copias',)}, flush=True)
Path('saida/bench_mp').mkdir(parents=True, exist_ok=True)
with open('saida/bench_mp/linhas.jsonl', 'a') as f:
    for l in linhas: f.write(json.dumps(l, default=float) + '\n')
