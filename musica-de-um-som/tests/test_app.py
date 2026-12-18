"""API do app: envio do som, reconhecimento, prévia, validações e caminhos protegidos.
(O vídeo inteiro é testado em tests/test_video.py e no teste de ponta a ponta.)"""
import importlib
import io

import numpy as np
import pytest
import soundfile as sf

from scripts.gerar_teste import FS, voz_sintetica


@pytest.fixture()
def cliente(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    monkeypatch.setenv("DADOS", str(tmp_path / "dados"))
    monkeypatch.delenv("APP_SENHA", raising=False)
    import app.servidor as S

    S = importlib.reload(S)
    with TestClient(S.app) as c:
        yield c, S


def _wav(x):
    b = io.BytesIO()
    sf.write(b, x, FS, format="WAV", subtype="PCM_16")
    return b.getvalue()


def test_som_reconhece_e_previa(cliente):
    c, _ = cliente
    r = c.post("/api/som", files={"arquivo": ("voz.wav", _wav(voz_sintetica("flauta", 0)), "audio/wav")})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["analise"]["reconhecido"] == "flauta" and d["analise"]["escolhe_sozinho"]
    for inst in ("auto", "piano", "classico"):
        p = c.get(f"/api/som/{d['id']}/previa/{inst}.wav")
        assert p.status_code == 200 and p.headers["content-type"] == "audio/wav"
        y, fs = sf.read(io.BytesIO(p.content))
        assert fs == FS and y.shape[1] == 2 and np.abs(y).max() > 0.1
    assert c.get(f"/api/som/{d['id']}/previa/guitarra.wav").status_code == 400


def test_validacoes(cliente):
    c, _ = cliente
    assert c.post("/api/som", files={"arquivo": ("x.txt", b"oi", "text/plain")}).status_code == 400
    silencio = _wav(np.zeros(FS))
    r = c.post("/api/som", files={"arquivo": ("s.wav", silencio, "audio/wav")})
    assert r.status_code == 400 and "microfone" in r.json()["detail"]
    for url in ("/api/som/../../etc/previa/auto.wav", "/api/som/zzzzzzzzzzzz/previa/auto.wav",
                "/api/trabalhos/abc", "/api/trabalhos/000000000000/video.mp4"):
        assert c.get(url).status_code == 404


def test_trabalho_valida_antes_da_fila(cliente, tmp_path):
    c, S = cliente
    r = c.post("/api/som", files={"arquivo": ("voz.wav", _wav(voz_sintetica("violino", 0)), "audio/wav")})
    sid = r.json()["id"]
    t = np.arange(5 * FS) / FS
    musica = _wav(np.stack([0.2 * np.sin(2 * np.pi * 220 * t)] * 2, 1))
    base = dict(som_id=sid, inicio_s="0", duracao_s="8", instrumento="auto", qualidade="rapida")
    ruim = [dict(base, qualidade="4k"), dict(base, duracao_s="30"), dict(base, inicio_s="9"),
            dict(base, instrumento="guitarra")]
    for dados in ruim:
        r = c.post("/api/trabalhos", data=dados, files={"musica": ("m.wav", musica, "audio/wav")})
        assert r.status_code == 400, (dados, r.text)
    assert S.FILA.tamanho() == 0 and not any((S.DADOS / "trabalhos").iterdir())


def test_senha(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    monkeypatch.setenv("DADOS", str(tmp_path / "dados"))
    monkeypatch.setenv("APP_SENHA", "abacaxi")
    import app.servidor as S

    S = importlib.reload(S)
    with TestClient(S.app) as c:
        s = c.get("/api/sessao").json()
        assert s["senha"] and not s["entrou"]
        assert c.get("/api/trabalhos").status_code == 401
        assert c.post("/api/entrar", data={"senha": "errada"}).status_code == 401
        assert c.post("/api/entrar", data={"senha": "abacaxi"}).status_code == 200
        assert c.get("/api/trabalhos").status_code == 200
    monkeypatch.delenv("APP_SENHA")
    importlib.reload(S)
