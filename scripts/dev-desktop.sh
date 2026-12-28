#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_PORT="${CMS_LOCAL_PORT:-13579}"
WEB_PORT="${CMS_VITE_PORT:-5173}"

export CMS_LOCAL_PORT="$API_PORT"
export CMS_DEV_WEB_URL="http://127.0.0.1:${WEB_PORT}"
export VITE_PROXY_TARGET="http://127.0.0.1:${API_PORT}"

VITE_PID=""
cleanup() {
  if [[ -n "$VITE_PID" ]] && kill -0 "$VITE_PID" 2>/dev/null; then
    kill "$VITE_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "[dev-desktop] Starting Vite HMR on :${WEB_PORT} (proxying /api -> :${API_PORT})..."
(
  cd "${ROOT_DIR}/web"
  npx vite --host 127.0.0.1 --port "${WEB_PORT}"
) &
VITE_PID=$!

for _ in $(seq 1 40); do
  if curl -s "http://127.0.0.1:${WEB_PORT}/" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

echo "[dev-desktop] Launching Tauri desktop shell..."
cd "${ROOT_DIR}/desktop"
npx tauri dev --no-watch
