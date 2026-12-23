#!/bin/sh
# Blood builds wasm32-unknown-unknown with unresolved `extern service` imports allowed.
exec wasm-ld "$@" --allow-undefined
