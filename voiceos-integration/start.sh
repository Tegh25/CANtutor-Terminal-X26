#!/bin/sh
# Optional manual launcher. VoiceOS itself runs `bun server.ts` with its own
# bundled Bun; use this script only to start the server outside VoiceOS with a
# minimal PATH. It finds Bun in its usual install locations.
cd "$(dirname "$0")" || exit 1
for b in "$BUN_PATH" "$(command -v bun 2>/dev/null)" "$HOME/.bun/bin/bun" /opt/homebrew/bin/bun /usr/local/bin/bun; do
  if [ -n "$b" ] && [ -x "$b" ]; then exec "$b" server.ts; fi
done
echo "Cut!: Bun not found. Install it from https://bun.sh" >&2
exit 1
