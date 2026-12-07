#!/data/data/com.termux/files/usr/bin/bash
set -e

cd "$(dirname "$0")"

echo "==> Updating Termux package list..."
pkg update -y

echo "==> Installing Node.js, cloudflared, and DNS tools..."
pkg install -y nodejs cloudflared resolv-conf

# Ensure Termux resolv.conf has working DNS servers for cloudflared
if [ ! -f "$PREFIX/etc/resolv.conf" ] || [ ! -s "$PREFIX/etc/resolv.conf" ]; then
  printf "nameserver 1.1.1.1\nnameserver 8.8.8.8\n" > "$PREFIX/etc/resolv.conf"
fi

echo "==> Installing npm dependencies..."
npm install

echo "==> Ensuring data/db.json exists..."
mkdir -p data
if [ ! -f data/db.json ]; then
  cat << 'DBEOF' > data/db.json
{
  "challenges": [],
  "archived": [],
  "deleted": [],
  "notifications": [],
  "results": {},
  "users": [],
  "sessions": {},
  "studentStats": {}
}
DBEOF
fi

chmod +x start.sh stop.sh 2>/dev/null || true

echo "==> All Termux dependencies installed!"
