#!/usr/bin/env bash
set -euo pipefail

# Uso: android/build.sh [--debug] [salida.apk]
# Requiere Android SDK platform 35 y build-tools 35.0.0.
#   GASTOS_KEYSTORE            (obligatorio) keystore de firma. Usa SIEMPRE el mismo: si cambia,
#                              Android no actualiza el APK y se pierden los datos.
#   GASTOS_KEY_PASSWORD_FILE   (opcional) archivo con la contrasena del keystore.
#   ANDROID_HOME               raiz del SDK (o GASTOS_PLATFORM_JAR / GASTOS_BUILD_TOOLS).
# --debug: APK con android:debuggable=true (depuracion del WebView y FLAG_DEBUGGABLE).

debug=0
args=()
for a in "$@"; do
  case "$a" in
    --debug) debug=1 ;;
    *) args+=("$a") ;;
  esac
done

project="$(cd "$(dirname "$0")/.." && pwd)"
platform="${GASTOS_PLATFORM_JAR:-${ANDROID_HOME:-}/platforms/android-35/android.jar}"
tools="${GASTOS_BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}"
key="${GASTOS_KEYSTORE:?Define GASTOS_KEYSTORE con la ruta del keystore de firma}"
signing_options=()
if [[ -n "${GASTOS_KEY_PASSWORD_FILE:-}" ]]; then
  signing_options=(--ks-pass "file:$GASTOS_KEY_PASSWORD_FILE")
fi
default_out="$project/Gastos.apk"
if [[ $debug -eq 1 ]]; then default_out="$project/Gastos-debug.apk"; fi
output="${args[0]:-$default_out}"

[[ -f "$platform" ]] || { echo "No existe android.jar: $platform (define ANDROID_HOME)" >&2; exit 1; }
[[ -x "$tools/aapt2" ]] || { echo "No hay build-tools en: $tools" >&2; exit 1; }
[[ -f "$project/app/index.html" ]] || { echo "Falta app/index.html" >&2; exit 1; }
# El WebView no lista directorios: las migraciones se importan desde este indice (lo mantiene Datos).
[[ -f "$project/app/js/db/migrations/index.js" ]] || { echo "Falta app/js/db/migrations/index.js" >&2; exit 1; }

build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
mkdir "$build/classes" "$build/dex" "$build/assets"

# Solo app/ entra al APK como assets (sin basura de macOS, notas ni pruebas).
(cd "$project/app" && find . -type f ! -name '.DS_Store' ! -name '*.md' ! -name '*.test.js' -print0 \
  | while IFS= read -r -d '' f; do mkdir -p "$build/assets/$(dirname "$f")"; cp "$f" "$build/assets/$f"; done)

link_options=()
if [[ $debug -eq 1 ]]; then link_options+=(--debug-mode); fi

"$tools/aapt2" compile --dir "$project/android/res" -o "$build/res.zip"
"$tools/aapt2" link --manifest "$project/android/AndroidManifest.xml" -I "$platform" \
  ${link_options[@]+"${link_options[@]}"} \
  -A "$build/assets" -o "$build/assets.apk" "$build/res.zip"

find "$project/android/src" -name '*.java' -print0 | xargs -0 \
  javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -classpath "$platform" -d "$build/classes"
jar cf "$build/classes.jar" -C "$build/classes" .
"$tools/d8" --lib "$platform" --min-api 30 --output "$build/dex" "$build/classes.jar"
(cd "$build/dex" && zip -q "$build/assets.apk" classes.dex)
"$tools/zipalign" -f 4 "$build/assets.apk" "$build/aligned.apk"
"$tools/apksigner" sign --v4-signing-enabled false --ks "$key" ${signing_options[@]+"${signing_options[@]}"} --out "$output" "$build/aligned.apk"
"$tools/apksigner" verify "$output"
echo "APK: $output"
