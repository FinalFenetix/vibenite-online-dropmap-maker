#!/usr/bin/env bash
# Vibenite Drop Maps - start on macOS / Linux:  ./start.sh
cd "$(dirname "$0")"
PORT="${PORT:-3000}"; export PORT
command -v node >/dev/null || { echo "Node.js is not installed. Get the LTS version from https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm install --omit=dev || exit 1
if command -v cloudflared >/dev/null; then
  echo "Starting a free Cloudflare tunnel; send friends the https://....trycloudflare.com link it prints."
  cloudflared tunnel --url http://localhost:$PORT &
  TUNNEL=$!
  trap 'kill $TUNNEL 2>/dev/null' EXIT
else
  echo "Tip: install cloudflared to share over the internet (see README)."
fi
npm start
