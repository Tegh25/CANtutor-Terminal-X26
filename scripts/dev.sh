#!/usr/bin/env bash
# Start the Cut! backend (FastAPI :8000) and web app (Next.js :3000).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

command -v ffmpeg >/dev/null || { echo "ffmpeg is required (brew install ffmpeg)"; exit 1; }

if [ ! -d "$ROOT/backend/.venv" ]; then
  python3 -m venv "$ROOT/backend/.venv"
  "$ROOT/backend/.venv/bin/pip" install -q -r "$ROOT/backend/requirements.txt"
fi
[ -d "$ROOT/web/node_modules" ] || (cd "$ROOT/web" && npm install)
[ -d "$ROOT/voiceos-integration/node_modules" ] || (cd "$ROOT/voiceos-integration" && bun install)

cleanup() { kill 0 2>/dev/null || true; }
trap cleanup EXIT INT TERM

(cd "$ROOT/backend" && .venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000) &
(cd "$ROOT/web" && npm run dev) &

echo ""
echo "  Cut! backend  http://localhost:8000"
echo "  Cut! editor   http://localhost:3000   (add ?dev=1 to type commands without VoiceOS)"
echo "  VoiceOS       Settings → Agent Mode → Integrations → Install from folder → voiceos-integration/"
echo ""
wait
