#!/bin/sh
# Compile component templates, then build the wasm cdylib.
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"
blood run tools/webc.blood -- counter --scope c0 --gen-dir gen --css-out dist
export BLOOD_WASM_LD="$PWD/tools/wasm-ld.sh"
blood build blood_web.main --target wasm32-unknown-unknown --emit cdylib -o dist/app.wasm
