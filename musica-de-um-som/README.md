# Uma música inteira feita com um único som

Programa em Python que reconstrói uma música usando só cópias de um som curto (o SOM X) e gera
um vídeo vertical para TikTok mostrando a construção passo a passo.

> Em construção — etapas 1 (Motor A, MDCT) e 2 (Motor B, SOM X) prontas. README completo na etapa 5.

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

Saída da etapa 2 em `saida/variacoes/`: `variacao_*.wav` (método vencedor nas métricas),
`comparacao/` (o outro método), `metricas.txt`, e por variação/método um wav por passada e o
`atoms.npz` com uma linha por cópia.

Contra a "chuva" (chiado agudo dos ataques das cópias reamostradas para cima), duas medidas,
ligadas por padrão: cada cópia passa pelo filtro passa-baixa de um sampler que acompanha a tecla
(corte em 8x a altura, no máximo 12 kHz, igual para todas) e o matching pursuit escolhe as cópias
com o erro ponderado pelo espectro médio da música (como nos codecs), sem mexer na síntese.
O experimento que levou a isso está em `scripts/experimento_chuva.py`.

Fontes em `fontes/` (Google Fonts, licença OFL): Instrument Serif, Poppins, IBM Plex Mono.
