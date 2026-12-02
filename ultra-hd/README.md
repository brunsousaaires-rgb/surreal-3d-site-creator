# Ultra HD — nitidez com IA, em lote, no celular

Web app que deixa fotos mais nítidas e limpas com IA, **uma pasta inteira de cada vez** ou
**direto da câmera pelo cabo USB**, rodando **na GPU do próprio celular** (WebGPU no Chrome).
Nenhuma foto é enviada para a internet.

Feito para rodar no Galaxy S23 (Chrome para Android), mas funciona em qualquer Chrome/Edge
com WebGPU (Android 12+, Windows, Mac, ChromeOS).

## Como usar

1. Abra o endereço no **Chrome** do celular (ou instale: menu ⋮ → *Adicionar à tela inicial*).
2. **Adicionar fotos**: dá para adicionar em várias levas (a galeria do Android limita cerca de
   100 por vez).
3. **Ajustes**:
   - *Tamanho final*: **Original** (mesmo tamanho, só mais nítida) ou **2× maior**.
   - *Velocidade*: **Rápida** (a IA trabalha na metade da resolução, ~4× mais rápido) ou
     **Máxima qualidade** (resolução total).
   - *Pele e ruído*: **Natural** (preserva textura), **Equilibrado** ou **Lisa** (limpa ruído com força).
   - *Força do efeito*: quanto do resultado da IA entra por cima da foto original.
4. **Testar em uma foto**: mostra antes/depois (arraste para comparar, *Ver em 100%* para zoom) e
   estima o tempo do lote inteiro.
5. **Processar**: cada foto pronta é salva em **Downloads** como `nome_UltraHD.jpg`, com os
   metadados (data, câmera, GPS) copiados da original. Na primeira vez o Chrome pergunta se pode
   baixar vários arquivos: toque em **Permitir**.

Para lotes grandes, deixe o celular no carregador e o Chrome aberto na tela do app (ela fica acesa
sozinha). Se a página fechar, adicione as fotos de novo: as que já ficaram prontas são puladas.

## Câmera no cabo (captura vinculada)

Aba **Câmera no cabo**: liga uma câmera **Sony** em modo PC Remoto (feito para a ZV-E10) no celular pelo USB.
Cada foto tirada na câmera chega no app em segundos, é salva e recebe o Ultra HD automaticamente.

1. Na câmera: **MENU → Rede → Função PC Remoto** → **PC Remoto: Ligado**, conexão **USB**,
   destino de salvamento **PC+Câmera**. Desligue a **Conexão com smartphone**.
2. Formato **JPEG** ou **RAW+JPEG** (o RAW é salvo como veio; o Ultra HD melhora o JPEG).
3. Cabo **USB-C ↔ USB-C** (ou adaptador OTG). Se o Android perguntar qual app abrir, cancele.
4. No app: **Conectar câmera** → escolha a câmera na lista do Chrome → tire fotos.

Opções: *Aplicar Ultra HD automaticamente* e *Salvar também a foto original*. Os ajustes (tamanho,
velocidade, pele, força) valem para as fotos que chegam. Se o cabo sair ou a câmera desligar, o app
reconecta sozinho quando ela voltar. *Diagnóstico da conexão* mostra o passo a passo do protocolo
(útil para relatar problemas).

Como funciona por dentro ([`src/ptp.ts`](src/ptp.ts)): PTP sobre **WebUSB**, com as extensões Sony
do modo PC Remoto, seguindo o libgphoto2: `OpenSession` → `SDIO Connect` fases 1 e 2 →
`GetExtDeviceInfo` (protocolo 3.00) → fase 3. Depois o app lê a lista de propriedades (`0x9209`) a
cada 300 ms (e na hora, quando chega o evento `0xC201`); quando a `0xD215` passa de `0x8000` há foto
nova no handle `0xFFFFC001`, baixada com `GetObjectInfo` + `GetObject`.

`npm test` roda o protocolo contra uma ZV-E10 simulada ([`scripts/fake-zve10.ts`](scripts/fake-zve10.ts)),
com transferências parciais, pacote vazio (ZLP) e RAW+JPEG. **Ainda não foi testado numa ZV-E10 de
verdade**: se algo falhar, copie o diagnóstico.

## Como funciona

- **Modelo**: [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) `realesr-general-x4v3`
  (SRVGGNetCompact, 1,2 M parâmetros, licença BSD-3), convertido para ONNX por
  [`scripts/build_model.py`](scripts/build_model.py) sem precisar de PyTorch.
  O ajuste *Pele e ruído* mistura os pesos das versões com e sem remoção de ruído
  (`x4v3` × `wdn-x4v3`), como o `--denoise_strength` do projeto original.
- **Execução**: [onnxruntime-web](https://onnxruntime.ai/) com WebGPU dentro de um Web Worker.
  Se a GPU aceitar `shader-f16`, o app compara fp16 com fp32 numa amostra e usa fp16 (≈2× mais
  rápido) só se o resultado bater. Sem WebGPU, cai para a CPU (WASM), que funciona mas é lenta.
- **Pipeline por foto**: decodifica (com a rotação do EXIF) → reduz para a resolução de trabalho
  da IA → processa em blocos de 320 px com margem de 16 px (sem emendas) → o modelo aumenta 4× e
  o próprio grafo faz a média k×k até o tamanho final → mistura com a original pela *Força* →
  JPEG 95% → copia o EXIF (Orientation = 1, dimensões atualizadas).
- Limite de 64 megapixels na foto final para não estourar a memória do celular.

## Desenvolvimento

```bash
npm install
npm run dev        # http://localhost:5173
npm run lint
npm test           # protocolo da câmera contra uma ZV-E10 simulada
npm run build      # BASE_PATH=/repo/ultra-hd/ para publicar num subcaminho
```

Para regenerar os modelos (só se mudar a arquitetura ou os pesos):

```bash
# baixe realesr-general-x4v3.pth e realesr-general-wdn-x4v3.pth (release v0.2.5.0) numa pasta
pip install numpy onnx
python3 -I scripts/build_model.py <pasta-dos-pth> public/model
```

Se os arquivos de `public/model` mudarem, troque a versão do cache `MODEL` em `public/sw.js`.

## Publicação

O workflow [`.github/workflows/pages.yml`](../.github/workflows/pages.yml) publica no GitHub Pages
a cada push na `main` que altere `ultra-hd/`, em `https://<usuário>.github.io/<repositório>/ultra-hd/`
(o Ninar continua na raiz).
