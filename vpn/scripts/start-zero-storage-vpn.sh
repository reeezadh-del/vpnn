#!/usr/bin/env bash
set -euo pipefail
umask 077

RUNTIME_DIR="/dev/shm/gitvpn-runtime"
ROUTER_PORT="${LOCAL_PORT:-10086}"
WS_PORT=10091
HU_PORT=10092
XHTTP_PORT=10093
TROJAN_PORT=10094
REALITY_PORT=10443
mkdir -p "$RUNTIME_DIR"
chmod 700 "$RUNTIME_DIR"

if ! command -v unzip >/dev/null 2>&1; then
  sudo apt-get update -qq && sudo apt-get install -y -qq unzip >/dev/null
fi

UUID=$(cat /proc/sys/kernel/random/uuid)
TROJAN_PASS="$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
SLUG="$(head -c 5 /dev/urandom | od -An -tx1 | tr -d ' \n')"
WS_PATH="/w${SLUG}"
HU_PATH="/u${SLUG}"
XHTTP_PATH="/x${SLUG}"
TROJAN_PATH="/t${SLUG}"
SHORT_ID="$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')"

if [ ! -x "$RUNTIME_DIR/xray" ]; then
  echo "[gitvpn] Downloading & verifying Xray-core SHA-256 in /dev/shm..."
  curl -fsSL -o "$RUNTIME_DIR/xray.zip" https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-64.zip
  curl -fsSL -o "$RUNTIME_DIR/xray.zip.dgst" https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-64.zip.dgst || true
  if [ -s "$RUNTIME_DIR/xray.zip.dgst" ]; then
    EXPECTED_SHA=$(grep -iE 'sha2?-?256' "$RUNTIME_DIR/xray.zip.dgst" | grep -oE '[0-9a-fA-F]{64}' | head -n1 | tr '[:upper:]' '[:lower:]' || true)
    ACTUAL_SHA=$(sha256sum "$RUNTIME_DIR/xray.zip" | awk '{print $1}' | tr '[:upper:]' '[:lower:]')
    if [ -n "$EXPECTED_SHA" ] && [ "$EXPECTED_SHA" != "$ACTUAL_SHA" ]; then
      echo "[gitvpn] ERROR: Xray SHA-256 verification failed!"
      exit 1
    fi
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
      "port": $ROUTER_PORT,
      "protocol": "vless",
      "settings": {
        "clients": [{ "id": "$UUID", "email": "router-ephemeral" }],
        "decryption": "none",
        "fallbacks": [
          { "path": "$XHTTP_PATH", "dest": $XHTTP_PORT },
          { "path": "$HU_PATH", "dest": $HU_PORT },
          { "path": "$TROJAN_PATH", "dest": $TROJAN_PORT },
          { "path": "$WS_PATH", "dest": $WS_PORT },
          { "dest": $WS_PORT }
        ]
      },
      "streamSettings": {
        "network": "tcp",
        "security": "none"
      }
    },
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
      "port": $HU_PORT,
      "protocol": "vless",
      "settings": {
        "clients": [{ "id": "$UUID", "email": "hu-ephemeral" }],
        "decryption": "none"
      },
      "streamSettings": {
        "network": "httpupgrade",
        "security": "none",
        "httpupgradeSettings": { "path": "$HU_PATH" }
      },
      "sniffing": {
        "enabled": true,
        "destOverride": ["http", "tls", "quic"],
        "routeOnly": true
      }
    },
    {
      "listen": "127.0.0.1",
      "port": $XHTTP_PORT,
      "protocol": "vless",
      "settings": {
        "clients": [{ "id": "$UUID", "email": "xhttp-ephemeral" }],
        "decryption": "none"
      },
      "streamSettings": {
        "network": "xhttp",
        "security": "none",
        "xhttpSettings": { "mode": "auto", "path": "$XHTTP_PATH" }
      },
      "sniffing": {
        "enabled": true,
        "destOverride": ["http", "tls", "quic"],
        "routeOnly": true
      }
    },
    {
      "listen": "127.0.0.1",
      "port": $TROJAN_PORT,
      "protocol": "trojan",
      "settings": {
        "clients": [{ "password": "$TROJAN_PASS", "email": "trojan-ephemeral" }]
      },
      "streamSettings": {
        "network": "ws",
        "security": "none",
        "wsSettings": { "path": "$TROJAN_PATH" }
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

nohup "$RUNTIME_DIR/xray" run -c "$RUNTIME_DIR/xray.json" >/dev/null 2>&1 </dev/null &
sleep 1

SSH_KEX_OPTS=()
SUPPORTED_KEX=$(ssh -Q kex 2>/dev/null || true)
KEX_PREF=""
for alg in mlkem768x25519-sha256 sntrup761x25519-sha512@openssh.com curve25519-sha256 curve25519-sha256@libssh.org; do
  if printf '%s\n' "$SUPPORTED_KEX" | grep -qx "$alg"; then
    KEX_PREF="${KEX_PREF:+${KEX_PREF},}${alg}"
  fi
done
if [ -n "$KEX_PREF" ]; then
  SSH_KEX_OPTS=(-o "KexAlgorithms=${KEX_PREF}")
fi

VLESS_URIS=""

# Pinggy HTTPS multi-protocol (VLESS XHTTP + HTTPUpgrade + Trojan WS + VLESS WS)
(while sleep 3600; do :; done) | nohup ssh -p 443 -T "${SSH_KEX_OPTS[@]}" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -R "0:127.0.0.1:${ROUTER_PORT}" free.pinggy.io >"$RUNTIME_DIR/pinggy_ws.log" 2>&1 &
for i in $(seq 1 15); do
  PINGGY_WS_HOST=$(grep -oE 'https://[a-zA-Z0-9.-]+\.(a\.free\.)?pinggy\.link' "$RUNTIME_DIR/pinggy_ws.log" | head -n1 | sed 's|https://||' || true)
  if [ -n "$PINGGY_WS_HOST" ]; then
    VLESS_URIS="${VLESS_URIS}vless://${UUID}@${PINGGY_WS_HOST}:443?encryption=none&security=tls&sni=${PINGGY_WS_HOST}&fp=chrome&type=xhttp&mode=auto&host=${PINGGY_WS_HOST}&path=%2F${XHTTP_PATH#/}#Codespace-XHTTP\n"
    VLESS_URIS="${VLESS_URIS}vless://${UUID}@${PINGGY_WS_HOST}:443?encryption=none&security=tls&sni=${PINGGY_WS_HOST}&fp=chrome&alpn=http%2F1.1&type=httpupgrade&host=${PINGGY_WS_HOST}&path=%2F${HU_PATH#/}#Codespace-HTTPUpgrade\n"
    VLESS_URIS="${VLESS_URIS}trojan://${TROJAN_PASS}@${PINGGY_WS_HOST}:443?security=tls&sni=${PINGGY_WS_HOST}&fp=chrome&alpn=http%2F1.1&type=ws&host=${PINGGY_WS_HOST}&path=%2F${TROJAN_PATH#/}#Codespace-Trojan\n"
    VLESS_URIS="${VLESS_URIS}vless://${UUID}@${PINGGY_WS_HOST}:443?encryption=none&security=tls&sni=${PINGGY_WS_HOST}&fp=chrome&alpn=http%2F1.1&type=ws&host=${PINGGY_WS_HOST}&path=%2F${WS_PATH#/}#Codespace-WS\n"
    break
  fi
  sleep 1
done

# Pinggy Raw TCP (VLESS + REALITY + XTLS-Vision)
(while sleep 3600; do :; done) | nohup ssh -p 443 -T "${SSH_KEX_OPTS[@]}" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -R "0:127.0.0.1:${REALITY_PORT}" tcp@free.pinggy.io >"$RUNTIME_DIR/pinggy.log" 2>&1 &
for i in $(seq 1 15); do
  PINGGY_ADDR=$(grep -oE 'tcp://[a-zA-Z0-9.-]+:[0-9]+' "$RUNTIME_DIR/pinggy.log" | head -n1 | sed 's|tcp://||' || true)
  if [ -n "$PINGGY_ADDR" ]; then
    PINGGY_HOST="${PINGGY_ADDR%%:*}"
    PINGGY_PORT="${PINGGY_ADDR##*:}"
    if timeout 4 bash -c "exec 9<>/dev/tcp/${PINGGY_HOST}/${PINGGY_PORT}" >/dev/null 2>&1; then
      VLESS_URIS="${VLESS_URIS}vless://${UUID}@${PINGGY_HOST}:${PINGGY_PORT}?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PUB_KEY}&sid=${SHORT_ID}&type=tcp#Codespace-Reality\n"
      break
    fi
  fi
  sleep 1
done

# Bore TCP fallback
if [ ! -x "$RUNTIME_DIR/bore" ]; then
  BORE_TAG=$(curl -fsSLI --max-time 15 -o /dev/null -w '%{url_effective}' https://github.com/ekzhang/bore/releases/latest 2>/dev/null | sed 's|.*/||' || true)
  if [ -n "$BORE_TAG" ] && [[ "$BORE_TAG" == v* ]]; then
    BORE_URL="https://github.com/ekzhang/bore/releases/download/${BORE_TAG}/bore-${BORE_TAG}-x86_64-unknown-linux-musl.tar.gz"
    curl -fsSL --max-time 25 -o "$RUNTIME_DIR/bore.tar.gz" "$BORE_URL" || true
    tar -xzf "$RUNTIME_DIR/bore.tar.gz" -C "$RUNTIME_DIR/" bore 2>/dev/null || true
    rm -f "$RUNTIME_DIR/bore.tar.gz"
    chmod 700 "$RUNTIME_DIR/bore" 2>/dev/null || true
  fi
fi

if [ -x "$RUNTIME_DIR/bore" ]; then
  nohup "$RUNTIME_DIR/bore" local "$REALITY_PORT" --to bore.pub >"$RUNTIME_DIR/bore.log" 2>&1 </dev/null &
  for i in $(seq 1 15); do
    BORE_PORT=$(grep -oE 'bore\.pub:[0-9]+' "$RUNTIME_DIR/bore.log" | head -n1 | cut -d: -f2 || true)
    if [ -n "$BORE_PORT" ] && timeout 4 bash -c "exec 9<>/dev/tcp/bore.pub/${BORE_PORT}" >/dev/null 2>&1; then
      VLESS_URIS="${VLESS_URIS}vless://${UUID}@bore.pub:${BORE_PORT}?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PUB_KEY}&sid=${SHORT_ID}&type=tcp#Codespace-Bore-Reality\n"
      break
    fi
    sleep 1
  done
fi

EGRESS_IP=$(curl -4 -s --max-time 5 https://ifconfig.me || echo "unknown")

if [ -n "$VLESS_URIS" ]; then
  echo ""
  echo "============================================================"
  echo "GitHub Zero-Storage Multi-Protocol VPN Active (RAM-Only)"
  echo "Protocols   : XHTTP, HTTPUpgrade, Reality+Vision, Trojan, WS"
  echo "Egress IPv4 : $EGRESS_IP"
  printf "%b" "$VLESS_URIS"
  echo "============================================================"
else
  echo "[gitvpn] Could not start verified tunnel."
fi
