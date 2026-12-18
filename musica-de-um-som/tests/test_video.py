"""Teste de fumaça do vídeo: todas as cenas desenham, o áudio tem a duração dos quadros
e o contact sheet sai, numa resolução pequena e com uma música sintética curta."""
import numpy as np

from scripts.gerar_teste import porta_sintetica
from um_som import audio as AU
from um_som.config import FS
from um_som.pipeline import Entrada, calcular, etapa_contato, montar_cenas
from um_som.video import render as Rn
from um_som.video import tela as T


def _musica(seg=5.0):
    t = np.arange(int(seg * FS)) / FS
    x = np.zeros_like(t)
    for i, f in enumerate((220.0, 277.2, 329.6, 440.0)):
        env = np.clip(np.sin(np.pi * (t - i * 0.9) / 1.6), 0, None) * (t > i * 0.9)
        x += 0.2 * env * np.sin(2 * np.pi * f * t)
    return np.stack([x, 0.8 * x], 1)


def test_cenas_audio_e_contato(tmp_path):
    som, mus = tmp_path / "som.wav", tmp_path / "musica.wav"
    AU.salvar(som, porta_sintetica())
    AU.salvar(mus, _musica())
    e = Entrada(som, mus, 1.0, 3.0, "@teste", tmp_path / "saida", "uma batida")
    d = calcular(e)
    assert d.passadas[0]["t_inicio"].size > 0 and d.musica_reg["t_inicio"].size > 0
    tl = T.Tela(216)
    cenas = montar_cenas(d, e, tl)
    assert [c.numero for c in cenas] == list(range(8))
    for c in cenas:
        c.preparar()
        for t in (0.0, c.duracao / 2, c.duracao - 0.02):
            f = c.desenhar(t)
            assert f.shape == (tl.H, tl.W, 3) and np.isfinite(f).all()
    a = Rn.montar_audio(cenas, 30)
    assert abs(a.shape[0] / FS - sum(c.n_quadros(30) for c in cenas) / 30) < 1e-3
    assert np.isfinite(a).all() and np.abs(a).max() > 0
    # segunda vez: os registros vêm do cache (atoms.npz)
    folha = etapa_contato(e, largura=216)
    assert folha.exists()
