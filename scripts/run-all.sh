#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="/Users/zyh/Code"
RUNTIME_DIR="${RUNTIME_DIR:-/tmp/arcade-grid-runtime}"
LOG_DIR="${RUNTIME_DIR}/logs"
PID_DIR="${RUNTIME_DIR}/pids"

mkdir -p "${LOG_DIR}" "${PID_DIR}"

start_service() {
  local name="$1"
  local command="$2"
  local log_file="${LOG_DIR}/${name}.log"
  local pid_file="${PID_DIR}/${name}.pid"

  if [[ -f "${pid_file}" ]]; then
    local existing_pid
    existing_pid="$(cat "${pid_file}")"
    if kill -0 "${existing_pid}" >/dev/null 2>&1; then
      echo "${name} is already running with PID ${existing_pid}"
      return
    fi
    rm -f "${pid_file}"
  fi

  nohup bash -lc "${command}" >"${log_file}" 2>&1 &
  local pid=$!
  echo "${pid}" >"${pid_file}"
  echo "started ${name} with PID ${pid}, log: ${log_file}"
}

start_service "frontend" "cd ${ROOT_DIR}/frontend && python3 -u -m http.server 8080 --bind 127.0.0.1"
start_service "go" "cd ${ROOT_DIR} && ./scripts/run-go-snake.sh"
start_service "python" "cd ${ROOT_DIR}/python/snake-api && python3 -u server.py"
start_service "rust" "cd ${ROOT_DIR} && ./scripts/run-rust-snake.sh"
start_service "node" "cd ${ROOT_DIR}/node/snake-api && node server.js"

echo
echo "frontend: http://127.0.0.1:8080"
echo "logs dir: ${LOG_DIR}"
echo "pid dir: ${PID_DIR}"
