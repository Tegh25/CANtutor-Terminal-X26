#!/usr/bin/env bash
# Generate a ~20 s talking-head-style test clip with real speech and dead air
# (long pauses for "remove the dead air" to cut), using macOS `say` (no camera needed). Output: samples/demo.mp4
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/samples"; mkdir -p "$OUT"
TMP="$(mktemp -d)"
say -v Samantha -r 175 -o "$TMP/a.aiff" "So, today I'm going to show you the fastest way to edit a video."
say -v Samantha -r 175 -o "$TMP/b.aiff" "Most editors make you learn a timeline. That takes forever."
say -v Samantha -r 175 -o "$TMP/c.aiff" "And the price? It's completely free. That's insane."
say -v Samantha -r 175 -o "$TMP/d.aiff" "So watch this. You just talk, and it cuts."
ffmpeg -v error -y -f lavfi -i "anullsrc=r=44100:cl=mono" -t 1.8 "$TMP/gap.aiff"
ffmpeg -v error -y -i "$TMP/a.aiff" -i "$TMP/gap.aiff" -i "$TMP/b.aiff" -i "$TMP/gap.aiff" -i "$TMP/c.aiff" \
  -i "$TMP/gap.aiff" -i "$TMP/d.aiff" -filter_complex "concat=n=7:v=0:a=1[a]" -map "[a]" -ar 44100 "$TMP/voice.wav"
DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP/voice.wav")
ffmpeg -v error -y -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=$DUR" -i "$TMP/voice.wav" \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "$OUT/demo.mp4"
rm -rf "$TMP"
echo "Wrote $OUT/demo.mp4 (${DUR}s)"
