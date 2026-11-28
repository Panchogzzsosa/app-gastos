#!/usr/bin/env bash
# Compila y ejecuta las pruebas puras (sin Android) del validador SQL.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT
javac -encoding UTF-8 -d "$out" "$here/../src/mx/gastos/app/SqlGuard.java" "$here/SqlGuardTest.java"
java -cp "$out" mx.gastos.app.SqlGuardTest
