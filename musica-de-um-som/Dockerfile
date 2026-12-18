# O app "1 som" (Hugging Face Spaces, Docker, porta 7860).
# Ubuntu: ffmpeg (com libx264) e Python vêm do mesmo lugar.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv ffmpeg libsndfile1 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# o Hugging Face roda o contêiner com o usuário 1000
RUN (userdel -r ubuntu 2>/dev/null || true) && useradd -m -u 1000 user
USER user
ENV HOME=/home/user
WORKDIR /home/user/app

# Python 3.13 (o Ubuntu 24.04 traz o 3.12 e o librosa 1.1 pede 3.13), instalado pelo uv
ENV UV_PYTHON_INSTALL_DIR=/home/user/.python UV_NO_CACHE=1
RUN python3 -m venv /home/user/.uv && /home/user/.uv/bin/pip install uv==0.14.0 \
 && /home/user/.uv/bin/uv venv --python 3.13 /home/user/venv
ENV VIRTUAL_ENV=/home/user/venv PATH=/home/user/venv/bin:$PATH

COPY --chown=user requirements-app.txt .
RUN /home/user/.uv/bin/uv pip install -r requirements-app.txt

COPY --chown=user . .
# compila os núcleos numba uma vez aqui (o primeiro vídeo fica mais rápido)
ENV NUMBA_CACHE_DIR=/home/user/.numba DADOS=/home/user/dados
RUN python scripts/aquecer.py

EXPOSE 7860
CMD ["uvicorn", "app.servidor:app", "--host", "0.0.0.0", "--port", "7860", "--proxy-headers", "--forwarded-allow-ips", "*"]
