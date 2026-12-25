#!/bin/bash
# Double-click to run Attendly on a local server: http://localhost:8080
cd "$(dirname "$0")"
PORT=8080
while lsof -i :$PORT >/dev/null 2>&1; do PORT=$((PORT+1)); done
URL="http://localhost:$PORT"
echo "Attendly running at $URL  (close this window or press Ctrl+C to stop)"
( sleep 1; open -a "Google Chrome" "$URL" 2>/dev/null || open "$URL" ) &
if command -v python3 >/dev/null 2>&1 && python3 -c "import http.server" 2>/dev/null; then
  python3 -m http.server $PORT --bind 127.0.0.1
else
  npx --yes http-server -p $PORT -a 127.0.0.1 -c-1
fi
