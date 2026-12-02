# Ultra HD — nitidez com IA, em lote, no celular

Web app que deixa fotos mais nítidas e limpas com IA, **uma pasta inteira de cada vez** ou
**direto da câmera, pelo cabo USB ou pelo Wi-Fi**, rodando **na GPU do próprio celular** (WebGPU no Chrome).
Nenhuma foto é enviada para a internet.

Feito para rodar no Galaxy S23 (Chrome para Android), mas funciona em qualquer Chrome/Edge
com WebGPU (Android 12+, Windows, Mac, ChromeOS).

## Como usar

1. Abra o endereço no **Chrome** do celular (ou instale: menu ⋮ → *Adicionar à tela inicial*).
2. **Adicionar fotos**: dá para adicionar em várias levas (a galeria do Android limita cerca de
   100 por vez).
3. **Ajustes**:
   - *Tamanho final*: **Original** (mesmo tamanho, só mais nítida) ou **2× maior**.
   - *Velocidade*: **Turbo** (a IA trabalha com 1/4 da resolução de cada lado: a mais rápida,
     ótima para Instagram, sites e tela de celular), **Rápida** (metade da resolução, ~4× mais
     lenta que a Turbo, mais detalhe fino) ou **Máxima** (resolução total, ~16× mais lenta que a
     Turbo, para impressão grande).
   - *Pele e ruído*: **Natural** (preserva textura), **Equilibrado** ou **Lisa** (limpa ruído com força).
   - *Força do efeito*: quanto do resultado da IA entra por cima da foto original.
4. **Testar em uma foto**: mostra antes/depois (arraste para comparar, *Ver em 100%* para zoom),
   estima o tempo do lote inteiro e mostra quanto disso foi a IA (pedaços, resolução e motor).
5. **Processar**: cada foto pronta é salva em **Downloads** como `nome_UltraHD.jpg`, com os
   metadados (data, câmera, GPS) copiados da original. Na primeira vez o Chrome pergunta se pode
   baixar vários arquivos: toque em **Permitir**.

Para lotes grandes, deixe o celular no carregador e o Chrome aberto na tela do app (ela fica acesa
sozinha). Se a página fechar, adicione as fotos de novo: as que já ficaram prontas são puladas.

## Câmera (captura vinculada): cabo USB ou Wi-Fi

Aba **Câmera**: liga uma câmera **Sony** em modo PC Remoto (feito para a ZV-E10) no celular. Cada foto
tirada na câmera chega no app em segundos, é salva e recebe o Ultra HD automaticamente.

### Pelo cabo

1. Na câmera: **MENU → Rede → Função PC Remoto** → **PC Remoto: Ligado**, conexão **USB**,
   destino de salvamento **PC+Câmera**. Desligue a **Conexão com smartphone**.
2. Formato **JPEG** ou **RAW+JPEG** (o RAW é salvo como veio; o Ultra HD melhora o JPEG).
3. Cabo **USB-C ↔ USB-C** (ou adaptador OTG). Se o Android perguntar qual app abrir, cancele.
4. No app: **Cabo USB** → **Conectar câmera** → escolha a câmera na lista do Chrome → tire fotos.

### Pelo Wi-Fi (com o app Ponte)

O Chrome não consegue abrir conexões de rede direto com a câmera (o Evoto e o Imaging Edge conseguem
porque são apps instalados). Por isso o Wi-Fi usa um app Android bem pequeno, a **Ponte**
([`android/`](android/)), que só repassa os bytes entre a câmera e a página. Todo o resto (protocolo
da câmera, IA, salvamento) continua no Ultra HD, no Chrome.

1. **Instale a Ponte** (uma vez): na aba Câmera → Wi-Fi → **Baixar a Ponte (APK)**, abra o arquivo e
   permita que o Chrome instale apps. O APK fica em `…/ultra-hd/ponte/ultrahd-ponte.apk`.
2. Na câmera: **MENU → Rede → Função PC Remoto** → **PC Remoto: Ligado**, método de conexão
   **Wi-Fi Direct**, destino **PC+Câmera**. Desligue a **Conexão com smartphone**.
3. **Função PC Remoto → Info. Wi-Fi Direct** mostra a rede (DIRECT-…) e a senha: conecte o celular
   nela (se o Android avisar que não tem internet, mantenha a conexão).
4. No Ultra HD: **Wi-Fi** → **Abrir a Ponte** → **Conectar câmera**. Na primeira vez o Chrome pergunta
   se pode acessar apps/aparelhos locais: **Permitir**.

Também funciona com a câmera no roteador do celular ou no Wi-Fi de casa (método **Ponto de acesso**):
na primeira vez, **Pareamento** na câmera e confirme quando ela perguntar. O app acha a câmera sozinho
(tenta o último IP, `192.168.122.1` e as redes do celular); dá para digitar o IP em *Como preparar o Wi-Fi*.

Opções: *Aplicar Ultra HD automaticamente* e *Salvar também a foto original*. Os ajustes (tamanho,
velocidade, pele, força) valem para as fotos que chegam. Se o cabo sair, a câmera desligar ou sair do
Wi-Fi, o app reconecta sozinho quando ela voltar. *Diagnóstico da conexão* mostra o passo a passo do
protocolo (útil para relatar problemas).

### Como funciona por dentro

- [`src/ptp.ts`](src/ptp.ts): PTP com as extensões Sony do modo PC Remoto, seguindo o libgphoto2:
  `OpenSession` → `SDIO Connect` fases 1 e 2 → `GetExtDeviceInfo` (protocolo 3.00) → fase 3. Depois
  lê a lista de propriedades (`0x9209`) a cada 300 ms (e na hora, quando chega o evento `0xC201`);
  quando a `0xD215` passa de `0x8000` há foto nova no handle `0xFFFFC001`, baixada com
  `GetObjectInfo` + `GetObject`. O mesmo código serve aos dois meios:
  - **cabo**: `PtpUsb`, PTP sobre **WebUSB**;
  - **Wi-Fi**: `PtpIp` ([`src/ptpip.ts`](src/ptpip.ts)), **PTP/IP** na porta 15740 (conexão de
    comandos + conexão de eventos, identidade fixa do celular para o pareamento valer sempre).
- [`src/ponte.ts`](src/ponte.ts) conversa com a Ponte por WebSocket em `127.0.0.1:15741`:
  `/info`, `/scan` (procura a câmera) e `/tcp` (túnel de bytes).
- A Ponte ([`android/`](android/), Java, sem bibliotecas) só escuta no próprio celular, só aceita
  páginas do endereço do Ultra HD e só conecta em IPs de rede local na porta 15740. Prende cada
  conexão à rede Wi-Fi da câmera (senão o Android mandaria pelos dados móveis, já que o Wi-Fi da
  câmera não tem internet). Fica ligada como serviço com aviso fixo enquanto você fotografa.

`npm test` roda o protocolo contra uma ZV-E10 simulada pelo cabo ([`scripts/fake-zve10.ts`](scripts/fake-zve10.ts):
transferências parciais, pacote vazio, RAW+JPEG) e pelo Wi-Fi ([`scripts/fake-zve10-wifi.ts`](scripts/fake-zve10-wifi.ts):
dados em vários pacotes, ping, recusa sem pareamento, queda e reconexão). `npm run test:ponte` passa
pelo código Java da Ponte de verdade (rodando no computador). **Ainda não foi testado numa ZV-E10 nem
num Galaxy de verdade**: se algo falhar, copie o diagnóstico.

## Como funciona

- **Modelo**: [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) `realesr-general-x4v3`
  (SRVGGNetCompact, 1,2 M parâmetros, licença BSD-3), convertido para ONNX por
  [`scripts/build_model.py`](scripts/build_model.py) sem precisar de PyTorch.
  O ajuste *Pele e ruído* mistura os pesos das versões com e sem remoção de ruído
  (`x4v3` × `wdn-x4v3`), como o `--denoise_strength` do projeto original.
- **Execução**: dois motores em WebGPU dentro de um Web Worker, e o app fica com o mais rápido
  **neste aparelho**:
  - **motor próprio** ([`src/gpu-engine.ts`](src/gpu-engine.ts)): a rede escrita direto em WGSL.
    A foto entra como RGBA, as 34 convoluções trocam dados em fp16 sem conversões de layout, e o
    PixelShuffle, o atalho, o limite 0..1, a média k×k e a volta para RGBA saem num passo só. A
    saída tem 12× menos bytes que a do onnxruntime e não passa por laços em JavaScript. Os blocos
    são de 512 px e cortados no tamanho exato na borda da foto. Enquanto um bloco é colado no
    canvas, a GPU já calcula o próximo.
  - **[onnxruntime-web](https://onnxruntime.ai/)** com os grafos ONNX (blocos de 320 px).

  Na primeira vez (até ~1 min), o app mede os dois numa amostra. No motor próprio ele testa
  6 formatos de convolução (quantos pixels e canais cada thread calcula) e fp16/fp32, e só aceita
  um resultado que bata com a referência fp32 do onnxruntime (diferença < 0,03). A escolha fica
  guardada e é refeita quando o Chrome atualiza. Sem WebGPU, cai para a CPU (WASM), que funciona
  mas é lenta.
- **Pipeline por foto**: decodifica (com a rotação do EXIF) → reduz para a resolução de trabalho
  da IA → processa em blocos com margem de 16 px (sem emendas) → o modelo aumenta 4× e faz a
  média k×k até o tamanho final → mistura com a original pela *Força* → JPEG 95% → copia o EXIF
  (Orientation = 1, dimensões atualizadas).
- Limite de 64 megapixels na foto final para não estourar a memória do celular.

## Desenvolvimento

```bash
npm install
npm run dev        # http://localhost:5173
npm run lint
npm test           # protocolo da câmera (cabo e Wi-Fi) contra uma ZV-E10 simulada
npm run test:ponte # Wi-Fi passando pela Ponte (precisa de Java)
npm run build      # BASE_PATH=/repo/ultra-hd/ para publicar num subcaminho
```

APK da Ponte (precisa de JDK 17+ e do Android SDK; o GitHub Actions já tem os dois):

```bash
ANDROID_HOME=~/Android/Sdk PONTE_APP_URL=https://<usuário>.github.io/<repositório>/ultra-hd/ android/build-apk.sh
# sai em android/build/ultrahd-ponte.apk
```

O APK é assinado com uma chave de teste que está no repositório (`android/ponte-teste.keystore`,
senha `ultrahd-ponte`), para que cada versão nova instale por cima da anterior. Para usar uma chave só
sua, crie os secrets `PONTE_KEYSTORE_B64` (o keystore em base64) e `PONTE_KEYSTORE_PASS` no GitHub
(trocar de chave exige desinstalar a Ponte uma vez).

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
(o Ninar continua na raiz), junto com o APK da Ponte em `ultra-hd/ponte/ultrahd-ponte.apk`. Nas outras
branches, [`ultra-hd-ci.yml`](../.github/workflows/ultra-hd-ci.yml) roda os testes e deixa o APK como
artefato da execução.
