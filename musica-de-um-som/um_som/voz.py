"""Modo cantarolar: a pessoa grava a voz imitando um instrumento.

1. `analisar` mede a gravação (altura com pYIN, vibrato, envelope, ruído, brilho, batidas) e
   dá uma nota a cada instrumento. Só escolhe sozinho quando um instrumento ganha com folga;
   senão fica o que a pessoa escolheu.
2. `atomo_instrumento` monta a nota-base (o átomo de onde saem todas as cópias) do jeito do
   instrumento, sempre a partir da própria voz:
   - corda (piano, violão, baixo): o ataque da voz dedilha uma corda afinada na altura da voz;
   - arco e sopro (violino, flauta, trompete) e voz: um pedaço estável da voz em laço contínuo
     (sem emenda), com o envelope, o vibrato e o timbre do instrumento;
   - bateria: o grão percussivo da voz, curto e seco.
3. `previa_notas` toca uma escala curta com cópias da nota-base, para ouvir antes de gerar.
"""
from __future__ import annotations

import numpy as np
from scipy.signal import butter, resample_poly, sosfilt
from scipy.signal import resample as resample_fft

from . import audio as AU
from .atomo import Atomo, SomX, _envelope, atomo_afinado, atomo_cru, estimar_f0, pico_espectral
from .config import FS

INSTRUMENTOS = {
    "piano": dict(rotulo="Piano", nome="um piano", familia="corda"),
    "violao": dict(rotulo="Violão", nome="um violão", familia="corda"),
    "baixo": dict(rotulo="Baixo", nome="um baixo", familia="corda"),
    "violino": dict(rotulo="Violino", nome="um violino", familia="arco"),
    "flauta": dict(rotulo="Flauta", nome="uma flauta", familia="sopro"),
    "trompete": dict(rotulo="Trompete", nome="um trompete", familia="sopro"),
    "bateria": dict(rotulo="Bateria", nome="uma bateria", familia="percussao"),
    "voz": dict(rotulo="Só a voz", nome="uma voz", familia="voz"),
}
NOTAS = ["dó", "dó#", "ré", "ré#", "mi", "fá", "fá#", "sol", "sol#", "lá", "lá#", "si"]
# o app escolhe sozinho só com esta confiança (e esta folga para o segundo colocado)
CONFIANCA_MIN, FOLGA_MIN = 0.50, 0.15


def nome_nota(f: float) -> str:
    if not f or f <= 0:
        return ""
    m = int(round(69 + 12 * np.log2(f / 440.0)))
    return f"{NOTAS[m % 12]}{m // 12 - 1}"


def nome_som_padrao(instrumento: str) -> str:
    """Texto do gancho: "Essa música foi feita com UMA voz imitando um violino"."""
    if instrumento == "voz":
        return "uma voz"
    return f"uma voz imitando {INSTRUMENTOS[instrumento]['nome']}"


def _rampa(v, a, b) -> float:
    """0 em a, 1 em b (a > b também vale: rampa descendente)."""
    if not np.isfinite(v):
        return 0.0
    return float(np.clip((v - a) / (b - a), 0.0, 1.0))


# =============================================================================
# análise
# =============================================================================
def analisar(x: np.ndarray) -> dict:
    """Medidas da gravação (mono, 48 kHz) e a probabilidade de cada instrumento."""
    import librosa

    sr, hop = 16000, 160                                   # quadros de 10 ms
    y = resample_poly(np.asarray(x, dtype=np.float64), 1, 3)
    y = y / (np.abs(y).max() + 1e-12)
    f0, voz, _ = librosa.pyin(y, fmin=55, fmax=1100, sr=sr, frame_length=1024, hop_length=hop)
    rms = librosa.feature.rms(y=y, frame_length=256, hop_length=hop)[0]      # janela de 16 ms
    n = min(rms.size, f0.size)
    f0, voz, rms = f0[:n], voz[:n], rms[:n]
    rms_db = 20 * np.log10(rms + 1e-9)
    # ativo: até 30 dB abaixo do pico, mas 12 dB acima do ruído de fundo (celular em sala
    # com ventilador, rua...). Se a gravação já começa na nota, o "fundo" é a própria nota:
    # aí o limite nunca passa de 10 dB abaixo do pico.
    pico, piso = rms_db.max(), float(np.percentile(rms_db, 10))
    ativo = rms_db > min(max(pico - 30, piso + 12), pico - 10)
    voz = voz & ativo & np.isfinite(f0)
    m = dict(dur_ativo_s=float(ativo.sum() * hop / sr),
             fracao_vozeada=float(voz.sum() / max(ativo.sum(), 1)))
    # altura e vibrato
    if voz.sum() >= 5:
        fv = f0[voz]
        m["f0"] = float(np.median(fv))
        cents = 1200 * np.log2(f0 / m["f0"])
        m.update(_vibrato(cents, voz))
    else:
        m.update(f0=0.0, vibrato_cents=0.0, vibrato_hz=0.0)
    # envelope: ataque e queda dentro de cada nota (trechos ativos)
    m.update(_envelope_notas(rms_db, ativo, hop / sr))
    # timbre
    flat = librosa.feature.spectral_flatness(y=y, n_fft=1024, hop_length=hop)[0][:n]
    m["ruido"] = float(np.mean(flat[ativo])) if ativo.any() else 0.0
    m["ruido_vozeado"] = float(np.mean(flat[voz])) if voz.any() else m["ruido"]
    m["brilho_db"] = _brilho_harmonico(y, sr, hop, f0, voz)
    on = librosa.onset.onset_detect(y=y, sr=sr, hop_length=hop, units="time", backtrack=False)
    m["batidas_por_s"] = float(len(on) / max(m["dur_ativo_s"], 0.25))
    m["nota"] = nome_nota(m["f0"])
    m["probabilidades"] = _classificar(m)
    ordem = sorted(m["probabilidades"].items(), key=lambda kv: -kv[1])
    (top, p1), (_, p2) = ordem[0], ordem[1]
    m["reconhecido"] = top
    m["confianca"] = float(p1)
    m["escolhe_sozinho"] = bool(p1 >= CONFIANCA_MIN and p1 - p2 >= FOLGA_MIN and top != "voz")
    return m


def _vibrato(cents: np.ndarray, voz: np.ndarray) -> dict:
    """Vibrato no maior trecho vozeado: desvio (cents) e frequência (Hz) da oscilação."""
    melhor, ini, a = (0, 0), None, 0
    for i, v in enumerate(np.r_[voz, False]):
        if v and ini is None:
            ini = i
        elif not v and ini is not None:
            if i - ini > melhor[1] - melhor[0]:
                melhor = (ini, i)
            ini = None
    a, b = melhor
    if b - a < 40:                                          # menos de 0,4 s: sem medida
        return dict(vibrato_cents=0.0, vibrato_hz=0.0)
    c = cents[a:b]
    k = 25                                                  # tendência em 250 ms
    tend = np.array([np.median(c[max(0, i - k // 2): i + k // 2 + 1]) for i in range(c.size)])
    d = c - tend
    d = d[k // 2: d.size - k // 2] if d.size > k + 8 else d
    esp = np.abs(np.fft.rfft(d * np.hanning(d.size), 1024))
    fr = np.fft.rfftfreq(1024, 0.01)
    faixa = (fr >= 3.0) & (fr <= 9.0)
    hz = float(fr[faixa][np.argmax(esp[faixa])]) if faixa.any() else 0.0
    return dict(vibrato_cents=float(np.std(d)), vibrato_hz=hz)


def _brilho_harmonico(y, sr, hop, f0, voz) -> float:
    """Energia dos harmônicos acima de 1,5 kHz contra a dos abaixo (dB), nos quadros
    vozeados. Metal (trompete, "pááá" rasgado) dá alto; flauta e "uuu" dão baixo.
    Só os harmônicos contam: o ruído do sopro fica de fora."""
    if not voz.any():
        return -30.0
    S = np.abs(np.fft.rfft(_quadros(y, 2048, hop) * np.hanning(2048), axis=1)) ** 2
    df = sr / 2048
    baixo = alto = 0.0
    for i in np.nonzero(voz)[0]:
        if i >= S.shape[0]:
            break
        for k in range(1, 64):
            f = k * f0[i]
            if f > 6000:
                break
            b = int(round(f / df))
            e = S[i, max(b - 1, 0):b + 2].max()
            if f < 1500:
                baixo += e
            else:
                alto += e
    return float(10 * np.log10((alto + 1e-12) / (baixo + 1e-12)))


def _quadros(y, n, hop):
    """Quadros centrados (como o librosa) de tamanho n, passo hop."""
    yp = np.pad(y, n // 2)
    k = 1 + (yp.size - n) // hop
    idx = np.arange(n)[None, :] + hop * np.arange(k)[:, None]
    return yp[idx]


def _envelope_notas(rms_db: np.ndarray, ativo: np.ndarray, dt: float) -> dict:
    trechos, ini = [], None
    for i, v in enumerate(np.r_[ativo, False]):
        if v and ini is None:
            ini = i
        elif not v and ini is not None:
            if i - ini >= 5:
                trechos.append((ini, i))
            ini = None
    if not trechos:
        return dict(ataque_ms=0.0, queda_db=0.0, dur_nota_s=0.0, notas=0)
    ataques, quedas, durs = [], [], []
    for a, b in trechos:
        e = rms_db[max(a - 3, 0):b]
        p = int(np.argmax(e[: max(3, min(e.size, 43))]))   # pico nos primeiros 400 ms
        # ataque: de -20 dB a -1 dB do pico
        i20 = int(np.argmax(e[:p + 1] >= e[p] - 20))
        i1 = int(np.argmax(e[:p + 1] >= e[p] - 1))
        ataques.append(max(i1 - i20, 0) * dt * 1000)
        e = e[3:] if a >= 3 else e
        p = int(np.argmax(e[: max(3, min(e.size, 40))]))
        resto = e[p:]
        if resto.size >= 6:
            t = resto.size // 3
            quedas.append(float(np.mean(resto[-t:]) - np.mean(resto[:t])))
        else:
            quedas.append(-20.0)
        durs.append((b - a) * dt)
    return dict(ataque_ms=float(np.median(ataques)), queda_db=float(np.median(quedas)),
                dur_nota_s=float(np.median(durs)), notas=len(trechos))


def _classificar(m: dict) -> dict:
    """Notas por regras simples (o que cada imitação costuma ter), viradas em
    probabilidades. Testado com vozes sintéticas; com voz de verdade pode errar, por isso
    o app só escolhe sozinho com folga."""
    nota = m["fracao_vozeada"]
    caindo = _rampa(-m["queda_db"], 4, 12)                  # dedilhado/percussivo
    sustenta = 1 - caindo
    vib = _rampa(m["vibrato_cents"], 7, 20) * (1.0 if 3.8 <= m["vibrato_hz"] <= 8.5 else 0.3)
    rapido = _rampa(m["ataque_ms"], 70, 15)
    ruido = _rampa(m["ruido"], 0.04, 0.25)
    sopro = _rampa(m["ruido_vozeado"], 0.004, 0.03)
    brilho = _rampa(m["brilho_db"], -18.0, -8.0)            # harmônicos acima de 1,5 kHz
    escuro = 1 - brilho
    grave = _rampa(m["f0"], 190, 115) if m["f0"] else 0.0
    agudo = _rampa(m["f0"], 260, 450) if m["f0"] else 0.0
    batidas = _rampa(m["batidas_por_s"], 1.0, 3.0)
    curto = _rampa(m["dur_nota_s"], 0.35, 0.12)
    # cada instrumento precisa do seu traço (vibrato, agudo, brilho...); sem nenhum traço
    # forte, ganha "só a voz", que o app nunca escolhe sozinho
    s = {
        "bateria": 2.4 * (1 - nota) + 1.4 * ruido + 0.8 * caindo + 0.6 * rapido + 0.5 * batidas + 1.4 * curto,
        "baixo": 1.6 * nota + 0.9 * caindo + 2.4 * grave - 0.8 * agudo - 0.5 * vib - 1.4 * curto - 1.2 * ruido,
        "violao": 1.6 * nota + 1.6 * caindo + 1.0 * escuro - 1.2 * grave - 0.8 * vib - 0.6 * curto
                  - 0.6 * rapido * brilho,
        "piano": 1.6 * nota + 1.6 * caindo + 1.4 * rapido * brilho - 1.2 * grave - 0.8 * vib - 0.6 * curto,
        "violino": 1.6 * nota + 1.0 * sustenta + 2.6 * vib + 0.3 * agudo - 0.7 * grave - 0.5 * rapido,
        "flauta": 1.6 * nota + 1.0 * sustenta + 2.4 * agudo * (0.4 + 0.6 * escuro) + 0.8 * sopro
                  - 0.9 * grave - 0.5 * vib,
        "trompete": 1.6 * nota + 1.0 * sustenta + 2.4 * brilho - 0.6 * sopro - 0.8 * vib - 0.4 * agudo,
        "voz": 1.6 * nota + 1.0 * sustenta + 0.9,
    }
    v = np.array(list(s.values()))
    p = np.exp(2.2 * (v - v.max()))
    p /= p.sum()
    return {k: float(pi) for k, pi in zip(s, p)}


# =============================================================================
# a nota-base no jeito do instrumento
# =============================================================================
def _lp(x, fc, ordem=2):
    fc = min(fc, 0.45 * FS)
    return sosfilt(butter(ordem, fc, "lowpass", fs=FS, output="sos"), x)


def _realce_agudo(x, fc, ganho_db):
    """Prateleira de agudos simples: soma a parte acima de fc com ganho."""
    alto = sosfilt(butter(2, fc, "highpass", fs=FS, output="sos"), x)
    return x + (10 ** (ganho_db / 20) - 1) * alto


def _adsr(n, ataque_s, soltura_s, curva=2.0):
    env = np.ones(n)
    a = min(n, max(1, int(ataque_s * FS)))
    env[:a] = (np.arange(a) / a) ** (1 / curva)
    r = min(n - a, max(1, int(soltura_s * FS)))
    env[n - r:] *= np.linspace(1, 0, r) ** curva
    return env


def _trecho_estavel(x: np.ndarray, f0: float, dur_s: float = 0.28) -> tuple[int, int]:
    """O pedaço vozeado mais forte e de altura mais estável (para virar laço)."""
    w = int(dur_s * FS)
    if x.size <= w + 2:
        return 0, x.size
    env = _envelope(x, 20.0)
    passo = int(0.01 * FS)
    melhor, idx = -np.inf, 0
    per = FS / f0 if f0 > 0 else None
    for i in range(int(0.04 * FS), x.size - w, passo * 2):
        nivel = 20 * np.log10(np.mean(env[i:i + w]) + 1e-9)
        estab = 0.0
        if per:
            # periodicidade: autocorrelação no período esperado
            seg = x[i:i + w]
            p = int(round(per))
            if p < seg.size // 2:
                a, b = seg[:-p], seg[p:]
                estab = float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12))
        nota = nivel + 25 * estab
        if nota > melhor:
            melhor, idx = nota, i
    return idx, idx + w


def _laco(seg: np.ndarray, f0: float, dur_s: float) -> np.ndarray:
    """Estende o pedaço sem emenda audível: grãos de ~4 períodos somados com janela de
    Hann. Leitura e escrita andam o mesmo número inteiro de períodos, então os grãos que
    se sobrepõem chegam em fase; a soma das janelas é dividida no fim (sem ondulação)."""
    n = int(dur_s * FS)
    P = FS / f0 if f0 > 0 else 0.01 * FS
    m = max(2, int(np.ceil(0.015 * FS / P)))          # períodos por passo (passo >= 15 ms)
    H = m * P
    G = int(round(2 * H))
    if seg.size < G + 2:
        seg = np.tile(seg, int(np.ceil((G + 2) / max(seg.size, 1))) + 1)
    jan = np.hanning(G)
    y = np.zeros(n + G + 2)
    w = np.zeros(n + G + 2)
    max_inicio = seg.size - G
    pos, sentido, k = 0.0, 1, 0
    while k * H < n:
        i, o = int(round(pos)), int(round(k * H))
        y[o:o + G] += seg[i:i + G] * jan
        w[o:o + G] += jan
        pos += sentido * H
        if pos > max_inicio or pos < 0:               # chegou no fim: volta (ida e volta)
            sentido = -sentido
            pos = float(np.clip(pos, 0, max_inicio))
            pos = max_inicio - ((max_inicio - pos) // P) * P if sentido < 0 else (pos // P) * P
        k += 1
    w = np.maximum(w, 0.5 * w[G:n].mean() if n > G else 1.0)
    return (y / w)[:n]


def _modular_altura(x: np.ndarray, cents_t: np.ndarray) -> np.ndarray:
    """Lê x com velocidade 2^(cents/1200) (vibrato, deslize)."""
    vel = 2 ** (cents_t / 1200)
    fase = np.cumsum(vel) - vel[0]
    fase = fase[fase < x.size - 1]
    return np.interp(fase, np.arange(x.size), x)


def atomo_instrumento(som: SomX, instrumento: str, analise: dict | None = None,
                      dur_max_s: float = 1.6) -> Atomo:
    if instrumento not in INSTRUMENTOS:
        raise ValueError(f"instrumento desconhecido: {instrumento}")
    x = som.original
    an = analise or analisar(x)
    fam = INSTRUMENTOS[instrumento]["familia"]
    f0 = an.get("f0") or 0.0
    if f0 <= 0:
        f0 = pico_espectral(x[som.ataque:som.ataque + int(0.25 * FS)])
    info = dict(instrumento=instrumento, familia=fam, f0_voz=f0, nota_voz=nome_nota(f0))
    if fam == "corda":
        cfg = {"piano": (45.0, 1.5, 9000.0), "violao": (60.0, 1.0, 5000.0),
               "baixo": (70.0, 0.9, 2200.0)}[instrumento]
        grao, sust, fc = cfg
        a = atomo_afinado(som, grao_ms=grao, f0=f0, sustentacao_s=sust, dur_max_s=dur_max_s)
        y = a.onda
        if instrumento == "piano":   # duas cordas levemente desafinadas (o "coro" do piano)
            b = atomo_afinado(som, grao_ms=grao, f0=f0 * 2 ** (1.5 / 1200), sustentacao_s=sust,
                              dur_max_s=dur_max_s).onda
            m = min(y.size, b.size)
            y = 0.5 * (y[:m] + b[:m])
        y = _lp(y, fc)
        i0 = max(0, som.ataque - int(0.002 * FS))
        info.update(regiao=(i0, i0 + int(grao * 1e-3 * FS)), regiao_rotulo="ataque",
                    descricao=f"o ataque da voz dedilhando uma corda · {sust:.1f} s".replace(".", ","))
    elif fam in ("arco", "sopro", "voz"):
        i0, i1 = _trecho_estavel(x, f0)
        seg = x[i0:i1]
        dur = 0.9
        y = _laco(seg, f0, dur + 0.1)
        t = np.arange(y.size) / FS
        if instrumento == "violino":
            cents = 20 * np.sin(2 * np.pi * 5.6 * t) * np.clip((t - 0.12) / 0.25, 0, 1)
            y = _modular_altura(y, cents)
            y = _realce_agudo(y, 2500, 3.0)
            env = _adsr(y.size, 0.09, 0.16)
            desc = "um pedaço da voz em arco, com vibrato"
        elif instrumento == "flauta":
            cents = 12 * np.sin(2 * np.pi * 5.0 * t) * np.clip((t - 0.15) / 0.3, 0, 1)
            y = _lp(_modular_altura(y, cents), 4.5 * f0)
            rng = np.random.default_rng(3)
            sopro = sosfilt(butter(2, [2000, 8000], "bandpass", fs=FS, output="sos"),
                            rng.standard_normal(y.size))
            y = y / (np.abs(y).max() + 1e-12) + 0.06 * sopro / (np.abs(sopro).max() + 1e-12)
            env = _adsr(y.size, 0.06, 0.12)
            desc = "um pedaço da voz soprado, com ar"
        elif instrumento == "trompete":
            cents = -40 * np.exp(-t / 0.025)                # entra um pouco abaixo e sobe
            y = _modular_altura(y, cents)
            y = y / (np.abs(y).max() + 1e-12)
            y = np.tanh(3.0 * y) / np.tanh(3.0)             # metal: mais harmônicos
            y = _realce_agudo(y, 1500, 4.0)
            env = _adsr(y.size, 0.03, 0.10)
            desc = "um pedaço da voz com brilho de metal"
        else:
            env = _adsr(y.size, 0.04, 0.12)
            desc = "um pedaço da voz, em laço"
        y = y[: env.size] * env[: y.size]
        info.update(regiao=(i0, i1), regiao_rotulo="pedaço", descricao=desc)
    else:  # percussão
        c = atomo_cru(som, 140.0)
        tt = np.arange(c.onda.size) / FS
        y = c.onda * np.exp(-tt / 0.07)
        i0 = max(0, som.ataque - int(0.002 * FS))
        info.update(regiao=(i0, i0 + c.onda.size), regiao_rotulo="batida",
                    descricao="a batida da voz, curta e seca")
    y = np.asarray(y, dtype=np.float64)
    env = _envelope(y, 10.0)
    fim = np.nonzero(env > env.max() * 1e-3)[0][-1] + 1
    y = AU.rampas(y[:fim], 0.001, min(0.04, fim / FS / 4))
    y = y / (np.abs(y).max() + 1e-12)
    if fam == "percussao":
        f_ref, metodo = pico_espectral(y), "pico espectral (1/6 de oitava)"
    else:
        f_ref, metodo = estimar_f0(y, f_lo=max(40.0, f0 / 1.6), f_hi=min(2000.0, f0 * 1.6)), \
            "f0 por autocorrelação"
    return Atomo(instrumento, y, float(f_ref), metodo, info)


def previa_notas(atomo: Atomo, notas_semitons=(0, 4, 7, 12, 7, 4, 0), passo_s: float = 0.32,
                 base_hz: float = 261.63) -> np.ndarray:
    """Uma escala curta tocada só com cópias da nota-base (reamostradas, como no vídeo)."""
    if atomo.info.get("familia") == "percussao":
        notas_semitons, base_hz = (0, 0, 7, 0, 0, 7, 12), atomo.f_ref
    total = int((len(notas_semitons) * passo_s + 1.2) * FS)
    y = np.zeros(total)
    for i, st in enumerate(notas_semitons):
        f = base_hz * 2 ** (st / 12)
        n = max(32, int(round(atomo.onda.size * atomo.f_ref / f)))
        c = resample_fft(atomo.onda, n)[: int(1.2 * FS)]
        c = AU.rampas(c, 0.0, min(0.05, c.size / FS / 4))
        a = int(i * passo_s * FS)
        m = min(c.size, total - a)
        y[a:a + m] += 0.5 * c[:m]
    y = y / (np.abs(y).max() + 1e-12) * 0.8
    return np.stack([y, y], axis=1)
