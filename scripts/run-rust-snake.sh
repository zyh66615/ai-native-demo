#!/usr/bin/env bash
set -euo pipefail

RUST_TARGET_DIR="${RUST_TARGET_DIR:-/tmp/arcade-grid-cache/rust-target}"
mkdir -p "${RUST_TARGET_DIR}"

cd /Users/zyh/Code/rust/snake-api
CARGO_TARGET_DIR="${RUST_TARGET_DIR}" cargo run --release
