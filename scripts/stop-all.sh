#!/usr/bin/env bash
set -euo pipefail

RUNTIME_DIR="${RUNTIME_DIR:-/tmp/arcade-grid-runtime}"
PID_DIR="${RUNTIME_DIR}/pids"
if [[ ! -d "${PID_DIR}" ]]; then
  echo "no pid directory found: ${PID_DIR}"
else
  for pid_file in "${PID_DIR}"/*.pid; do
    [[ -e "${pid_file}" ]] || continue
    pid="$(cat "${pid_file}")"
    name="$(basename "${pid_file}" .pid)"
    if kill -0 "${pid}" >/dev/null 2>&1; then
      kill "${pid}" >/dev/null 2>&1 || true
      echo "stopped ${name} (${pid})"
    else
      echo "${name} pid ${pid} not running"
    fi
    rm -f "${pid_file}"
  done
fi

for port in 8080 8081 8082 8083 8084; do
  if ! command -v lsof >/dev/null 2>&1; then
    break
  fi

  while IFS= read -r pid; do
    [[ -n "${pid}" ]] || continue
    kill "${pid}" >/dev/null 2>&1 || true
    echo "stopped port ${port} owner (${pid})"
  done < <(lsof -ti tcp:"${port}" 2>/dev/null || true)
done
