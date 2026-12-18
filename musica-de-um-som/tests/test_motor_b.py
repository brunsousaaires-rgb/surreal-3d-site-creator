import numpy as np

from scripts.gerar_teste import porta_sintetica
from um_som import audio as AU
from um_som.atomo import atomo_afinado, atomo_cru, preparar_som
from um_som.config import FS
from um_som.motor_b import Dicionario, Espectro, MotorB, NMFD, matching_pursuit, sintetizar_registros


def _som(tmp_path):
    p = tmp_path / "porta.wav"
    AU.salvar(p, porta_sintetica())
    return preparar_som(p)


def test_atomos_e_dicionario(tmp_path):
    som = _som(tmp_path)
    cru, af = atomo_cru(som), atomo_afinado(som, f0=220.0)
    assert abs(cru.onda.size / FS - 0.08) < 0.002
    # a corda de Karplus-Strong sai afinada (erro < 5 cents)
    assert abs(1200 * np.log2(af.f_ref / af.info["f0_projeto"])) < 5
    d = Dicionario(af)
    assert len(d) == 395                                   # 1/4 de semitom de 40 Hz a 12 kHz
    passos = 1200 * np.log2(d.freqs[1:] / d.freqs[:-1])
    assert np.all(np.abs(passos - 25) < 1.0)          # altura exata (< 1 cent)
    assert np.allclose([np.abs(c).max() for c in d.copias], 1.0, atol=1e-5)


def test_nmfd_reduz_divergencia_e_respeita_polifonia(tmp_path):
    som = _som(tmp_path)
    d = Dicionario(atomo_afinado(som))
    esp = Espectro(hop=2048)
    m = NMFD(d, esp)
    rng = np.random.default_rng(0)
    # alvo feito do próprio dicionário: 3 notas
    x = np.zeros(FS * 2)
    for k, p in ((120, 1000), (160, 30000), (200, 60000)):
        c = d.copias[k]
        x[p:p + c.size] += c[: x.size - p] * rng.uniform(0.3, 1.0)
    V = esp.mag(x)
    H5 = m.ajustar(V, n_iter=5)
    H80 = m.ajustar(V, n_iter=80)
    assert m.divergencia(V, H80) < m.divergencia(V, H5)
    H = m.ajustar(V, K_poli=2, n_iter=40)
    assert np.all(np.count_nonzero(H, axis=0) <= 2)


def test_registros_reproduzem_o_audio(tmp_path):
    som = _som(tmp_path)
    rng = np.random.default_rng(1)
    alvo = rng.standard_normal((FS, 2)) * 0.1
    for metodo in ("nmf", "mp"):
        B = MotorB(alvo, atomo_cru(som), hop=2048, n_iter=20, metodo=metodo, k_mp_todas=4,
                   verbose=False)
        P = B.passadas(ks=(1, 0))
        for k, reg in P.items():
            y = B.sintetizar(reg)
            z = sintetizar_registros(reg, B.dic, alvo.shape[0])
            assert np.allclose(y, z)
            if k == 1:  # no máximo 1 cópia por fatia e canal
                chave = reg["canal"].astype(int) * 100000 + reg["quadro"].astype(int)
                assert np.unique(chave).size == chave.size


def test_matching_pursuit_diminui_residuo(tmp_path):
    som = _som(tmp_path)
    d = Dicionario(atomo_afinado(som))
    x = np.zeros((FS, 1))
    x[2000:2000 + d.copias[150].size, 0] += 0.5 * d.copias[150][: FS - 2000]
    mp = matching_pursuit(x, d, 2048, K_max=3, verbose=False)
    assert mp["ganho"].size > 0
    from um_som.motor_b import registros_mp

    for K in (1, 3):
        reg = registros_mp(mp, d, 2048, K)
        y = sintetizar_registros(reg, d, FS, canais=1)
        assert np.sum((x - y) ** 2) < 0.2 * np.sum(x ** 2)


def test_mp_escada_e_blocos(tmp_path):
    """A escada de escolhas preserva as primeiras passadas, e os blocos dão o mesmo
    resultado que o processamento de uma vez (rodadas por fora, blocos por dentro)."""
    from um_som.motor_b import _agenda, registros_mp

    assert _agenda(((6, 1), (32, 2), (64, 4)), 64) == [1] * 6 + [2] * 13 + [4] * 8
    assert sum(_agenda(4, 30)) == 30
    som = _som(tmp_path)
    d = Dicionario(atomo_afinado(som), f_min=80.0, f_max=2000.0, por_oitava=12)
    rng = np.random.default_rng(1)
    x = np.zeros((3 * FS, 1))
    for _ in range(12):
        k, p = rng.integers(len(d)), rng.integers(0, 2 * FS)
        c = d.copias[k][: 3 * FS - p]
        x[p:p + c.size, 0] += rng.uniform(0.2, 0.6) * c
    ref = matching_pursuit(x, d, 1024, K_max=4, verbose=False, M=1)
    esc = matching_pursuit(x, d, 1024, K_max=4, verbose=False, M=((1, 1), (4, 3)))
    blo = matching_pursuit(x, d, 1024, K_max=4, verbose=False, M=1, bloco_s=0.5)
    for a, b in ((ref, esc),):
        s0, s1 = a["rodada"] < 1, b["rodada"] < 1
        assert np.array_equal(a["atomo"][s0], b["atomo"][s1])
        assert np.allclose(a["ganho"][s0], b["ganho"][s1])
    erro = {}
    for nome, mp in (("ref", ref), ("esc", esc), ("blo", blo)):
        y = sintetizar_registros(registros_mp(mp, d, 1024, 4), d, x.shape[0], canais=1)
        erro[nome] = np.sum((x - y) ** 2) / np.sum(x ** 2)
    assert erro["ref"] < 0.3 and erro["esc"] < 0.35
    assert abs(erro["blo"] - erro["ref"]) < 0.05
