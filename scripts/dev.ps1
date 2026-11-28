# Start the Cut! backend (FastAPI :8000) and web app (Next.js :3000) on Windows.
#   powershell -ExecutionPolicy Bypass -File scripts\dev.ps1
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot

$py = Join-Path $Root "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
  python -m venv (Join-Path $Root "backend\.venv")
  & $py -m pip install -q -r (Join-Path $Root "backend\requirements.txt")
}
# ffmpeg: PATH, FFMPEG/FFPROBE in backend\.env, or `pip install static-ffmpeg` into the venv.
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  & $py -m pip install -q static-ffmpeg
}
if (-not (Test-Path (Join-Path $Root "web\node_modules"))) { Push-Location (Join-Path $Root "web"); npm install; Pop-Location }
if (-not (Test-Path (Join-Path $Root "voiceos-integration\node_modules"))) { Push-Location (Join-Path $Root "voiceos-integration"); bun install; Pop-Location }

$backend = Start-Process -PassThru -NoNewWindow -WorkingDirectory (Join-Path $Root "backend") $py `
  -ArgumentList "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000", "--ws-max-size", "65536"
$web = Start-Process -PassThru -NoNewWindow -WorkingDirectory (Join-Path $Root "web") "npm.cmd" -ArgumentList "run", "dev"

Write-Host ""
Write-Host "  Cut! backend  http://localhost:8000"
Write-Host "  Cut! editor   http://localhost:3000   (add ?dev=1 to type commands without VoiceOS)"
Write-Host "  Press Ctrl+C to stop."
try { Wait-Process -Id $backend.Id, $web.Id } finally {
  Stop-Process -Id $backend.Id -ErrorAction SilentlyContinue
  Stop-Process -Id $web.Id -ErrorAction SilentlyContinue
}
