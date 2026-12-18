"""Cantarolar: reconhecer o instrumento imitado e montar a nota-base no jeito dele.

Só com vozes sintéticas (scripts/gerar_teste.py). Voz de verdade pode errar mais: por isso
o app só escolhe sozinho com confiança e folga, e "só a voz" nunca é escolhida sozinha.
"""
import numpy as np
import pytest
import soundfile as sf

from scripts.gerar_teste import FS, voz_sintetica
from um_som import voz as V
from um_som.atomo import preparar_som

TIPOS = ("violino", "flauta", "trompete", "violao", "piano", "baixo", "bateria", "voz")


@pytest.mark.parametrize("tipo", TIPOS)
def test_reconhece_instrumento(tipo):
    m = V.analisar(voz_sintetica(tipo, 0))
    assert m["reconhecido"] == tipo
    assert abs(sum(m["probabilidades"].values()) - 1) < 1e-6
    # escolhe sozinho só quando é um instrumento e há folga
    assert m["escolhe_sozinho"] == (tipo != "voz")


def test_ruido_de_fundo_nao_faz_escolher_errado():
    rng = np.random.default_rng(7)
    for tipo in TIPOS:
        x = voz_sintetica(tipo, 3)
        x = x + 0.7 * 10 ** (-30 / 20) * rng.standard_normal(x.size)
        m = V.analisar(x)
        assert not (m["escolhe_sozinho"] and m["reconhecido"] != tipo), (tipo, m["reconhecido"])


@pytest.mark.parametrize("tipo", TIPOS)
def test_atomo_na_altura_da_voz(tipo, tmp_path):
    caminho = tmp_path / f"{tipo}.wav"
    sf.write(caminho, voz_sintetica(tipo, 0), FS)
    som = preparar_som(caminho, max_s=8.0)
    an = V.analisar(som.original)
    a = V.atomo_instrumento(som, tipo, an)
    assert np.isfinite(a.onda).all() and abs(np.abs(a.onda).max() - 1) < 1e-6
    assert 0.1 < a.onda.size / FS <= 1.6
    if tipo != "bateria":
        # a nota-base fica na altura cantada (o vídeo e a reconstrução dependem de f_ref)
        assert abs(1200 * np.log2(a.f_ref / an["f0"])) < 30
    a0, a1 = a.info["regiao"]
    assert 0 <= a0 < a1 <= som.original.size
    assert a.info["regiao_rotulo"] in ("ataque", "pedaço", "batida")
    pv = V.previa_notas(a)
    assert pv.ndim == 2 and np.isfinite(pv).all() and np.abs(pv).max() <= 1.0


def test_nomes():
    assert V.nome_som_padrao("violino") == "uma voz imitando um violino"
    assert V.nome_som_padrao("flauta") == "uma voz imitando uma flauta"
    assert V.nome_som_padrao("voz") == "uma voz"
    assert V.nome_nota(440.0) == "lá4"
