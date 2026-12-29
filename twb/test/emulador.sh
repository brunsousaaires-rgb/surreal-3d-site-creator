#!/usr/bin/env bash
# Teste de ponta a ponta num emulador já ligado: instala o APK, deixa o app achar a ZV-E10 simulada
# (que atende em 127.0.0.1:15740 deste computador = 10.0.2.2 no Wi-Fi do emulador), mede e confere
# se a câmera recebeu o balanço. Uso: test/emulador.sh caminho.apk pasta-de-saída
set -uo pipefail
cd "$(dirname "$0")/.."
APK="$1" OUT="$2"
mkdir -p "$OUT"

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
wait_for() {
  for _ in $(seq "${2:-20}"); do
    if where "$1" > /dev/null; then echo "  ok  apareceu: $1"; return 0; fi
    sleep 1
  done
  echo "FALHOU: não apareceu: $1"
  exit 1
}
tap() {
  wait_for "$1"
  adb shell input tap $(where "$1")
  sleep 1
}
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }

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

# Sai e volta: a câmera do celular reabre e a conexão continua.
adb shell input keyevent HOME
sleep 3
adb shell am start -W -n io.github.twb/.MainActivity > /dev/null
tap "^Medir$"
tap "Medir de novo"
sleep 2
tap "Medir a luz"
wait_for "Aplicado na ZV-E10"
shot 5-de-volta

adb logcat -d > "$OUT/logcat.txt"
if grep -E "FATAL EXCEPTION|Uncaught (Reference|Type|Syntax)Error" "$OUT/logcat.txt"; then
  echo "FALHOU: erro no log"
  exit 1
fi
echo "Passou no emulador."
