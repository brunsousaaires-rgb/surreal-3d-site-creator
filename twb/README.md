# TWB: balanço de branco e transferência de arquivos da Sony ZV-E10, por Wi-Fi

App Android. Você aponta o celular para a cena, toca no botão e o balanço de branco (Kelvin e G-M)
vai direto para a câmera. Os balanços podem ser salvos com nome e reaplicados com um toque. O app também
mostra as fotos e os vídeos do cartão, com miniaturas, e baixa os originais para a galeria.

**Versão de teste.** Conexão, Kelvin e G-M já foram aceitos por uma ZV-E10 de verdade (firmware 2.02,
Galaxy S23 FE com Android 16). Na **Conexão com smartphone**, essa câmera
abriu o cartão (4.232 itens), baixou fotos e vídeos (de 3 a 6 MB/s) e recebeu o balanço na mesma conexão. A
leitura por pastas inteiras, a reconexão automática e a calibração até o fim só foram testadas contra a
câmera simulada. Se algo falhar, mande o texto de *Câmera → Diagnóstico → Copiar*.

## Como usar

1. Instale o APK (o Android pede para permitir apps desse navegador) e libere a câmera.
2. Na ZV-E10, em **MENU → Rede**: **PC Remoto: Desligado** e **Conexão com smartphone** ligada. No mesmo
   menu, em **Conexão**, o botão **Excluir** troca o QR Code pela rede e a senha.
3. No TWB, aba **Câmera**: digite a senha, **Conectar** e escolha a rede que começa com `DIRECT-`.
4. Na primeira vez, faça a **calibração** (abaixo).
5. Aba **Medir**: aponte para a cena e toque no botão. "Aplicado na ZV-E10" só aparece depois que a
   câmera informa o valor novo.

- **Calibração**: o sensor do celular não vê a cor igual ao da Sony. O celular mede uma folha branca e
  o app muda o Kelvin e o G-M da ZV-E10, olhando a imagem ao vivo dela, até a folha ficar neutra. A
  diferença vira a correção das próximas medições.
- **Fotos e vídeos** (aba **Fotos**): na mesma conexão do balanço; passar de um para o outro leva alguns
  segundos. O PC Remoto também serve para o balanço, mas nele a câmera esconde o cartão. Os arquivos vão para `DCIM/TWB`. O TWB só lê o cartão, nunca apaga. Vídeo sem miniatura na
  câmera aparece com um ícone até ser baixado; aí o Android faz a miniatura.
- **Climas**: uma diferença guardada em relação ao neutro (em mired e casas de G-M), não um número de Kelvin.
  O app mede a luz do lugar e soma o clima, então a sensação se repete em qualquer luz.
- **Take bom**: guarda a hora do toque; na aba Fotos, a marca vai para o último vídeo gravado antes dela (até
  2 horas). Precisa do relógio da câmera certo. A estrela também pode ser posta ou tirada em cada arquivo.
- **Repetir esta luz**: o app anota cada mudança de balanço enquanto está conectado e, num arquivo do cartão,
  devolve à câmera o que ela tinha naquela hora. "Talvez" quer dizer que o balanço mudou longe do app.
- **Ferramentas** (botão na aba Medir):
  - *Antes de gravar*: bateria, espaço do cartão, balanço, exposição e obturador contra lâmpada piscando em
    60 Hz. Se a câmera não disser quanto tempo cabe, o app abre o cartão para ver e volta aos ajustes.
  - *Pele certa*: acha o rosto na imagem ao vivo da ZV-E10 e sugere o G-M. Peles diferentes têm matizes um
    pouco diferentes, então sem referência o app corrige só 60% do que lê; guardando a cor da pessoa, corrige tudo.
  - *Mapa da luz*: Kelvin aproximado por área da imagem do celular e qual luz destoa.
  - *Vigia da luz*: o celular fica parado ao lado da cena e vibra se a luz mudar por mais de 8 segundos.
  - *Fantasma*: um quadro congelado (da câmera, de uma foto ou de um vídeo do celular) transparente sobre a
    imagem ao vivo, para repetir o enquadramento.
  - *Clima de um print*: lê o tom geral de uma imagem e guarda como clima.
- **Comparar cor** (aba Fotos, em dias com 3 vídeos ou mais): marca os vídeos com a cor longe da dos outros.
- **Correção à mão**: ajuste no − e no + e toque em *Usar esta correção nas próximas medições*.
- Enquanto conectado, a câmera grava as fotos só no cartão; ao desconectar pelo app, o destino volta
  ao que era. Se a conexão cair antes, confira o *Destino de salvamento* no menu PC Remoto.

## Como funciona

- `core/`: Java puro, sem Android.
  - `PtpIp`: PTP/IP (TCP 15740, conexões de comandos e de eventos).
  - `SonyCamera`: aperto de mão do PC Remoto e escrita (operação `0x9205`) de modo (`0x5005` =
    `0x8012`), Kelvin (`0xD20F`), G-M (`0xD210`) e A-B (`0xD21C`). Cada escrita é confirmada
    relendo a lista de propriedades. Códigos conforme o libgphoto2; no ajuste fino, conforme a
    referência do Camera Remote SDK da Sony, `0xC0` = 0 e cada unidade vale 0,25 casa (para cima é G
    ou A, para baixo é M ou B).
  - `CardList`: a lista do cartão. Tenta ler uma pasta inteira por pedido (`0x9805`), confere um arquivo dela e,
    se não bater, for lento ou a câmera travar, lê um arquivo por vez. O que já foi lido fica guardado
    no celular (a cada abertura confere 6 arquivos espalhados), o tipo escolhido no filtro é lido primeiro e
    o mais novo vem antes.
  - `SonyCard`: miniaturas (`0xD8B1`, `GetThumb` ou o JPEG ao lado do vídeo), prévia (`0xD8B0`) e
    download (`GetObject`, direto para o disco). Tenta uma sessão comum; se o cartão não aparece, pede o
    modo de transferência (`0x9210` e `0x9212`). A leitura em pedaços não funciona no firmware 2.02 (dado
    do projeto CamPort), então um arquivo interrompido recomeça do zero.
  - `Calibrator`: a calibração, pela imagem ao vivo (objeto `0xFFFFC002`). `Sheet` acha a folha a partir do
    meio da imagem. Folha muito escura é recusada: ali o JPEG arredonda a cor e a correção sairia errada.
  - `WhiteMath`: ganhos do sensor → cor da luz → Kelvin e distância até a curva da luz branca (G-M).
- `src/`: Android.
  - `Meter`: Camera2; usa os ganhos de balanço automático e as matrizes de fábrica do sensor.
  - `CameraLink`: entra no Wi-Fi da câmera (`WifiNetworkSpecifier`), prende as conexões a ele e alterna
    entre ajustes e cartão, porque a câmera só faz um por vez. Pede ao Android confirmação imediata dos
    pacotes (`TCP_QUICKACK`): sem ela, cada pedido pode esperar 40 ms à toa. Se a conexão cai com o Wi-Fi no
    ar, tenta voltar sozinho.
  - `Album`: a pasta `DCIM/TWB` e as miniaturas do que já está no celular.
  - `TransferService`: mantém a transferência com a tela apagada.
  - `MainActivity`: a imagem da câmera com a interface por cima.
- `assets/ui/`: a interface (HTML, CSS e JavaScript, tudo dentro do APK).
- `logo/`: a logo em SVG e PNG; `gerar.py` guarda a geometria.

O valor de uma casa de G-M (`DUV_PER_STEP`) é uma estimativa: a Sony não publica o número. A calibração compensa
a diferença na luz em que foi feita.

## Desenvolvimento

```bash
test/run.sh              # protocolo e conta de cor, contra a câmera simulada
node test/ui.cjs         # interface no Chromium (precisa do Playwright)
ANDROID_HOME=… ./build-apk.sh   # sai em build/apk/twb.apk
```

O workflow `twb-ci.yml` roda os testes, monta o APK e faz o teste de ponta a ponta num emulador
Android 16. (No 12 o app também mediu e aplicou, mas o `uiautomator` de lá não lê a tela até o fim.) Em aparelhos mais antigos (a partir do 10) é preciso ter o *Android System WebView*
atualizado; se não estiver, o app avisa. O APK é assinado com uma chave de teste que está no repositório
(`twb-teste.keystore`): serve para instalar versões novas por cima, não para publicar em loja.

Fontes: Barlow Condensed e Poppins, sob a licença OFL (`assets/ui/fonts/`).
