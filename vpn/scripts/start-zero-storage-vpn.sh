#!/usr/bin/env bash
set -euo pipefail
umask 077

RUNTIME_DIR="/dev/shm/gitvpn-runtime"
WS_PORT="${LOCAL_PORT:-10086}"
REALITY_PORT=10443
mkdir -p "$RUNTIME_DIR"
chmod 700 "$RUNTIME_DIR"

if ! command -v unzip >/dev/null 2>&1; then
  sudo apt-get update -qq && sudo apt-get install -y -qq unzip >/dev/null
fi

UUID=$(cat /proc/sys/kernel/random/uuid)
WS_SLUG="ws-$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
WS_PATH="/${WS_SLUG}"
SHORT_ID="$(head -c 8 /dev/urandom | od -An -tx1 | tr -d ' \n')"

if [ ! -x "$RUNTIME_DIR/xray" ]; then
  echo "[gitvpn] Downloading & verifying Xray-core SHA-256 in /dev/shm..."
  curl -fsSL -o "$RUNTIME_DIR/xray.zip" https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-64.zip
  curl -fsSL -o "$RUNTIME_DIR/xray.zip.dgst" https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-64.zip.dgst
  EXPECTED_SHA=$(awk -F'= *' '/SHA2-256/{print $2; exit}' "$RUNTIME_DIR/xray.zip.dgst" | tr -d '[:space:]')
  ACTUAL_SHA=$(sha256sum "$RUNTIME_DIR/xray.zip" | awk '{print $1}')
  if [ -z "$EXPECTED_SHA" ] || [ "$EXPECTED_SHA" != "$ACTUAL_SHA" ]; then
    echo "[gitvpn] ERROR: Xray SHA-256 verification failed!"
    exit 1
  fi
  unzip -qo "$RUNTIME_DIR/xray.zip" xray -d "$RUNTIME_DIR/"
  chmod 700 "$RUNTIME_DIR/xray"
  rm -f "$RUNTIME_DIR/xray.zip" "$RUNTIME_DIR/xray.zip.dgst"
fi

KEYS=$("$RUNTIME_DIR/xray" x25519)
PRIV_KEY=$(echo "$KEYS" | sed -n '1s/.*: *//p' | tr -d '[:space:]')
PUB_KEY=$(echo "$KEYS" | sed -n '2s/.*: *//p' | tr -d '[:space:]')

cat <<EOF >"$RUNTIME_DIR/xray.json"
{
  "log": { "loglevel": "none" },
  "inbounds": [
    {
      "listen": "127.0.0.1",
      "port": $WS_PORT,
      "protocol": "vless",
      "settings": {
        "clients": [{ "id": "$UUID", "email": "ws-ephemeral" }],
        "decryption": "none"
      },
      "streamSettings": {
        "network": "ws",
        "security": "none",
        "wsSettings": { "path": "$WS_PATH" }
      },
      "sniffing": {
        "enabled": true,
        "destOverride": ["http", "tls", "quic"],
        "routeOnly": true
      }
    },
    {
      "listen": "127.0.0.1",
      "port": $REALITY_PORT,
      "protocol": "vless",
      "settings": {
        "clients": [{ "id": "$UUID", "flow": "xtls-rprx-vision", "email": "reality-ephemeral" }],
        "decryption": "none"
      },
      "streamSettings": {
        "network": "tcp",
        "security": "reality",
        "realitySettings": {
          "show": false,
          "dest": "www.microsoft.com:443",
          "xver": 0,
          "minClientVer": "1.8.0",
          "maxTimeDiff": 60000,
          "serverNames": ["www.microsoft.com"],
          "privateKey": "$PRIV_KEY",
          "shortIds": ["$SHORT_ID"]
        }
      },
      "sniffing": {
        "enabled": true,
        "destOverride": ["http", "tls", "quic"],
        "routeOnly": true
      }
    }
  ],
  "routing": {
    "domainStrategy": "IPIfNonMatch",
    "rules": [
      {
        "type": "field",
        "ip": [
          "10.0.0.0/8",
          "127.0.0.0/8",
          "169.254.0.0/16",
          "172.16.0.0/12",
          "192.168.0.0/16",
          "::1/128",
          "fc00::/7"
        ],
        "outboundTag": "block"
      },
      {
        "type": "field",
        "protocol": ["bittorrent"],
        "outboundTag": "block"
      }
    ]
  },
  "outbounds": [
    { "protocol": "freedom", "tag": "direct" },
    { "protocol": "blackhole", "tag": "block" }
  ]
}
EOF
chmod 600 "$RUNTIME_DIR/xray.json"

pkill -f "$RUNTIME_DIR/xray" >/dev/null 2>&1 || true
pkill -f "$RUNTIME_DIR/bore" >/dev/null 2>&1 || true

nohup "$RUNTIME_DIR/xray" run -c "$RUNTIME_DIR/xray.json" >/dev/null 2>&1 &
sleep 1

HOST=""
VLESS_URI=""

if [ ! -x "$RUNTIME_DIR/bore" ]; then
  BORE_URL=$(curl -fsSL --max-time 15 https://api.github.com/repos/ekzhang/bore/releases/latest \
    | grep -oE 'https://[^"]+x86_64-unknown-linux-musl\.tar\.gz' | head -n1 || true)
  if [ -n "$BORE_URL" ]; then
    curl -fsSL --max-time 25 -o "$RUNTIME_DIR/bore.tar.gz" "$BORE_URL" || true
    tar -xzf "$RUNTIME_DIR/bore.tar.gz" -C "$RUNTIME_DIR/" bore 2>/dev/null || true
    rm -f "$RUNTIME_DIR/bore.tar.gz"
    chmod 700 "$RUNTIME_DIR/bore" 2>/dev/null || true
  fi
fi

if [ -x "$RUNTIME_DIR/bore" ]; then
  nohup "$RUNTIME_DIR/bore" local "$REALITY_PORT" --to bore.pub >"$RUNTIME_DIR/bore.log" 2>&1 &
  for i in $(seq 1 15); do
    BORE_PORT=$(grep -oE 'bore\.pub:[0-9]+' "$RUNTIME_DIR/bore.log" | head -n1 | cut -d: -f2 || true)
    if [ -n "$BORE_PORT" ]; then
      HOST="bore.pub:${BORE_PORT}"
      VLESS_URI="vless://${UUID}@bore.pub:${BORE_PORT}?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PUB_KEY}&sid=${SHORT_ID}&type=tcp#GitHub-Codespace-Reality"
      break
    fi
    sleep 1
  done
fi

if [ -z "$VLESS_URI" ]; then
  nohup ssh -T -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ServerAliveInterval=30 -R 80:127.0.0.1:"$WS_PORT" nokey@localhost.run >"$RUNTIME_DIR/lhr.log" 2>&1 &
  for i in $(seq 1 18); do
    LHR_HOST=$(grep -oE '[a-zA-Z0-9-]+\.lhr\.life' "$RUNTIME_DIR/lhr.log" | head -n1 || true)
    if [ -n "$LHR_HOST" ]; then
      HOST="$LHR_HOST"
      VLESS_URI="vless://${UUID}@${LHR_HOST}:443?encryption=none&security=tls&sni=${LHR_HOST}&fp=chrome&alpn=http%2F1.1&type=ws&host=${LHR_HOST}&path=%2F${WS_SLUG}#GitHub-Codespace-WS"
      break
    fi
    sleep 1
  done
fi

EGRESS_IP=$(curl -4 -s --max-time 5 https://ifconfig.me || echo "unknown")

if [ -n "$VLESS_URI" ]; then
  echo ""
  echo "============================================================"
  echo "GitHub Zero-Storage Hardened VPN Active (RAM-Only / Zero-Log)"
  echo "Egress IPv4 : $EGRESS_IP"
  echo "VLESS URI   : $VLESS_URI"
  echo "============================================================"
else
  echo "[gitvpn] Could not start tunnel."
fi
