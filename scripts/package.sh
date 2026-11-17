#!/bin/sh
# Builds the Chrome Web Store upload zip in dist/ (manifest.json at the zip root).
set -eu
cd "$(dirname "$0")/.."
VERSION=$(python3 -c "import json;print(json.load(open('extension/manifest.json'))['version'])")
OUT="dist/old-studio-analytics-$VERSION.zip"
mkdir -p dist && rm -f "$OUT"
(cd extension && zip -qrX "../$OUT" . -x '.*' -x '*/.*')
echo "$OUT"
unzip -l "$OUT"
