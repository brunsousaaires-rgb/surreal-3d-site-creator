#!/usr/bin/env bash
# Monta o APK da Ponte só com as ferramentas do Android SDK (aapt2, d8, zipalign, apksigner), sem Gradle.
# Precisa de JDK 17+ e de ANDROID_HOME com build-tools e alguma plataforma android-34 ou mais nova
# (os computadores do GitHub Actions já vêm com isso).
#
# Variáveis opcionais:
#   PONTE_APP_URL        endereço do Ultra HD (a Ponte só aceita páginas desse site)
#   PONTE_VERSION_CODE   número da versão (precisa crescer a cada atualização)
#   PONTE_KEYSTORE / PONTE_KEYSTORE_PASS / PONTE_KEY_ALIAS   chave de assinatura própria
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$SDK" ] || { echo "Defina ANDROID_HOME (Android SDK)." >&2; exit 1; }
# Versões estáveis mais novas (ignora betas, como android-37.2-beta3 ou 37.0.0-rc1).
BT="$SDK/build-tools/$(ls "$SDK/build-tools" | grep -E '^[0-9]+(\.[0-9]+)*$' | sort -V | tail -1)"
ANDROID_JAR="$(ls -d "$SDK"/platforms/android-* | grep -E '/android-[0-9]+$' | sort -V | tail -1)/android.jar"
APP_URL="${PONTE_APP_URL:-https://brunsousaaires-rgb.github.io/surreal-3d-site-creator/ultra-hd/}"
ORIGIN="$(printf '%s' "$APP_URL" | sed -E 's#^(https?://[^/]+).*#\1#')"
# Minutos desde 2026-01-01: sempre cresce, então qualquer build novo instala por cima do anterior.
VERSION_CODE="${PONTE_VERSION_CODE:-$(( ($(date -u +%s) - 1767225600) / 60 ))}"
VERSION_NAME="1.0-$(date -u +%Y%m%d)"
KEYSTORE="${PONTE_KEYSTORE:-ponte-teste.keystore}"
KEYSTORE_PASS="${PONTE_KEYSTORE_PASS:-ultrahd-ponte}"
KEY_ALIAS="${PONTE_KEY_ALIAS:-ponte}"
OUT=build

echo "build-tools: $BT"
echo "plataforma:  $ANDROID_JAR"
echo "Ultra HD:    $APP_URL (origem $ORIGIN), versão $VERSION_NAME"

rm -rf "$OUT"
mkdir -p "$OUT/gen/io/github/ultrahd/ponte" "$OUT/classes"
cat > "$OUT/gen/io/github/ultrahd/ponte/BuildInfo.java" <<JAVA
package io.github.ultrahd.ponte;

/** Gerado por build-apk.sh. */
final class BuildInfo {
    static final String APP_URL = "$APP_URL";
    static final String ORIGIN = "$ORIGIN";
    static final String VERSION_NAME = "$VERSION_NAME";
    static final int VERSION_CODE = $VERSION_CODE;

    private BuildInfo() {}
}
JAVA

# targetSdk 34 de propósito: a partir do 37 (Android 17) o acesso à rede local vira permissão
# separada; até lá, apps com INTERNET continuam podendo falar com a câmera.
"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/unsigned.apk" -I "$ANDROID_JAR" --manifest AndroidManifest.xml \
  --min-sdk-version 26 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" "$OUT/res.zip"

javac -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath "$ANDROID_JAR" \
  -d "$OUT/classes" $(find src "$OUT/gen" -name '*.java')
"$BT/d8" --release --min-api 26 --lib "$ANDROID_JAR" --output "$OUT" $(find "$OUT/classes" -name '*.class')
(cd "$OUT" && zip -q unsigned.apk classes.dex)

"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "pass:$KEYSTORE_PASS" --ks-key-alias "$KEY_ALIAS" \
  --out "$OUT/ultrahd-ponte.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify --print-certs "$OUT/ultrahd-ponte.apk"

# Conferência do que foi montado (aparece no log do GitHub Actions).
"$BT/aapt2" dump badging "$OUT/ultrahd-ponte.apk" | grep -E "^(package|sdkVersion|targetSdkVersion|uses-permission|launchable-activity|application-label):"
"$BT/aapt2" dump xmltree --file AndroidManifest.xml "$OUT/ultrahd-ponte.apk" | grep -E "foregroundServiceType|scheme|E: (activity|service)"
unzip -l "$OUT/ultrahd-ponte.apk" | grep -q " classes.dex$" || { echo "faltou o classes.dex" >&2; exit 1; }
"$BT/d8" --version >/dev/null 2>&1 && echo "classes no dex: $(find "$OUT/classes" -name '*.class' | wc -l)"
ls -l "$OUT/ultrahd-ponte.apk"
