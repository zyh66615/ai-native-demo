#!/usr/bin/env bash
set -euo pipefail

RUNTIME_DIR="${RUNTIME_DIR:-/tmp/arcade-grid-runtime}"
GO_CACHE_DIR="${GO_CACHE_DIR:-/tmp/arcade-grid-cache/go-build}"
RUST_TARGET_DIR="${RUST_TARGET_DIR:-/tmp/arcade-grid-cache/rust-target}"

rm -rf "${RUNTIME_DIR}" "${GO_CACHE_DIR}" "${RUST_TARGET_DIR}"
echo "removed runtime and cache directories"
