#!/usr/bin/env bash
# Testes do núcleo (protocolo da câmera e conta de cor) no computador, sem Android.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf build/test && mkdir -p build/test
javac -Xlint:-options -source 8 -target 8 -encoding UTF-8 -d build/test $(find core test -name '*.java')
java -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -ea -cp build/test TwbTests
