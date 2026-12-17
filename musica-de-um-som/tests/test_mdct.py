import numpy as np

from um_som import mdct as M


def _base_direta(n):
    """Matriz da MDCT pela definição, para conferir a versão rápida."""
    w = M.janela_seno(n)
    m = np.arange(2 * n)[:, None]
    k = np.arange(n)[None, :]
    return np.sqrt(2.0 / n) * w[:, None] * np.cos(np.pi / n * (m + 0.5 + n / 2) * (k + 0.5))


def test_mdct_bate_com_definicao():
    n = 16
    rng = np.random.default_rng(0)
    x = rng.standard_normal(10 * n)
    X = M.mdct(x, n)
    pad = np.zeros((X.shape[0] + 1) * n)
    pad[n:n + x.size] = x
    B = _base_direta(n)
    for t in range(X.shape[0]):
        np.testing.assert_allclose(X[t], pad[t * n:t * n + 2 * n] @ B, atol=1e-10)


def test_reconstrucao_perfeita_passada_todas():
    """Teste obrigatório: a passada "todas" reconstrói com SNR > 60 dB."""
    rng = np.random.default_rng(1)
    x = rng.standard_normal(48000 * 3 + 123) * 0.3
    X = M.mdct(x)
    y = M.imdct(M.passada(X, 0), x.size)
    assert M.snr_db(x, y) > 60


def test_ortonormal_energia():
    rng = np.random.default_rng(2)
    x = rng.standard_normal(2048 * 20)
    X = M.mdct(x)
    # Parseval vale para a base TDAC completa
    np.testing.assert_allclose(np.sum(X ** 2), np.sum(x ** 2), rtol=1e-9)


def test_frequencias_do_viral():
    f = M.frequencias()
    for k, hz in [(29, 345.7), (24, 287.1), (119, 1400.4), (33, 392.6), (30, 357.4), (133, 1564.5)]:
        assert abs(f[k] - hz) < 0.06


def test_topk_conta():
    rng = np.random.default_rng(3)
    X = rng.standard_normal((50, 2048))
    for k in (1, 6, 32):
        assert np.count_nonzero(M.passada(X, k)) == 50 * k
