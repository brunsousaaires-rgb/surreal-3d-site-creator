"""Publica o app num Space do Hugging Face (Docker, CPU grátis).

    HF_TOKEN=hf_... python scripts/publicar_hf.py [--space usuario/um-som] [--publico]

- HF_TOKEN: token do Hugging Face com permissão de escrita (nunca vai para o git).
- HF_SPACE (ou --space): nome do Space; padrão <seu usuário>/um-som.
- APP_SENHA (opcional): vira um segredo do Space; aí a página pede essa senha.
O Space é criado privado (só você vê, logado no Hugging Face), a não ser com --publico.
Sem HF_TOKEN, não faz nada (sai sem erro), para o workflow do GitHub não falhar.
"""
from __future__ import annotations

import argparse
import os
import shutil
import sys
import tempfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent

# só o que o app precisa para rodar (nada de entrada/, saida/, testes ou áudio)
ARQUIVOS = ["Dockerfile", "requirements-app.txt", "fazer_video.py"]
PASTAS = {"app": "*", "um_som": "*.py", "fontes": "*.ttf"}
SCRIPTS = ["scripts/aquecer.py", "scripts/gerar_teste.py"]

LEIA_ME = """---
title: 1 som
emoji: 🎵
colorFrom: green
colorTo: purple
sdk: docker
app_port: 7860
pinned: false
short_description: Uma música inteira feita com um único som
---

# 1 som

Grave a sua voz imitando um instrumento (ou envie qualquer som), escolha a música e o app
remonta a música só com cópias desse som, num vídeo vertical para o TikTok.

Código e instruções: pasta `musica-de-um-som` do repositório de origem.
"""


def preparar(destino: Path) -> int:
    n = 0
    for nome in ARQUIVOS + SCRIPTS:
        (destino / nome).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(RAIZ / nome, destino / nome)
        n += 1
    for pasta, padrao in PASTAS.items():
        for arq in sorted((RAIZ / pasta).rglob(padrao)):
            if arq.is_dir() or "__pycache__" in arq.parts:
                continue
            alvo = destino / arq.relative_to(RAIZ)
            alvo.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(arq, alvo)
            n += 1
    (destino / "README.md").write_text(LEIA_ME, encoding="utf-8")
    return n + 1


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--space", default=os.environ.get("HF_SPACE", ""), help="usuario/nome do Space")
    p.add_argument("--publico", action="store_true", help="Space público (padrão: privado)")
    p.add_argument("--so-listar", action="store_true", help="só mostra os arquivos que iriam")
    a = p.parse_args(argv)

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        n = preparar(tmp)
        if a.so_listar:
            for arq in sorted(tmp.rglob("*")):
                if arq.is_file():
                    print(arq.relative_to(tmp))
            print(f"{n} arquivos")
            return 0
        token = os.environ.get("HF_TOKEN", "").strip()
        if not token:
            print("HF_TOKEN não definido: nada foi publicado.")
            return 0
        from huggingface_hub import HfApi

        api = HfApi(token=token)
        usuario = api.whoami()["name"]
        space = a.space.strip() or f"{usuario}/um-som"
        if "/" not in space:
            space = f"{usuario}/{space}"
        api.create_repo(space, repo_type="space", space_sdk="docker", private=not a.publico, exist_ok=True)
        senha = os.environ.get("APP_SENHA", "")
        if senha:
            api.add_space_secret(space, "APP_SENHA", senha, description="senha da página do app")
        api.upload_folder(folder_path=tmp, repo_id=space, repo_type="space",
                          commit_message="Atualiza o app 1 som",
                          delete_patterns=["app/**", "um_som/**", "scripts/**", "fontes/**"])
    dono, nome = space.split("/")
    print(f"publicado: https://huggingface.co/spaces/{space}")
    print(f"link direto (depois do build): https://{dono.lower()}-{nome.lower().replace('_', '-')}.hf.space")
    return 0


if __name__ == "__main__":
    sys.exit(main())
