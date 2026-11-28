#!/bin/sh
# VoiceOS launches this with a minimal PATH (GUI apps don't read your shell
# profile), so find Bun in its usual install locations before starting.
cd "$(dirname "$0")" || exit 1
for b in "$BUN_PATH" "$(command -v bun 2>/dev/null)" "$HOME/.bun/bin/bun" /opt/homebrew/bin/bun /usr/local/bin/bun; do
  if [ -n "$b" ] && [ -x "$b" ]; then exec "$b" server.ts; fi
done
echo "Cut!: Bun not found. Install it from https://bun.sh" >&2
exit 1
