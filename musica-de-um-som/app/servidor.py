"""O app: página para celular + API. Um vídeo por vez (fila); cada vídeo roda num
processo separado (app/trabalho.py).

    uvicorn app.servidor:app --host 0.0.0.0 --port 7860

Variáveis de ambiente (todas opcionais):
    DADOS       pasta dos envios e dos vídeos (padrão: ./dados)
    APP_SENHA   se definida, a página pede essa senha antes de usar o app
    GUARDAR_H   horas que os vídeos ficam guardados (padrão: 72)
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import queue
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

from app.trabalho import QUALIDADES, escrever_estado  # noqa: E402
from um_som import audio as AU  # noqa: E402
from um_som import voz as V  # noqa: E402
from um_som.config import FS  # noqa: E402

DADOS = Path(os.environ.get("DADOS", RAIZ / "dados")).resolve()
SENHA = os.environ.get("APP_SENHA", "")
GUARDAR_H = float(os.environ.get("GUARDAR_H", "72"))
WEB = Path(__file__).resolve().parent / "web"

MAX_SOM_MB, MAX_MUSICA_MB = 25, 80
MAX_SOM_S, MAX_MUSICA_S = 30.0, 6 * 60.0
MAX_FILA = 6
EXTENSOES = {".wav", ".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".webm", ".flac", ".mp4", ".3gp",
             ".caf", ".amr", ".mov", ".weba"}
ID = re.compile(r"^[a-f0-9]{12}$")



@asynccontextmanager
async def _ciclo(_app):
    for tipo in ("sons", "trabalhos"):
        (DADOS / tipo).mkdir(parents=True, exist_ok=True)
    _retomar()
    threading.Thread(target=_aquecer, daemon=True).start()
    threading.Thread(target=_manutencao, daemon=True).start()
    yield


app = FastAPI(title="Música de um som", docs_url=None, redoc_url=None, openapi_url=None, lifespan=_ciclo)


# =============================================================================
# senha (opcional): cookie assinado
# =============================================================================
_CHAVE = hashlib.sha256(("um-som:" + SENHA).encode()).digest()
COOKIE = "um_som"


def _ficha() -> str:
    return hmac.new(_CHAVE, b"ok", hashlib.sha256).hexdigest()


@app.middleware("http")
async def _porteiro(request: Request, chamar):
    livre = request.url.path in ("/", "/saude", "/api/entrar", "/api/sessao") \
        or not request.url.path.startswith("/api/")
    if SENHA and not livre and not _autenticado(request):
        return JSONResponse({"erro": "senha", "detalhe": "digite a senha do app"}, status_code=401)
    resp = await chamar(request)
    resp.headers.setdefault("Cache-Control", "no-store")
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    return resp


def _autenticado(request: Request) -> bool:
    return not SENHA or hmac.compare_digest(request.cookies.get(COOKIE, ""), _ficha())


@app.post("/api/entrar")
async def entrar(senha: str = Form("")):
    if not SENHA:
        return {"ok": True}
    if not hmac.compare_digest(senha.encode(), SENHA.encode()):
        raise HTTPException(401, "senha errada")
    r = JSONResponse({"ok": True})
    https = os.environ.get("SPACE_ID") is not None      # no Hugging Face a página pode vir num iframe
    r.set_cookie(COOKIE, _ficha(), max_age=60 * 86400, httponly=True,
                 samesite="none" if https else "lax", secure=https)
    return r


@app.get("/api/sessao")
async def sessao(request: Request):
    return {"senha": bool(SENHA), "entrou": _autenticado(request), "qualidades": list(QUALIDADES),
            "instrumentos": [
        {"id": k, "rotulo": v["rotulo"], "nome": v["nome"]} for k, v in V.INSTRUMENTOS.items()],
        "limites": {"som_s": MAX_SOM_S, "musica_s": MAX_MUSICA_S, "som_mb": MAX_SOM_MB,
                    "musica_mb": MAX_MUSICA_MB}}


@app.get("/saude")
async def saude():
    return {"ok": True, "fila": FILA.tamanho(), "rodando": FILA.atual}


# =============================================================================
# arquivos enviados
# =============================================================================
def _novo_id() -> str:
    return secrets.token_hex(6)


def _pasta(tipo: str, ident: str) -> Path:
    if not ID.match(ident or ""):
        raise HTTPException(404, "não encontrado")
    p = DADOS / tipo / ident
    if not p.is_dir():
        raise HTTPException(404, "não encontrado (os arquivos ficam guardados por "
                                 f"{GUARDAR_H:.0f} h)")
    return p


async def _salvar_envio(arq: UploadFile, destino_sem_ext: Path, max_mb: float) -> Path:
    ext = Path(arq.filename or "").suffix.lower()
    if ext not in EXTENSOES:
        tipo = (arq.content_type or "").split(";")[0]
        ext = {"audio/webm": ".webm", "audio/mp4": ".m4a", "audio/ogg": ".ogg", "audio/mpeg": ".mp3",
               "audio/wav": ".wav", "audio/x-wav": ".wav", "video/mp4": ".mp4",
               "audio/aac": ".aac", "audio/flac": ".flac"}.get(tipo, "")
    if not ext:
        raise HTTPException(400, "formato de áudio não reconhecido")
    destino = destino_sem_ext.with_suffix(ext)
    total, limite = 0, int(max_mb * 1024 * 1024)
    with open(destino, "wb") as f:
        while bloco := await arq.read(1 << 20):
            total += len(bloco)
            if total > limite:
                f.close()
                destino.unlink(missing_ok=True)
                raise HTTPException(413, f"arquivo grande demais (máximo {max_mb:.0f} MB)")
            f.write(bloco)
    if total == 0:
        destino.unlink(missing_ok=True)
        raise HTTPException(400, "arquivo vazio")
    return destino


def _duracao(caminho: Path) -> float:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of",
                        "default=nw=1:nk=1", str(caminho)], capture_output=True, text=True, timeout=60)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return float("nan")


def _json(obj) -> object:
    """numpy -> tipos do JSON."""
    if isinstance(obj, dict):
        return {k: _json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_json(v) for v in obj]
    if isinstance(obj, (np.floating, float)):
        return None if not np.isfinite(obj) else round(float(obj), 4)
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, np.bool_):
        return bool(obj)
    return obj


# =============================================================================
# o som (gravado ou enviado): análise da voz e prévia da nota-base
# =============================================================================
def _preparar_som(pasta: Path, bruto: Path) -> dict:
    from um_som.atomo import preparar_som

    try:
        x = AU.carregar(bruto, 1)[:, 0]
    except Exception as ex:  # noqa: BLE001
        raise HTTPException(400, "não consegui abrir esse áudio") from ex
    dur = x.size / FS
    if dur < 0.15:
        raise HTTPException(400, "gravação curta demais")
    x = x[: int(MAX_SOM_S * FS)]
    AU.salvar(pasta / "som.wav", x)
    try:
        som = preparar_som(pasta / "som.wav", max_s=8.0)
    except ValueError as ex:
        raise HTTPException(400, "não ouvi nada: chegue mais perto do microfone") from ex
    an = V.analisar(som.original)
    an = {k: an[k] for k in ("f0", "nota", "fracao_vozeada", "vibrato_cents", "vibrato_hz", "ataque_ms",
                             "queda_db", "dur_nota_s", "batidas_por_s", "probabilidades", "reconhecido",
                             "confianca", "escolhe_sozinho")}
    an = _json(an)
    info = {"id": pasta.name, "duracao_s": round(dur, 2), "duracao_util_s": round(som.duracao_s, 2),
            "analise": an}
    (pasta / "som.json").write_text(json.dumps(info, ensure_ascii=False))
    return info


@app.post("/api/som")
async def enviar_som(arquivo: UploadFile = File(...)):
    pasta = DADOS / "sons" / _novo_id()
    pasta.mkdir(parents=True)
    try:
        bruto = await _salvar_envio(arquivo, pasta / "bruto", MAX_SOM_MB)
        return await run_in_threadpool(_preparar_som, pasta, bruto)
    except BaseException:
        shutil.rmtree(pasta, ignore_errors=True)
        raise


def _instrumento_valido(inst: str, analise: dict | None = None) -> str:
    if inst == "auto":
        a = analise or {}
        return a.get("reconhecido", "voz") if a.get("escolhe_sozinho") else "voz"
    if inst and inst not in V.INSTRUMENTOS and inst != "classico":
        raise HTTPException(400, "instrumento desconhecido")
    return inst


def _previa(pasta: Path, inst: str) -> Path:
    from um_som.atomo import atomo_afinado, preparar_som

    destino = pasta / f"previa_{inst}.wav"
    if destino.exists():
        return destino
    if inst == "classico":
        a = atomo_afinado(preparar_som(pasta / "som.wav"))
    else:
        som = preparar_som(pasta / "som.wav", max_s=8.0)
        a = V.atomo_instrumento(som, inst)
    y = V.previa_notas(a)
    tmp = destino.with_suffix(".tmp.wav")
    import soundfile as sf

    sf.write(tmp, y, FS, subtype="PCM_16")
    os.replace(tmp, destino)
    return destino


@app.get("/api/som/{sid}/previa/{inst}.wav")
async def previa(sid: str, inst: str):
    pasta = _pasta("sons", sid)
    info = json.loads((pasta / "som.json").read_text())
    inst = _instrumento_valido(inst, info["analise"]) or "classico"
    arq = await run_in_threadpool(_previa, pasta, inst)
    return FileResponse(arq, media_type="audio/wav")


# =============================================================================
# a fila: um vídeo por vez
# =============================================================================
class Fila:
    def __init__(self):
        self.q: queue.Queue[str] = queue.Queue()
        self.ordem: list[str] = []
        self.atual: str | None = None
        self.proc: subprocess.Popen | None = None
        self.trava = threading.Lock()
        threading.Thread(target=self._laco, daemon=True, name="fila").start()

    def tamanho(self) -> int:
        with self.trava:
            return len(self.ordem)

    def posicao(self, tid: str) -> int | None:
        with self.trava:
            return self.ordem.index(tid) + 1 if tid in self.ordem else None

    def por(self, tid: str) -> None:
        with self.trava:
            self.ordem.append(tid)
        self.q.put(tid)

    def cancelar(self, tid: str) -> bool:
        with self.trava:
            if tid in self.ordem:
                self.ordem.remove(tid)
                return True
            if self.atual == tid and self.proc is not None:
                self.proc.terminate()
                return True
        return False

    def _laco(self) -> None:
        while True:
            tid = self.q.get()
            with self.trava:
                if tid not in self.ordem:          # cancelado enquanto esperava
                    continue
                self.ordem.remove(tid)
                self.atual = tid
            pasta = DADOS / "trabalhos" / tid
            try:
                with open(pasta / "log.txt", "ab") as log:
                    env = dict(os.environ, PYTHONUNBUFFERED="1")
                    self.proc = subprocess.Popen([sys.executable, "-m", "app.trabalho", str(pasta)],
                                                 cwd=RAIZ, stdout=log, stderr=subprocess.STDOUT, env=env)
                    cod = self.proc.wait()
                est = json.loads((pasta / "estado.json").read_text())
                if cod != 0 and est.get("status") != "erro":
                    msg = "cancelado" if cod < 0 else "o processo parou no meio (falta de memória?)"
                    escrever_estado(pasta, status="erro" if cod > 0 else "cancelado", erro=msg,
                                    fim=time.time())
            except Exception as ex:  # noqa: BLE001
                escrever_estado(pasta, status="erro", erro=f"falha ao rodar: {ex}", fim=time.time())
            finally:
                with self.trava:
                    self.atual, self.proc = None, None


FILA = Fila()


@app.post("/api/trabalhos")
async def criar_trabalho(som_id: str = Form(...), musica: UploadFile = File(...),
                         inicio_s: float = Form(0.0), duracao_s: float = Form(8.0),
                         perfil: str = Form(""), nome_som: str = Form(""), titulo: str = Form(""),
                         instrumento: str = Form(""), qualidade: str = Form("rapida")):
    pasta_som = _pasta("sons", som_id)
    info_som = json.loads((pasta_som / "som.json").read_text())
    if qualidade not in QUALIDADES:
        raise HTTPException(400, "qualidade desconhecida")
    if not 3.0 <= duracao_s <= 12.0:
        raise HTTPException(400, "o trecho deve ter entre 3 e 12 s")
    inst = _instrumento_valido(instrumento.strip(), info_som["analise"])
    if inst == "classico":
        inst = ""
    if FILA.tamanho() >= MAX_FILA:
        raise HTTPException(429, "a fila está cheia: espere um vídeo terminar")
    perfil = re.sub(r"[^\w.]", "", perfil.strip().lstrip("@"))[:30]
    perfil = "@" + perfil if perfil else ""
    nome_som = re.sub(r"\s+", " ", nome_som).strip()[:60]
    titulo = re.sub(r"\s+", " ", titulo).strip()[:60]

    tid = _novo_id()
    pasta = DADOS / "trabalhos" / tid
    (pasta / "entrada").mkdir(parents=True)
    try:
        arq_musica = await _salvar_envio(musica, pasta / "entrada" / "musica", MAX_MUSICA_MB)
        dur = await run_in_threadpool(_duracao, arq_musica)
        if not np.isfinite(dur) or dur <= 0:
            raise HTTPException(400, "não consegui abrir a música")
        if dur > MAX_MUSICA_S + 1:
            raise HTTPException(400, f"música longa demais ({dur / 60:.1f} min; máximo "
                                     f"{MAX_MUSICA_S / 60:.0f} min)")
        if inicio_s < 0 or inicio_s + 1.0 > dur:
            raise HTTPException(400, "o início do trecho passa do fim da música")
        som = pasta / "entrada" / "som.wav"
        shutil.copyfile(pasta_som / "som.wav", som)
    except BaseException:
        shutil.rmtree(pasta, ignore_errors=True)
        raise
    params = dict(som=str(som), musica=str(arq_musica), inicio_s=float(inicio_s),
                  duracao_s=float(min(duracao_s, dur - inicio_s)), perfil=perfil, nome_som=nome_som,
                  titulo=titulo, instrumento=inst, qualidade=qualidade, musica_s=dur, som_id=som_id)
    (pasta / "params.json").write_text(json.dumps(params, ensure_ascii=False))
    escrever_estado(pasta, id=tid, status="fila", progresso=0.0, texto="na fila", criado=time.time(),
                    qualidade=qualidade, instrumento=inst, titulo=titulo, musica_s=dur)
    FILA.por(tid)
    return _estado(tid)


def _estado(tid: str) -> dict:
    pasta = _pasta("trabalhos", tid)
    try:
        est = json.loads((pasta / "estado.json").read_text())
    except (OSError, ValueError):
        est = {"status": "fila"}
    est.pop("detalhe", None)
    est["id"] = tid
    if est.get("status") == "fila":
        est["posicao"] = FILA.posicao(tid)
    if est.get("status") == "pronto":
        est["arquivos"] = {k: f"/api/trabalhos/{tid}/{k}" for k, n in ARQUIVOS.items()
                           if (pasta / "saida" / n).exists()}
    return est


ARQUIVOS = {"video.mp4": "video.mp4", "musica.wav": "reconstrucao_musica_inteira.wav",
            "trecho.wav": "passada_todas.wav"}


@app.get("/api/trabalhos/{tid}")
async def estado(tid: str):
    return _estado(tid)


@app.get("/api/trabalhos")
async def lista():
    pasta = DADOS / "trabalhos"
    ids = sorted((p for p in pasta.iterdir() if ID.match(p.name)), key=lambda p: p.stat().st_mtime,
                 reverse=True) if pasta.is_dir() else []
    return [_estado(p.name) for p in ids[:30]]


@app.delete("/api/trabalhos/{tid}")
async def cancelar(tid: str):
    pasta = _pasta("trabalhos", tid)
    if FILA.cancelar(tid):
        escrever_estado(pasta, status="cancelado", texto="cancelado", fim=time.time())
    return _estado(tid)


@app.get("/api/trabalhos/{tid}/{nome}")
async def arquivo(tid: str, nome: str):
    pasta = _pasta("trabalhos", tid)
    if nome not in ARQUIVOS:
        raise HTTPException(404, "não encontrado")
    arq = pasta / "saida" / ARQUIVOS[nome]
    if not arq.exists():
        raise HTTPException(404, "ainda não ficou pronto")
    tipo = "video/mp4" if nome.endswith(".mp4") else "audio/wav"
    return FileResponse(arq, media_type=tipo, filename=f"um-som-{tid}{Path(nome).suffix}",
                        content_disposition_type="inline")


# =============================================================================
# página, limpeza e retomada
# =============================================================================
@app.get("/")
async def pagina():
    return FileResponse(WEB / "index.html", media_type="text/html; charset=utf-8")


app.mount("/web", StaticFiles(directory=WEB), name="web")
app.mount("/fontes", StaticFiles(directory=RAIZ / "fontes"), name="fontes")


def _limpar() -> None:
    limite = time.time() - GUARDAR_H * 3600
    for tipo in ("sons", "trabalhos"):
        base = DADOS / tipo
        if not base.is_dir():
            continue
        for p in base.iterdir():
            if ID.match(p.name) and p.stat().st_mtime < limite and p.name != FILA.atual:
                shutil.rmtree(p, ignore_errors=True)


def _retomar() -> None:
    """Depois de reiniciar: o que estava na fila ou rodando volta para a fila."""
    base = DADOS / "trabalhos"
    if not base.is_dir():
        return
    pend = []
    for p in base.iterdir():
        try:
            est = json.loads((p / "estado.json").read_text())
        except (OSError, ValueError):
            continue
        if est.get("status") in ("fila", "rodando"):
            pend.append((est.get("criado", 0), p))
    for _, p in sorted(pend):
        escrever_estado(p, status="fila", texto="na fila (retomado)")
        FILA.por(p.name)


def _aquecer() -> None:
    """A primeira análise compila o pYIN (numba): faz isso antes de alguém gravar."""
    t = np.arange(int(0.6 * FS)) / FS
    try:
        V.analisar(0.5 * np.sin(2 * np.pi * 220 * t) * np.minimum(1, t / 0.05))
    except Exception:  # noqa: BLE001
        pass


def _manutencao() -> None:
    while True:
        try:
            _limpar()
        except Exception:  # noqa: BLE001
            pass
        time.sleep(3600)

