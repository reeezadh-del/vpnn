#!/usr/bin/env bash
set -euo pipefail

RUNTIME_DIR="/tmp/gitvpn-runtime"
LOCAL_PORT="${LOCAL_PORT:-10086}"
mkdir -p "$RUNTIME_DIR"

if ! command -v unzip >/dev/null 2>&1; then
  sudo apt-get update -qq && sudo apt-get install -y -qq unzip >/dev/null
fi

UUID=$(cat /proc/sys/kernel/random/uuid)
WS_SLUG="ws-$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')"
WS_PATH="/${WS_SLUG}"

if [ ! -x "$RUNTIME_DIR/xray" ]; then
  echo "[gitvpn] Downloading Xray-core into /tmp..."
  curl -fsSL -o "$RUNTIME_DIR/xray.zip" https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-64.zip
  unzip -qo "$RUNTIME_DIR/xray.zip" xray -d "$RUNTIME_DIR/"
  chmod +x "$RUNTIME_DIR/xray"
  rm -f "$RUNTIME_DIR/xray.zip"
fi

if [ ! -x "$RUNTIME_DIR/cloudflared" ]; then
  echo "[gitvpn] Downloading cloudflared into /tmp..."
  curl -fsSL -o "$RUNTIME_DIR/cloudflared" https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
  chmod +x "$RUNTIME_DIR/cloudflared"
fi

cat <<EOF >"$RUNTIME_DIR/xray.json"
{
  "log": { "loglevel": "warning" },
  "inbounds": [
    {
      "listen": "127.0.0.1",
      "port": $LOCAL_PORT,
      "protocol": "vless",
      "settings": {
        "clients": [{ "id": "$UUID", "email": "ephemeral-codespace" }],
        "decryption": "none"
      },
      "streamSettings": {
        "network": "ws",
        "security": "none",
        "wsSettings": { "path": "$WS_PATH" }
      }
    }
  ],
  "outbounds": [{ "protocol": "freedom", "tag": "direct" }]
}
EOF

pkill -f "$RUNTIME_DIR/xray" >/dev/null 2>&1 || true
pkill -f "$RUNTIME_DIR/cloudflared" >/dev/null 2>&1 || true

nohup "$RUNTIME_DIR/xray" run -c "$RUNTIME_DIR/xray.json" >"$RUNTIME_DIR/xray.log" 2>&1 &
nohup "$RUNTIME_DIR/cloudflared" tunnel --no-autoupdate --protocol http2 --url "http://127.0.0.1:$LOCAL_PORT" >"$RUNTIME_DIR/cf.log" 2>&1 &

HOST=""
for i in $(seq 1 35); do
  HOST=$(grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' "$RUNTIME_DIR/cf.log" | head -n1 | sed 's|https://||' || true)
  [ -n "$HOST" ] && break
  sleep 1
done

EGRESS_IP=$(curl -4 -s --max-time 5 https://ifconfig.me || echo "unknown")

if [ -n "$HOST" ]; then
  for j in $(seq 1 15); do
    CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "https://${HOST}${WS_PATH}" || true)
    if [ "$CODE" = "400" ] || [ "$CODE" = "200" ]; then
      break
    fi
    sleep 2
  done

  VLESS_URI="vless://${UUID}@${HOST}:443?encryption=none&security=tls&sni=${HOST}&fp=random&alpn=http%2F1.1&type=ws&host=${HOST}&path=%2F${WS_SLUG}#GitHub-Codespace"

  mkdir -p public
  cat <<JSON > public/runtime-tunnel.json
{
  "active": true,
  "host": "$HOST",
  "uuid": "$UUID",
  "wsPath": "$WS_PATH",
  "egressIp": "$EGRESS_IP",
  "vlessUri": "$VLESS_URI",
  "startedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
}
JSON

  echo ""
  echo "============================================================"
  echo "GitHub Zero-Storage VPN Active (Nothing saved to GitHub)"
  echo "Egress IPv4 : $EGRESS_IP"
  echo "VLESS URI   : $VLESS_URI"
  echo "============================================================"
else
  echo "[gitvpn] Could not obtain trycloudflare URL. Check $RUNTIME_DIR/cf.log"
fi
