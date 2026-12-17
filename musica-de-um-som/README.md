# Uma música inteira feita com um único som

Programa em Python que reconstrói uma música usando só cópias de um som curto (o SOM X) e gera
um vídeo vertical para TikTok mostrando a construção passo a passo.

> Em construção — etapa 1 (Motor A, MDCT) pronta. README completo na etapa 5.

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python scripts/gerar_teste.py            # material de teste em entrada/
python -m pytest -q tests                # inclui o teste SNR > 60 dB da MDCT
python fazer_video.py --som entrada/teste_porta.wav --musica entrada/teste_brahms.ogg \
    --inicio 0:00 --duracao 10 --perfil @teste --etapa motor-a
```

Fontes em `fontes/` (Google Fonts, licença OFL): Instrument Serif, Poppins, IBM Plex Mono.
