#!/data/data/com.termux/files/usr/bin/bash
cd "$(dirname "$0")"
if [ -f server.pid ] && kill -0 "$(cat server.pid)" 2>/dev/null; then
  kill "$(cat server.pid)" && rm -f server.pid
  echo "Node server stopped."
else
  rm -f server.pid
  echo "Node server is not running."
fi
