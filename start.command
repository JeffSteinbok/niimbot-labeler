#!/bin/bash
# Double-click to launch the label app in Chrome.
cd "$(dirname "$0")"
PORT=8765
if ! lsof -i :$PORT >/dev/null 2>&1; then
  python3 -m http.server $PORT --bind 127.0.0.1 >/dev/null 2>&1 &
  sleep 0.5
fi
open -a "Google Chrome" "http://localhost:$PORT/"
