"""Etapas do programa, chamadas por fazer_video.py."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import audio as AU
from . import mdct as M
from . import registros as R
from .config import FS, PASSADAS


@dataclass
class Entrada:
    som: Path
    musica: Path
    inicio_s: float
    duracao_s: float
    perfil: str
    saida: Path
    nome_som: str = ""                      # vai no gancho: "feita com UM barulho de porta"
    musica_titulo: str = ""                 # opcional: aparece pequeno no gancho
    # cantarolar: o SOM X é uma voz imitando um instrumento. "" = modo clássico (qualquer
    # som vira corda), "auto" = o app reconhece, ou um nome de voz.INSTRUMENTOS
    instrumento: str = ""

    def __post_init__(self):
        if not self.nome_som and not self.instrumento:
            self.nome_som = "um barulho de porta"


def carregar_trecho(e: Entrada) -> tuple[np.ndarray, np.ndarray]:
    """Devolve (música inteira, trecho) estéreo a 48 kHz. O trecho ganha rampas curtas
    para não estalar (10 ms na entrada, 250 ms na saída)."""
    musica = AU.carregar(e.musica, 2)
    a = int(round(e.inicio_s * FS))
    b = a + int(round(e.duracao_s * FS))
    if a >= musica.shape[0]:
        raise ValueError(f"início ({e.inicio_s:.1f} s) depois do fim da música "
                         f"({musica.shape[0] / FS:.1f} s)")
    trecho = AU.rampas(musica[a:b], 0.01, 0.25)
    return musica, trecho


def nome_passada(k: int) -> str:
    return "todas" if k == 0 else f"{k:02d}_por_fatia"


def etapa_motor_a(e: Entrada, preview: bool = True) -> dict:
    """Motor A: MDCT, passadas 1/6/32/todas, um wav por passada, atoms_motor_a.npz."""
    from .motor_a import MotorA

    _, trecho = carregar_trecho(e)
    pasta = e.saida / "motor_a"
    pasta.mkdir(parents=True, exist_ok=True)
    A = MotorA(trecho)
    passadas = A.passadas()
    linhas, audios = [], {}
    for k in PASSADAS:
        y = A.sintetizar(passadas[k])
        audios[k] = y
        snr = M.snr_db(trecho, y)
        AU.salvar(pasta / f"passada_{nome_passada(k)}.wav", AU.normalizar_ganho(y)[0])
        linhas.append((k, R.tamanho(passadas[k]), snr))
    # teste obrigatório: a passada "todas" reconstrói com SNR > 60 dB
    snr_todas = linhas[-1][2]
    assert snr_todas > 60, f"reconstrução falhou: SNR {snr_todas:.1f} dB"
    meta = dict(motor="A", fs=FS, n=A.n, hop_s=A.hop_s, inicio_s=e.inicio_s,
                duracao_s=e.duracao_s, musica=str(e.musica), passadas=list(PASSADAS))
    R.salvar_npz(pasta / "atoms_motor_a.npz", {"trecho": passadas}, meta)
    print("\nMotor A (MDCT, janela seno 4096, 2048 coef./fatia, fatia = "
          f"{A.hop_s * 1000:.2f} ms)")
    print(f"{'passada':>10} {'cópias':>10} {'SNR (dB)':>10}")
    for k, n, snr in linhas:
        print(f"{nome_passada(k):>10} {n:>10,} {snr:>10.1f}".replace(",", "."))
    resultado = {"linhas": linhas, "snr_todas": snr_todas, "pasta": str(pasta)}
    if preview:
        resultado["preview"] = str(preview_cenas_2a5(A, passadas, audios, e, pasta))
    (pasta / "resumo.json").write_text(json.dumps(
        {"passadas": [{"k": k, "copias": n, "snr_db": round(s, 2)} for k, n, s in linhas]},
        ensure_ascii=False, indent=2))
    return resultado


def roteiro_passadas(ctx, motor, janela_s: float):
    """Cenas 3 a 5 (iguais para os dois motores)."""
    from .video import cenas as C

    hop = C.fmt_num(motor.hop_s * 1000, 1)
    return [
        C.CenaPassadas(ctx, 3, "PASSADA 1",
                       [(1, janela_s, "Passada 1", f"Uma cópia a cada {hop} milissegundos.")],
                       janela_s),
        C.CenaPassadas(ctx, 4, "PASSADAS 2 E 3",
                       [(6, janela_s, "Passada 2", "6 cópias por fatia."),
                        (32, janela_s, "Passada 3", "32 cópias por fatia.")], janela_s),
        C.CenaPassadas(ctx, 5, "TODAS",
                       [(0, janela_s + 1.0, "Todas", "Todas as alturas ao mesmo tempo.")],
                       janela_s + 1.0),
    ]


def preview_cenas_2a5(motor, passadas, audios, e: Entrada, pasta: Path, largura: int = 480) -> Path:
    from .video import cenas as C
    from .video import render as Rn
    from .video import tela as T

    tl = T.Tela(largura)
    ctx = C.Contexto(tl, motor, passadas, audios, e.duracao_s, nome_som="cosseno")
    ctx.extras["legenda_instante"] = "6 cópias da mesma onda, cada uma no seu tom."
    janela = min(6.0, e.duracao_s - 1.0)
    cenas = [C.CenaInstante(ctx)] + roteiro_passadas(ctx, motor, janela)
    destino = pasta / f"preview_cenas2a5_{largura}p.mp4"
    info = Rn.renderizar(cenas, tl, destino, fps=60, crf=18, preset="medium")
    print(f"preview: {destino}  ({info['lufs']:.1f} LUFS, {info['true_peak_dbtp']:.1f} dBTP)")
    return destino


# =============================================================================
# Etapa 2: Motor B — as 3 variações de 10 s (PARADA 1)
# =============================================================================
VARIACOES = {
    "1_cru": dict(atomo="cru", hop=2048, descricao="grão cru do ataque, fatias de 42,7 ms"),
    "2_afinado": dict(atomo="afinado", hop=2048,
                      descricao="grão excitando uma corda (Karplus-Strong), fatias de 42,7 ms"),
    "3_afinado_denso": dict(atomo="afinado", hop=1024,
                            descricao="afinado com o dobro de densidade: fatias de 21,3 ms"),
}
METODOS = ("nmf", "mp")
NOME_METODO = {"nmf": "NMF-KL + sinal por projeção", "mp": "matching pursuit no tempo"}


def preparar_atomos(e: Entrada, pasta: Path | None = None):
    from .atomo import atomo_afinado, atomo_cru, preparar_som

    if e.instrumento:
        from . import voz as V

        som = preparar_som(e.som, max_s=8.0)          # cantarolar: a voz pode ser mais longa
        an = V.analisar(som.original)
        inst = e.instrumento
        if inst == "auto":
            inst = an["reconhecido"] if an["escolhe_sozinho"] else "voz"
        atomos = {"cru": atomo_cru(som), "afinado": V.atomo_instrumento(som, inst, an)}
        atomos["afinado"].info["analise"] = {k: an[k] for k in (
            "f0", "nota", "reconhecido", "confianca", "escolhe_sozinho", "probabilidades")}
        if not e.nome_som:
            e.nome_som = V.nome_som_padrao(inst)
    else:
        som = preparar_som(e.som)
        atomos = {"cru": atomo_cru(som), "afinado": atomo_afinado(som)}
    if pasta is not None:
        AU.salvar(pasta / "som_x_preparado.wav", np.stack([som.original] * 2, 1) * 0.89)
        for nome, a in atomos.items():
            AU.salvar(pasta / f"atomo_{nome}.wav", np.stack([a.onda] * 2, 1) * 0.89)
    return som, atomos


def escolher_metodo(m: dict[str, dict]) -> tuple[str, str]:
    """Regra: LSD e SC (as métricas pedidas) decidem se concordarem. Se discordarem, desempata
    a maioria nas quatro (LSD, SC, croma, ataques)."""
    a, b = METODOS
    menor = lambda k: a if m[a][k] < m[b][k] else b  # noqa: E731
    maior = lambda k: a if m[a][k] > m[b][k] else b  # noqa: E731
    v_lsd, v_sc = menor("lsd_db"), menor("sc")
    if v_lsd == v_sc:
        return v_lsd, f"LSD e SC concordam ({NOME_METODO[v_lsd]})"
    votos = [v_lsd, v_sc, maior("croma"), maior("ataques")]
    ga = votos.count(a)
    if ga == 2:
        return v_sc, "empate 2 x 2; fica o melhor em SC"
    ven = a if ga > 2 else b
    return ven, (f"LSD prefere {v_lsd.upper()}, SC prefere {v_sc.upper()}; "
                 f"croma/ataques desempatam: {ven.upper()} ({votos.count(ven)} de 4)")


def etapa_variacoes(e: Entrada) -> dict:
    from .metricas import metricas, tabela
    from .motor_b import Dicionario, MotorB

    pasta = e.saida / "variacoes"
    pasta.mkdir(parents=True, exist_ok=True)
    _, trecho = carregar_trecho(e)
    som, atomos = preparar_atomos(e, pasta)
    print("\nSOM X preparado: %.2f s; ataque em %.1f ms" % (som.duracao_s, som.ataque / FS * 1000))
    for nome, a in atomos.items():
        print(f"  átomo {nome}: {a.onda.size / FS * 1000:.0f} ms, f_ref = {a.f_ref:.1f} Hz ({a.metodo_f})")
    dics = {nome: Dicionario(a) for nome, a in atomos.items()}
    linhas, resumo = [], {}
    for var, cfg in VARIACOES.items():
        print(f"\n== variação {var}: {cfg['descricao']}")
        res_var = {}
        for metodo in METODOS:
            B = MotorB(trecho, atomos[cfg["atomo"]], hop=cfg["hop"], metodo=metodo,
                       dic=dics[cfg["atomo"]])
            P = B.passadas()
            sub = pasta / var / metodo
            sub.mkdir(parents=True, exist_ok=True)
            ms = {}
            for k, reg in P.items():
                y = B.sintetizar(reg)
                AU.salvar(sub / f"passada_{nome_passada(k)}.wav", y)
                ms[k] = metricas(trecho, y)
                rot = "todas" if k == 0 else str(k)
                if metodo == "mp" and k == 0:
                    rot = f"todas ({B.k_mp_todas}/fatia)"
                linhas.append((f"{var} {metodo.upper()} K={rot}", ms[k] | {"n": R.tamanho(reg)}))
            meta = dict(motor="B", metodo=metodo, variacao=var, atomo=cfg["atomo"], hop=cfg["hop"],
                        hop_s=B.hop_s, f_ref=atomos[cfg["atomo"]].f_ref, fs=FS,
                        inicio_s=e.inicio_s, duracao_s=e.duracao_s, passadas=list(PASSADAS),
                        k_mp_todas=B.k_mp_todas)
            R.salvar_npz(sub / "atoms.npz", {"trecho": P}, meta)
            res_var[metodo] = ms
        venc, motivo = escolher_metodo({m: res_var[m][0] for m in METODOS})
        resumo[var] = {"vencedor": venc, "motivo": motivo,
                       "metricas": {m: {str(k): v for k, v in res_var[m].items()} for m in METODOS}}
        print(f"  -> {var}: {NOME_METODO[venc]} ({motivo})")
    # método do vídeo: o que vence mais variações
    contagem = {m: sum(r["vencedor"] == m for r in resumo.values()) for m in METODOS}
    metodo_final = max(contagem, key=contagem.get)
    outro = [m for m in METODOS if m != metodo_final][0]
    (pasta / "comparacao").mkdir(exist_ok=True)
    for var in VARIACOES:
        for m, destino in ((metodo_final, pasta / f"variacao_{var}.wav"),
                           (outro, pasta / "comparacao" / f"variacao_{var}_{outro}.wav")):
            y = AU.carregar(pasta / var / m / "passada_todas.wav", 2)
            # arquivos de escuta com o mesmo volume (-19 LUFS, só ganho) para comparar
            AU.salvar(destino, AU.normalizar_ganho(y, -19.0)[0])
    txt = tabela([(n, m) for n, m in linhas],
                 "Métricas contra o alvo (trecho de %.1f s). LSD e SC: menor é melhor; "
                 "croma e ataques: maior é melhor." % e.duracao_s)
    txt += "\n\n" + "\n".join(f"{v}: {NOME_METODO[r['vencedor']]} — {r['motivo']}"
                              for v, r in resumo.items())
    txt += f"\n\nMétodo escolhido para as variações: {NOME_METODO[metodo_final]} " \
           f"(vence {contagem[metodo_final]} de {len(VARIACOES)} variações)"
    txt += "\nArquivos de escuta (variacao_*.wav e comparacao/) igualados em -19 LUFS."
    print("\n" + txt)
    (pasta / "metricas.txt").write_text(txt + "\n")
    (pasta / "metricas.json").write_text(json.dumps(
        {"metodo_final": metodo_final, "variacoes": resumo,
         "atomos": {n: {"f_ref": a.f_ref, "metodo": a.metodo_f, "ms": a.onda.size / FS * 1000,
                        **{k: v for k, v in a.info.items()}} for n, a in atomos.items()}},
        ensure_ascii=False, indent=2, default=float))
    return {"metodo_final": metodo_final, "resumo": resumo, "texto": txt}


# =============================================================================
# Etapas 3 e 4: contact sheet (PARADA 2) e vídeo final
# =============================================================================
# a configuração aprovada na PARADA 1: variação 3 (átomo afinado, fatias de 21,3 ms,
# matching pursuit com filtro de sampler e ponderação perceptual)
VIDEO = dict(atomo="afinado", hop=1024, k_todas=64, k_musica=32, M_musica=4, versao=2)
ESCALA_S = 7.0
N_CENAS = 8


@dataclass
class DadosVideo:
    som: object
    atomos: dict
    motor: object
    passadas: dict
    audios: dict
    musica_reg: dict
    musica_audio: np.ndarray
    musica_s: float
    inicio_s: float


def _chave(e: Entrada) -> str:
    import hashlib

    h = hashlib.sha1()
    for arq in (e.som, e.musica):
        h.update(Path(arq).read_bytes())
    h.update(json.dumps([e.inicio_s, e.duracao_s, e.instrumento, VIDEO], sort_keys=True).encode())
    return h.hexdigest()


def _etapa(progresso, a: float, b: float):
    """Converte o progresso de uma parte (0..1) no progresso total (a..b)."""
    if progresso is None:
        return None
    return lambda f, texto="": progresso(a + (b - a) * float(f), texto)


def calcular(e: Entrada, progresso=None) -> DadosVideo:
    """Motor B no trecho (passadas 1, 6, 32, todas) e na música inteira, com cache: se os
    arquivos e os parâmetros não mudaram, os registros salvos em atoms.npz são reusados."""
    from .motor_b import Dicionario, MotorB

    e.saida.mkdir(parents=True, exist_ok=True)
    musica, trecho = carregar_trecho(e)
    som, atomos = preparar_atomos(e)
    atomo = atomos[VIDEO["atomo"]]
    dic = Dicionario(atomo)
    chave = _chave(e)
    npz = e.saida / "atoms.npz"
    B = MotorB(trecho, atomo, hop=VIDEO["hop"], metodo="mp", dic=dic, k_mp_todas=VIDEO["k_todas"],
               verbose=False)
    passadas = musica_reg = None
    if npz.exists():
        conj, meta = R.carregar_npz(npz)
        if meta.get("chave") == chave and "trecho" in conj and "musica" in conj:
            passadas, musica_reg = conj["trecho"], conj["musica"][0]
            print("  registros reaproveitados de", npz)
    if passadas is None:
        p1 = _etapa(progresso, 0.0, 0.3)
        print("  matching pursuit no trecho...")
        B.progresso = (lambda f: p1(f, "montando o trecho com cópias")) if p1 else None
        passadas = B.passadas()
        print("  matching pursuit na música inteira...")
        p2 = _etapa(progresso, 0.3, 1.0)
        Bm = MotorB(musica, atomo, hop=VIDEO["hop"], metodo="mp", dic=dic, k_mp_todas=VIDEO["k_musica"],
                    mp_M=VIDEO["M_musica"], verbose=False,
                    progresso=(lambda f: p2(f, "montando a música inteira")) if p2 else None)
        musica_reg = Bm.passadas(ks=(0,))[0]
        meta = dict(motor="B", metodo="mp", chave=chave, fs=FS, hop=VIDEO["hop"],
                    hop_s=VIDEO["hop"] / FS, atomo=atomo.nome, f_ref=atomo.f_ref,
                    inicio_s=e.inicio_s, duracao_s=e.duracao_s, musica_s=musica.shape[0] / FS,
                    passadas=list(PASSADAS), k_mp_todas=VIDEO["k_todas"], k_musica=VIDEO["k_musica"],
                    som=str(e.som), musica=str(e.musica),
                    descricao={"trecho": "o trecho do vídeo; t_inicio relativo ao início do trecho",
                               "musica": "a música inteira; t_inicio relativo ao início da música"})
        R.salvar_npz(npz, {"trecho": passadas, "musica": {0: musica_reg}}, meta)
    audios = {k: B.sintetizar(reg) for k, reg in passadas.items()}
    musica_audio = B.sintetizar(musica_reg, n_amostras=musica.shape[0])
    return DadosVideo(som, atomos, B, passadas, audios, musica_reg, musica_audio,
                      musica.shape[0] / FS, e.inicio_s)


def _audio_escala(d: DadosVideo, e: Entrada, dur: float) -> np.ndarray:
    """Áudio da cena 6: os segundos da música (reconstruída) que levam ao trecho, para a
    cena 7 continuar a frase. Sem espaço antes do trecho, usa o que vem depois dele."""
    y = d.musica_audio
    n, cauda = int(round(dur * FS)), int(round(0.15 * FS))
    a = int(round(e.inicio_s * FS))
    if a >= n:
        seg = y[a - n:a + cauda].copy()
        seg[n:] *= np.linspace(1, 0, seg.shape[0] - n)[:, None]   # cruza com o trecho
    else:
        b = a + int(round(e.duracao_s * FS))
        seg = y[b:b + n].copy() if y.shape[0] - b >= n else y[:n].copy()
        r = min(int(0.6 * FS), seg.shape[0])
        seg[-r:] *= np.linspace(1, 0, r)[:, None]
    r = min(int(0.3 * FS), seg.shape[0])
    seg[:r] *= np.linspace(0, 1, r)[:, None]
    return seg


def montar_cenas(d: DadosVideo, e: Entrada, tela) -> list:
    from .video import cenas as C
    from .video.abertura import CenaGancho, CenaSom
    from .video.final import CenaAurora, CenaEscala

    ctx = C.Contexto(tela, d.motor, d.passadas, d.audios, e.duracao_s, nome_som=e.nome_som)
    ctx.extras.update(som=d.som, atomo=d.atomos[VIDEO["atomo"]], atomo_cru=d.atomos["cru"],
                      perfil=e.perfil, musica_titulo=e.musica_titulo, musica_reg=d.musica_reg,
                      musica_s=d.musica_s, musica_k=VIDEO["k_musica"], musica_audio=d.musica_audio,
                      inicio_s=e.inicio_s, audio_escala=_audio_escala(d, e, ESCALA_S))
    janela = min(6.0, e.duracao_s - 0.5)
    return ([CenaGancho(ctx), CenaSom(ctx), C.CenaInstante(ctx)]
            + roteiro_passadas(ctx, d.motor, janela)
            + [CenaEscala(ctx, ESCALA_S), CenaAurora(ctx)])


# instantes de cada cena no contact sheet
QUADROS_CONTATO = {0: [1.1], 1: [4.4], 2: [5.9], 3: [4.2], 4: [9.4], 5: [4.6], 6: [6.4], 7: ["meio", "fim"]}


def etapa_contato(e: Entrada, largura: int = 1080) -> Path:
    """Um quadro por cena (dois na aurora), em resolução cheia e numa folha só."""
    from PIL import Image, ImageDraw

    from .video import render as Rn
    from .video import tela as T

    d = calcular(e)
    tl = T.Tela(largura)
    cenas = montar_cenas(d, e, tl)
    pasta = e.saida / "contato"
    pasta.mkdir(parents=True, exist_ok=True)
    fps = 60
    dur_total = sum(c.n_quadros(fps) for c in cenas) / fps
    inicio, quadros = 0.0, []
    for c in cenas:
        c.preparar()
        for q in QUADROS_CONTATO[c.numero]:
            t = (c.duracao * 0.45 if q == "meio" else c.duracao - 0.25) if isinstance(q, str) else q
            t = min(t, c.duracao - 1 / fps)
            arq = pasta / f"cena{c.numero}_{t:05.2f}s.png"
            Rn.quadro_png(c, tl, t, arq, inicio + t, dur_total, N_CENAS)
            quadros.append((c, t, arq))
        inicio += c.n_quadros(fps) / fps
    # folha: 5 colunas x 2 linhas
    tw, th, gap, topo, rod = 432, 768, 24, 150, 70
    ncol = 5
    nlin = -(-len(quadros) // ncol)
    W = ncol * tw + (ncol + 1) * gap
    H = topo + nlin * (th + rod) + gap
    folha = Image.new("RGB", (W, H), (8, 11, 16))
    dr = ImageDraw.Draw(folha)
    f_tit, f_sub = T.fonte("serif", 64), T.fonte("mono", 22)
    f_rot = T.fonte("sans_m", 22)
    dr.text((gap, 28), "Uma música, um som · contact sheet", font=f_tit, fill=(238, 241, 244))
    n_tr, n_mu = R.tamanho(d.passadas[0]), R.tamanho(d.musica_reg)
    info = (f"som: {Path(e.som).name} · música: {Path(e.musica).name} · trecho "
            f"{e.inicio_s:.1f}–{e.inicio_s + e.duracao_s:.1f} s · {dur_total:.1f} s de vídeo · "
            f"{n_tr:,} cópias no trecho · {n_mu:,} na música inteira").replace(",", ".")
    dr.text((gap, 104), info, font=f_sub, fill=(139, 152, 168))
    for i, (c, t, arq) in enumerate(quadros):
        x = gap + (i % ncol) * (tw + gap)
        y = topo + (i // ncol) * (th + rod)
        im = Image.open(arq).resize((tw, th), Image.LANCZOS)
        folha.paste(im, (x, y))
        rot = f"{c.numero:02d} {c.rotulo or 'GANCHO'}  ·  t = {t:.1f} s"
        dr.text((x, y + th + 14), rot, font=f_rot, fill=(139, 152, 168))
    destino = e.saida / "contact_sheet.png"
    folha.save(destino)
    print(f"contact sheet: {destino}  ({len(quadros)} quadros; originais em {pasta})")
    return destino


def etapa_video(e: Entrada, largura: int = 1080, fps: int = 60, preset: str = "slow",
                crf: int = 16, nome: str = "video_final.mp4", progresso=None) -> dict:
    """O vídeo inteiro e os arquivos de entrega em saida/."""
    from .video import render as Rn
    from .video import tela as T

    d = calcular(e, _etapa(progresso, 0.0, 0.45))
    # entregas de áudio: um wav por passada e a música inteira reconstruída
    for k, y in d.audios.items():
        AU.salvar(e.saida / f"passada_{nome_passada(k)}.wav", y)
    AU.salvar(e.saida / "reconstrucao_musica_inteira.wav", d.musica_audio)
    tl = T.Tela(largura)
    cenas = montar_cenas(d, e, tl)
    destino = e.saida / nome
    pr = _etapa(progresso, 0.45, 1.0)
    info = Rn.renderizar(cenas, tl, destino, fps=fps, crf=crf, preset=preset, n_cenas_total=N_CENAS,
                         progresso=(lambda f: pr(f, "desenhando o vídeo")) if pr else None)
    info.update(video=str(destino), copias_trecho=R.tamanho(d.passadas[0]), nome_som=e.nome_som,
                instrumento=d.atomos["afinado"].nome if e.instrumento else "",
                copias_musica=R.tamanho(d.musica_reg),
                duracao_s=sum(c.n_quadros(fps) for c in cenas) / fps)
    (e.saida / "resumo_video.json").write_text(json.dumps(info, ensure_ascii=False, indent=2, default=float))
    print(f"vídeo: {destino}  ({info['duracao_s']:.1f} s, {info['lufs']:.1f} LUFS, "
          f"{info['true_peak_dbtp']:.1f} dBTP, render {info['segundos_render']:.0f} s)")
    return info
