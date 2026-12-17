#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  npm install
fi

if [ ! -d "dist" ]; then
  echo "Building Luna app..."
  npm run build
fi

echo "Starting Luna local server on http://localhost:3000 ..."
NODE_ENV=production npm start &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

sleep 2
if command -v google-chrome >/dev/null 2>&1; then
  google-chrome --app=http://localhost:3000 >/dev/null 2>&1 &
elif command -v chromium >/dev/null 2>&1; then
  chromium --app=http://localhost:3000 >/dev/null 2>&1 &
elif command -v open >/dev/null 2>&1; then
  open -na "Google Chrome" --args --app=http://localhost:3000 2>/dev/null || open http://localhost:3000
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open http://localhost:3000
fi

wait $SERVER_PID
