#!/data/data/com.termux/files/usr/bin/bash
cd "$(dirname "$0")"
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock

if [ -f server.pid ] && kill -0 "$(cat server.pid)" 2>/dev/null; then
  echo "Node server already running (PID $(cat server.pid))"
else
  nohup node server.js > server.log 2>&1 &
  echo $! > server.pid
  echo "Node server started (PID $(cat server.pid))"
fi
