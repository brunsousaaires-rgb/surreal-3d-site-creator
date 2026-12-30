#!/usr/bin/env bash
# Teste de ponta a ponta num emulador já ligado: instala o APK, deixa o app achar a ZV-E10 simulada
# (que atende em 127.0.0.1:15740 deste computador = 10.0.2.2 no Wi-Fi do emulador), mede e confere
# se a câmera recebeu o balanço. Uso: test/emulador.sh caminho.apk pasta-de-saída
set -uo pipefail
cd "$(dirname "$0")/.."
APK="$1" OUT="$2"
mkdir -p "$OUT"

rm -f build/rosto build/derrubar
java -cp build/test FakeCamera > "$OUT/camera.txt" 2>&1 &
FAKE=$!
finish() {
  code=$?
  adb exec-out screencap -p > "$OUT/fim.png" || true
  adb logcat -d > "$OUT/logcat.txt" || true
  kill $FAKE 2>/dev/null
  echo "--- câmera simulada"; cat "$OUT/camera.txt"
  if [ $code -ne 0 ]; then
    echo "--- telas"; tr '>' '>\n' < "$OUT/ui.xml" | grep -oE '(text|content-desc)="[^"]+"' | sort -u | head -60
    echo "--- logcat"; grep -E "E AndroidRuntime|io.github.twb|chromium|CameraDevice" "$OUT/logcat.txt" | tail -60
  fi
  exit $code
}
trap finish EXIT

# Centro do primeiro elemento cujo texto ou descrição casa com a expressão.
where() {
  adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/ui.xml" > /dev/null 2>&1
  python3 - "$OUT/ui.xml" "$1" <<'PY'
import re, sys, xml.etree.ElementTree as E
try:
    root = E.parse(sys.argv[1]).getroot()
except Exception:
    sys.exit(1)
for n in root.iter('node'):
    if re.search(sys.argv[2], n.get('text', '')) or re.search(sys.argv[2], n.get('content-desc', '')):
        a = list(map(int, re.findall(r'\d+', n.get('bounds'))))
        print((a[0] + a[2]) // 2, (a[1] + a[3]) // 2)
        sys.exit(0)
sys.exit(1)
PY
}
# Outro app do emulador travou antes de a ordem de esconder avisos valer: fecha o aviso dele, que cobre
# a tela. Se quem travou foi o TWB, não mexe, e o teste falha.
dismiss() {
  grep -qE "isn(&apos;|&#39;|')t responding|keeps stopping" "$OUT/ui.xml" 2>/dev/null || return 0
  grep -qE 'text="TWB (isn|keeps)' "$OUT/ui.xml" && return 0
  local at
  at=$(where "^Close app$") || return 0
  echo "  aviso de outro app fechado"
  adb shell input tap $at
}
wait_for() {
  for _ in $(seq "${2:-20}"); do
    # Guarda o lugar: uma segunda leitura da tela logo em seguida às vezes vem vazia.
    if AT=$(where "$1"); then echo "  ok  apareceu: $1"; return 0; fi
    dismiss
    sleep 1
  done
  echo "FALHOU: não apareceu: $1"
  exit 1
}
tap() {
  wait_for "$1"
  echo "  toque em $AT"
  adb shell input tap $AT
  sleep 1
}
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }

# O emulador é lento e a tela inicial dele às vezes "não responde"; a janela cobriria o app.
# Se for o TWB que travar, a conferência do log no fim acusa.
adb shell settings put global hide_error_dialogs 1
# Tudo menor, para a aba Câmera caber sem rolar: depois de uma rolagem o uiautomator informa os
# elementos do WebView no lugar errado (o toque de verdade acerta).
adb shell wm density 310
adb install -r -g "$APK" || exit 1
adb logcat -c
adb shell am start -W -n io.github.twb/.MainActivity || exit 1
wait_for "^ZV-E10$" 40   # conectou sozinho: o Wi-Fi do emulador leva até a câmera simulada
sleep 3
shot 1-medir
tap "Medir a luz"
wait_for "Aplicado na ZV-E10"
shot 2-aplicado
grep -q "RECEBIDO 5005=32786/2" "$OUT/camera.txt" || { echo "FALHOU: a câmera não foi para Temp./filtro"; exit 1; }

tap "^Câmera$"
shot 3-camera
tap "^Calibrar$"
wait_for "Deixe a folha branca"
shot 3-calibrar
tap "Medir a luz"
wait_for "Calibrado: a folha" 40
shot 4-calibrado
# A luz da câmera simulada é 4300 K, M1: a calibração tem de chegar lá.
K=$(grep -oE "RECEBIDO D20F=[0-9]+" "$OUT/camera.txt" | tail -1 | cut -d= -f2)
GM=$(grep -oE "RECEBIDO D210=[0-9]+" "$OUT/camera.txt" | tail -1 | cut -d= -f2)
echo "  calibrou em $K K, G-M $GM"
if [ "$K" -lt 4200 ] || [ "$K" -gt 4400 ] || [ "$GM" -lt 186 ] || [ "$GM" -gt 190 ]; then echo "FALHOU: esperado 4300 e 188"; exit 1; fi

# Fotos e vídeos, na mesma conexão: vê as miniaturas, baixa um vídeo e uma foto e confere byte a byte.
tap "^Fotos$"
wait_for "DSC00001.JPG, foto" 30 # o mais antigo: a lista chegou inteira
sleep 3
shot 6-fotos
tap "C0002.MP4, vídeo"
tap "^Take bom$"
tap "Baixar para o celular"
wait_for "1 arquivo salvo" 30
tap "^Fechar$"
tap "^Takes bons$"
wait_for "C0002.MP4, vídeo, .*take bom"
if where "DSC00014.JPG, foto" > /dev/null; then echo "FALHOU: o filtro dos takes bons mostrou uma foto"; exit 1; fi
tap "^Tudo$"
tap "DSC00014.JPG, foto"
sleep 3
shot 7-foto-aberta
tap "Baixar para o celular"
wait_for "1 arquivo salvo" 30
tap "^Ver$"
wait_for "C0002.MP4, vídeo"
wait_for "DSC00014.JPG, foto"
sleep 3
shot 8-no-celular
adb pull /sdcard/DCIM/TWB "$OUT/TWB" > /dev/null || { echo "FALHOU: nada em DCIM/TWB"; exit 1; }
cmp "$OUT/TWB/C0002.MP4" test/amostra.mp4 || { echo "FALHOU: vídeo diferente"; exit 1; }
[ "$(head -c 2 "$OUT/TWB/DSC00014.JPG" | xxd -p)" = ffd8 ] || { echo "FALHOU: foto não é JPEG"; exit 1; }
if [ "$(ls "$OUT/TWB" | wc -l)" -ne 2 ]; then echo "FALHOU: sobrou arquivo"; ls -la "$OUT/TWB"; exit 1; fi
echo "  ok  vídeo idêntico e foto no celular"

# Sai e volta: a câmera do celular reabre e a conexão continua.
adb shell input keyevent HOME
sleep 3
adb shell am start -W -n io.github.twb/.MainActivity > /dev/null
tap "^Medir$"
tap "Medir de novo"  # do cartão de volta aos ajustes
sleep 2
tap "Medir a luz"
wait_for "Aplicado na ZV-E10"
shot 5-de-volta
ANTES=$(grep -oE "RECEBIDO D20F=[0-9]+" "$OUT/camera.txt" | tail -1 | cut -d= -f2)
tap "^Fim de tarde$"
sleep 1
wait_for "Aplicado na ZV-E10"
DEPOIS=$(grep -oE "RECEBIDO D20F=[0-9]+" "$OUT/camera.txt" | tail -1 | cut -d= -f2)
echo "  clima: de $ANTES K para $DEPOIS K"
if [ "$DEPOIS" -le "$ANTES" ]; then echo "FALHOU: o clima quente não subiu o Kelvin"; exit 1; fi
shot 5-clima
tap "^Neutro$"

# As ferramentas. O rosto é um retrato em domínio público que a câmera simulada passa a mostrar.
touch build/rosto
tap "^Ferramentas$"
shot 9-ferramentas
tap "^Pele certa"
wait_for "^Ler a pele$"
sleep 4
shot 9-pele-ao-vivo
tap "^Ler a pele$"
wait_for "^A pele" 30
if where "Não vi um rosto" > /dev/null; then echo "FALHOU: não achou o rosto"; shot 9-pele; exit 1; fi
shot 9-pele
tap "^Fechar$"
tap "^Ferramentas$"
tap "^Antes de gravar"
wait_for "1,1 GB livres" 40 # abriu o cartão e voltou
wait_for "18%"
wait_for "1/50"
shot 9-conferir
tap "^Pronto$"
tap "^Ferramentas$"
tap "^Fantasma"
sleep 4
tap "^Congelar agora$"
wait_for "Força do fantasma"
tap "^Do celular$"
sleep 4
shot 9-seletor
tap "Video taken|Vídeo feito|C0002"
wait_for "^Fim do vídeo$" 30
sleep 2
tap "^Começo do vídeo$"
sleep 2
shot 9-fantasma
tap "^Fechar$"
tap "^Ferramentas$"
tap "^Clima de um print"
tap "^Escolher o print$"
sleep 4
tap "Photo taken|Foto tirada|DSC00014"
wait_for "^O tom é|cor neutra|escura ou colorida" 30
shot 9-clima-de-print
tap "^Fechar$"
tap "^Ferramentas$"
tap "^Mapa da luz"
wait_for "^A luz|escuro ou colorido demais"
shot 9-mapa
tap "^Fechar o mapa$"
tap "^Ferramentas$"
tap "^Vigia da luz"
wait_for "^Deixe o celular parado"
sleep 3
shot 9-vigia
tap "^Parar de vigiar$"
rm build/rosto

# Fecha e abre de novo: o cartão já é conhecido, então só confere alguns arquivos em vez de ler os 23.
# Repete com um toque logo depois de abrir, porque uma vez esse toque não teve efeito.
aba() { for _ in 1 2 3 4; do where "$1" > /dev/null && return 0; sleep 1; done; return 1; }
PERDIDOS=0
for i in 1 2 3 4; do
  adb shell am force-stop io.github.twb
  sleep 2
  adb shell am start -W -n io.github.twb/.MainActivity > /dev/null
  wait_for "^ZV-E10$" 40
  wait_for "^Fotos$"
  T=$(date +%s%3N)
  adb shell input tap $AT
  T=$(($(date +%s%3N) - T))
  if aba "^Takes bons$"; then echo "  abertura $i: o toque pegou (injetado em $T ms)"; continue; fi
  PERDIDOS=$((PERDIDOS + 1))
  echo "  abertura $i: o toque NÃO pegou (injetado em $T ms)"
  adb logcat -d -t 400 | grep -iE "InputDispatcher|Choreographer|Skipped|longpress|io.github.twb" | cut -c1-200 | tail -12
  tap "^Fotos$"
done
echo "  toques sem efeito logo depois de abrir: $PERDIDOS de 4"
wait_for "DSC00001.JPG, foto" 30
# Um toque demorado num botão tem de valer como toque.
wait_for "^Medir$"
adb shell input swipe $AT $AT 900
if aba "^Medir a luz$"; then echo "  ok  toque demorado troca de aba"; else echo "  toque demorado NÃO troca de aba"; fi
tap "^Fotos$"
wait_for "DSC00001.JPG, foto" 30
N=$(awk '/^LISTA/ { n = 0 } /^PERGUNTA/ { n++ } END { print n }' "$OUT/camera.txt")
echo "  na segunda vez perguntou por $N arquivos"
if [ "$N" -gt 6 ]; then echo "FALHOU: leu o cartão todo de novo"; exit 1; fi

# A conexão cai com o Wi-Fi no ar: o app volta sozinho, sem ninguém tocar em nada.
touch build/derrubar
VOLTOU=0
for _ in $(seq 40); do
  if awk '/^CAIU/ { c = 1; s = 0 } /^SESSAO/ { s = 1 } END { exit !(c && s) }' "$OUT/camera.txt"; then VOLTOU=1; break; fi
  sleep 1
done
if [ $VOLTOU -ne 1 ]; then echo "FALHOU: não reconectou sozinho"; exit 1; fi
wait_for "^ZV-E10$" 20
tap "DSC00013.JPG, foto"
tap "Baixar para o celular"
wait_for "1 arquivo salvo" 30
echo "  ok  reconectou sozinho e baixou"
tap "^Fechar$"

adb logcat -d > "$OUT/logcat.txt"
if grep -E "ANR in io.github.twb|FATAL EXCEPTION|Uncaught (Reference|Type|Syntax)Error" "$OUT/logcat.txt"; then
  echo "FALHOU: erro no log"
  exit 1
fi
echo "Passou no emulador."
