#!/bin/sh
# Downloads the free Kokoro voice model (~350 MB) into the given folder.
set -e
DIR="${1:-voice/models}"
mkdir -p "$DIR"
BASE=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
[ -s "$DIR/kokoro.onnx" ] || curl -fsSL -o "$DIR/kokoro.onnx" "$BASE/kokoro-v1.0.onnx"
[ -s "$DIR/voices.bin" ] || curl -fsSL -o "$DIR/voices.bin" "$BASE/voices-v1.0.bin"
echo "Kokoro voice ready in $DIR"
