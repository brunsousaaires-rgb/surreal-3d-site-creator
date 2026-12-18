# Uma música inteira feita com um único som

Programa em Python que reconstrói uma música usando só cópias de um som curto (o SOM X) e gera
um vídeo vertical para TikTok mostrando a construção passo a passo.

> Em construção — etapas 1 a 4 prontas (Motor A, Motor B, vídeo, cantarolar e o app). README completo na etapa 5.

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python scripts/gerar_teste.py            # material de teste em entrada/
python -m pytest -q tests                # inclui o teste SNR > 60 dB da MDCT
python fazer_video.py --som entrada/teste_porta.wav --musica entrada/teste_brahms.ogg \
    --inicio 0:00 --duracao 10 --perfil @teste --etapa motor-a
# Motor B: 3 variações (cru, afinado, afinado denso) x 2 métodos (NMF e matching pursuit)
python fazer_video.py --som entrada/teste_porta.wav --musica entrada/teste_brahms.ogg \
    --inicio 0:00 --duracao 10 --etapa variacoes
```

Etapa 3 e 4 (vídeo): o Motor B na configuração aprovada (variação 3) monta o trecho
(passadas 1, 6, 32 e todas = 64 por fatia) e a música inteira (32 por fatia); os registros ficam
em `saida/atoms.npz` e são reaproveitados enquanto os arquivos e o trecho não mudarem.

```bash
python fazer_video.py --som entrada/teste_porta.wav --musica entrada/teste_brahms.ogg \
    --inicio 0:00 --duracao 10 --perfil @teste --nome-som "um barulho de porta" --etapa contato
python fazer_video.py ... --etapa video     # saida/video_final.mp4 (1080x1920, 60 fps)
```

Saída da etapa 2 em `saida/variacoes/`: `variacao_*.wav` (método vencedor nas métricas),
`comparacao/` (o outro método), `metricas.txt`, e por variação/método um wav por passada e o
`atoms.npz` com uma linha por cópia.

Contra a "chuva" (chiado agudo dos ataques das cópias reamostradas para cima), duas medidas,
ligadas por padrão: cada cópia passa pelo filtro passa-baixa de um sampler que acompanha a tecla
(corte em 8x a altura, no máximo 12 kHz, igual para todas) e o matching pursuit escolhe as cópias
com o erro ponderado pelo espectro médio da música (como nos codecs), sem mexer na síntese.
O experimento que levou a isso está em `scripts/experimento_chuva.py`.

Fontes em `fontes/` (Google Fonts, licença OFL): Instrument Serif, Poppins, IBM Plex Mono.

## Cantarolar (voz imitando um instrumento)

Grave a sua voz imitando um instrumento: o app mede a altura (pYIN), o vibrato, o ataque, a queda,
o brilho dos harmônicos e o ar da gravação, e dá uma probabilidade para cada instrumento (piano,
violão, baixo, violino, flauta, trompete, bateria ou só a voz). Ele escolhe sozinho só com
confiança de pelo menos 50% e folga de 15 pontos para o segundo colocado; senão, você escolhe.
A nota-base sai no jeito do instrumento (corda dedilhada, arco com vibrato, sopro, batida) e na
altura que você cantou.

```bash
python fazer_video.py --som minha_voz.m4a --musica musica.mp3 --inicio 1:02 --instrumento auto
python fazer_video.py --som minha_voz.m4a --musica musica.mp3 --instrumento violino
```

O reconhecimento foi calibrado com vozes sintéticas (`scripts/gerar_teste.py`, `tests/test_voz.py`).
Com voz de verdade ele pode errar mais, por isso há a margem e a escolha manual.

## O app (página para celular)

```bash
pip install -r requirements-app.txt
uvicorn app.servidor:app --host 0.0.0.0 --port 7860      # abra http://localhost:7860
```

Passos na página: 01 o som (gravar cantarolando ou enviar um arquivo), 02 a música e o trecho
(toque ou arraste na onda), 03 os detalhes (@, nome do som, qualidade), 04 o vídeo (fila,
andamento, compartilhar/baixar). Um vídeo por vez; cada um roda num processo separado.
Variáveis opcionais: `APP_SENHA` (pede senha), `DADOS` (pasta dos arquivos), `GUARDAR_H`
(horas que os vídeos ficam guardados, padrão 72).

Qualidades: **rápida** (720p, 30 fps, 16 cópias por fatia na música inteira) para testar e
**final** (1080p, 60 fps, 32 por fatia) para postar.

Testes: `python -m pytest -q` (inclui a API do app, precisa de `httpx2`) e, com o servidor no ar,
o teste de ponta a ponta num celular emulado com microfone falso:
`node scripts/e2e_app.cjs http://localhost:7860 voz.wav musica.mp3 saida/e2e violino`.

### Publicar no Hugging Face Spaces

`Dockerfile` pronto para um Space do tipo Docker (CPU grátis). Com um token de escrita do
Hugging Face: `HF_TOKEN=... python scripts/publicar_hf.py` cria o Space (privado) e envia só o
que o app precisa. O workflow `.github/workflows/um-som.yml` roda os testes a cada push e publica
sozinho se o repositório tiver o segredo `HF_TOKEN`.

