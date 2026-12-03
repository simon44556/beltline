#!/bin/sh
# Serve this folder on localhost (Web Bluetooth needs https or localhost) and open it in Chrome.
# Stop with Ctrl+C.
set -e
cd "$(dirname "$0")"
PORT="${PORT:-8765}"
URL="http://localhost:$PORT/"
( sleep 1; open -a "Google Chrome" "$URL" 2>/dev/null || open "$URL" ) &
echo "PitPat controller: $URL  (Ctrl+C to stop)"
exec python3 -m http.server "$PORT" --bind 127.0.0.1
