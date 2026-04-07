#!/usr/bin/env bash
set -euo pipefail

GO_CACHE_DIR="${GO_CACHE_DIR:-/tmp/arcade-grid-cache/go-build}"
mkdir -p "${GO_CACHE_DIR}"

cd /Users/zyh/Code/golang/snake-api
GOPROXY="${GOPROXY:-https://goproxy.cn,direct}" \
GOSUMDB="${GOSUMDB:-sum.golang.google.cn}" \
GOCACHE="${GO_CACHE_DIR}" \
go run .
