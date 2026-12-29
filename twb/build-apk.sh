#!/usr/bin/env bash
# Monta o APK do TWB sem Gradle, de dois jeitos:
#   - com o Android SDK (ANDROID_HOME): é o que o GitHub Actions usa;
#   - sem SDK, com os pacotes do Ubuntu (aapt apksigner zipalign dalvik-exchange) e as classes do
#     Android em TWB_ANDROID_JAR (serve o android-all 14 do Robolectric, no Maven Central).
#
# Variáveis opcionais: TWB_VERSION_CODE, TWB_KEYSTORE, TWB_KEYSTORE_PASS, TWB_KEY_ALIAS
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -n "${TWB_ANDROID_JAR:-}" ]; then
  ANDROID_JAR="$TWB_ANDROID_JAR"
  AAPT2=aapt2 ZIPALIGN=zipalign APKSIGNER=apksigner DEX=dx
elif [ -n "$SDK" ]; then
  # Versões estáveis mais novas (ignora betas e rc).
  BT="$SDK/build-tools/$(ls "$SDK/build-tools" | grep -E '^[0-9]+(\.[0-9]+)*$' | sort -V | tail -1)"
  ANDROID_JAR="$(ls -d "$SDK"/platforms/android-* | grep -E '/android-[0-9]+$' | sort -V | tail -1)/android.jar"
  AAPT2="$BT/aapt2" ZIPALIGN="$BT/zipalign" APKSIGNER="$BT/apksigner" DEX=d8
else
  echo "Defina ANDROID_HOME ou TWB_ANDROID_JAR." >&2
  exit 1
fi

# Minutos desde 2026-01-01: sempre cresce, então um build novo instala por cima do anterior.
VERSION_CODE="${TWB_VERSION_CODE:-$(( ($(date -u +%s) - 1767225600) / 60 ))}"
VERSION_NAME="0.1-$(date -u +%Y%m%d)"
OUT=build/apk
rm -rf "$OUT"
mkdir -p "$OUT/gen/io/github/twb" "$OUT/classes"
cat > "$OUT/gen/io/github/twb/BuildInfo.java" <<JAVA
package io.github.twb;

/** Gerado por build-apk.sh. */
final class BuildInfo {
    static final String VERSION_NAME = "$VERSION_NAME ($VERSION_CODE)";

    private BuildInfo() {}
}
JAVA

# targetSdk 34: a partir do 37 o acesso à rede local vira uma permissão separada.
"$AAPT2" compile --dir res -o "$OUT/res.zip"
"$AAPT2" link -o "$OUT/unsigned.apk" -I "$ANDROID_JAR" --manifest AndroidManifest.xml -A assets \
  --min-sdk-version 29 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" "$OUT/res.zip"

javac -Xlint:-options --release 8 -encoding UTF-8 -classpath "$ANDROID_JAR" \
  -d "$OUT/classes" $(find core src "$OUT/gen" -name '*.java')
if [ "$DEX" = d8 ]; then
  "$BT/d8" --release --min-api 29 --lib "$ANDROID_JAR" --output "$OUT" $(find "$OUT/classes" -name '*.class')
else
  dalvik-exchange --dex --min-sdk-version=26 --output="$OUT/classes.dex" "$OUT/classes"
fi
(cd "$OUT" && zip -q unsigned.apk classes.dex)

"$ZIPALIGN" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
"$APKSIGNER" sign --ks "${TWB_KEYSTORE:-twb-teste.keystore}" --ks-pass "pass:${TWB_KEYSTORE_PASS:-twb-teste}" \
  --ks-key-alias "${TWB_KEY_ALIAS:-twb}" --out "$OUT/twb.apk" "$OUT/aligned.apk"
"$APKSIGNER" verify --verbose --print-certs "$OUT/twb.apk" | grep -E "^Verif|v2|v3|SHA-256" | head -5
"$AAPT2" dump badging "$OUT/twb.apk" | grep -E "^(package|sdkVersion|targetSdkVersion|uses-permission|launchable-activity|application-label):"
unzip -l "$OUT/twb.apk" | grep -q " classes.dex$" || { echo "faltou o classes.dex" >&2; exit 1; }
unzip -l "$OUT/twb.apk" | grep -q " assets/ui/index.html$" || { echo "faltou a interface" >&2; exit 1; }
ls -l "$OUT/twb.apk"
