GO_CACHE_DIR := /tmp/arcade-grid-cache/go-build
RUST_TARGET_DIR := /tmp/arcade-grid-cache/rust-target

.PHONY: run-go run-python run-rust run-node serve-frontend run-all stop-all clean-cache clean-runtime

run-go:
	mkdir -p $(GO_CACHE_DIR)
	cd /Users/zyh/Code/golang/snake-api && \
	GOPROXY=https://goproxy.cn,direct \
	GOSUMDB=sum.golang.google.cn \
	GOCACHE=$(GO_CACHE_DIR) \
	go run .

run-python:
	cd /Users/zyh/Code/python/snake-api && python3 server.py

run-rust:
	mkdir -p $(RUST_TARGET_DIR)
	cd /Users/zyh/Code/rust/snake-api && CARGO_TARGET_DIR=$(RUST_TARGET_DIR) cargo run --release

run-node:
	cd /Users/zyh/Code/node/snake-api && node server.js

serve-frontend:
	cd /Users/zyh/Code/frontend && python3 -m http.server 8080

run-all:
	cd /Users/zyh/Code && ./scripts/run-all.sh

stop-all:
	cd /Users/zyh/Code && ./scripts/stop-all.sh

clean-cache:
	rm -rf $(GO_CACHE_DIR) $(RUST_TARGET_DIR)

clean-runtime:
	cd /Users/zyh/Code && ./scripts/clean-runtime.sh
