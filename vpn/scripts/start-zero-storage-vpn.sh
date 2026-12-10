#!/usr/bin/env bash
set -euo pipefail
umask 077

RUNTIME_DIR="/dev/shm/gitvpn-runtime"
WS_PORT="${LOCAL_PORT:-10086}"
PQ_WS_PORT=10087
REALITY_PORT=10443
PQ_REALITY_PORT=10444
mkdir -p "$RUNTIME_DIR"
chmod 700 "$RUNTIME_DIR"

if ! command -v unzip >/dev/null 2>&1; then
  sudo apt-get update -qq && sudo apt-get install -y -qq unzip >/dev/null
fi

UUID=$(cat /proc/sys/kernel/random/uuid)
WS_SLUG="ws-$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
WS_PATH="/${WS_SLUG}"
PQ_WS_PATH="/pq-${WS_SLUG}"
SHORT_ID="$(head -c 8 /dev/urandom | od -An -tx1 | tr -d ' \n')"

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

PQ_ACTIVE=0
PQ_DEC=""
PQ_ENC=""
VLESS_ENC_OUT=$("$RUNTIME_DIR/xray" vlessenc 2>/dev/null || true)
if [ -n "$VLESS_ENC_OUT" ]; then
  PQ_BLOCK=$(printf '%s\n' "$VLESS_ENC_OUT" | awk '/ML-KEM-768/{flag=1} flag{print}')
  PQ_DEC=$(printf '%s\n' "$PQ_BLOCK" | sed -n 's/.*"decryption":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1 | tr -d '[:space:]' || true)
  PQ_ENC=$(printf '%s\n' "$PQ_BLOCK" | sed -n 's/.*"encryption":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1 | tr -d '[:space:]' || true)
  if [ -z "$PQ_DEC" ] || [ -z "$PQ_ENC" ]; then
    PQ_DEC=$(printf '%s\n' "$VLESS_ENC_OUT" | sed -n 's/.*"decryption":[[:space:]]*"\([^"]*\)".*/\1/p' | tail -n1 | tr -d '[:space:]' || true)
    PQ_ENC=$(printf '%s\n' "$VLESS_ENC_OUT" | sed -n 's/.*"encryption":[[:space:]]*"\([^"]*\)".*/\1/p' | tail -n1 | tr -d '[:space:]' || true)
  fi
fi

if [[ "${PQ_DEC:-}" == mlkem768x25519plus.* ]] && [[ "${PQ_ENC:-}" == mlkem768x25519plus.* ]]; then
  PQ_ACTIVE=1
fi

write_xray_config() {
  local include_pq="$1"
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
    }$(if [ "$include_pq" -eq 1 ]; then cat <<PQEOF
,
    {
      "listen": "127.0.0.1",
      "port": $PQ_WS_PORT,
      "protocol": "vless",
      "settings": {
        "clients": [{ "id": "$UUID", "email": "ws-pq-mlkem768" }],
        "decryption": "$PQ_DEC"
      },
      "streamSettings": {
        "network": "ws",
        "security": "none",
        "wsSettings": { "path": "$PQ_WS_PATH" }
      },
      "sniffing": {
        "enabled": true,
        "destOverride": ["http", "tls", "quic"],
        "routeOnly": true
      }
    },
    {
      "listen": "127.0.0.1",
      "port": $PQ_REALITY_PORT,
      "protocol": "vless",
      "settings": {
        "clients": [{ "id": "$UUID", "flow": "xtls-rprx-vision", "email": "reality-pq-mlkem768" }],
        "decryption": "$PQ_DEC"
      },
      "streamSettings": {
        "network": "tcp",
        "security": "reality",
        "realitySettings": {
          "show": false,
          "dest": "www.microsoft.com:443",
          "xver": 0,
          "minClientVer": "25.8.0",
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
PQEOF
fi)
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
}

write_xray_config "$PQ_ACTIVE"
if [ "$PQ_ACTIVE" -eq 1 ] && ! "$RUNTIME_DIR/xray" run -test -c "$RUNTIME_DIR/xray.json" >/dev/null 2>&1; then
  PQ_ACTIVE=0
  write_xray_config 0
fi

pkill -f "$RUNTIME_DIR/xray" >/dev/null 2>&1 || true
pkill -f "$RUNTIME_DIR/bore" >/dev/null 2>&1 || true

nohup "$RUNTIME_DIR/xray" run -c "$RUNTIME_DIR/xray.json" >/dev/null 2>&1 &
sleep 1

PQ_ENC_URL=""
if [ "$PQ_ACTIVE" -eq 1 ]; then
  PQ_ENC_URL=$(python3 -c 'import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1], safe=""))' "$PQ_ENC" 2>/dev/null || printf '%s' "$PQ_ENC")
fi

VLESS_URIS=""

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
  if [ "$PQ_ACTIVE" -eq 1 ]; then
    nohup "$RUNTIME_DIR/bore" local "$PQ_REALITY_PORT" --to bore.pub >"$RUNTIME_DIR/bore_pq.log" 2>&1 &
    for i in $(seq 1 15); do
      BORE_PQ_PORT=$(grep -oE 'bore\.pub:[0-9]+' "$RUNTIME_DIR/bore_pq.log" | head -n1 | cut -d: -f2 || true)
      if [ -n "$BORE_PQ_PORT" ]; then
        VLESS_URIS="${VLESS_URIS}vless://${UUID}@bore.pub:${BORE_PQ_PORT}?encryption=${PQ_ENC_URL}&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PUB_KEY}&sid=${SHORT_ID}&type=tcp#GitHub-Codespace-PQ-MLKEM768\n"
        break
      fi
      sleep 1
    done
  fi

  nohup "$RUNTIME_DIR/bore" local "$REALITY_PORT" --to bore.pub >"$RUNTIME_DIR/bore.log" 2>&1 &
  for i in $(seq 1 15); do
    BORE_PORT=$(grep -oE 'bore\.pub:[0-9]+' "$RUNTIME_DIR/bore.log" | head -n1 | cut -d: -f2 || true)
    if [ -n "$BORE_PORT" ]; then
      VLESS_URIS="${VLESS_URIS}vless://${UUID}@bore.pub:${BORE_PORT}?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PUB_KEY}&sid=${SHORT_ID}&type=tcp#GitHub-Codespace-Reality\n"
      break
    fi
    sleep 1
  done
fi

if [ -z "$VLESS_URIS" ]; then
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

  TARGET_PORT="$WS_PORT"
  TARGET_PATH="%2F${WS_SLUG}"
  TARGET_ENC="none"
  if [ "$PQ_ACTIVE" -eq 1 ]; then
    TARGET_PORT="$PQ_WS_PORT"
    TARGET_PATH="%2Fpq-${WS_SLUG}"
    TARGET_ENC="$PQ_ENC_URL"
  fi

  nohup ssh -T "${SSH_KEX_OPTS[@]}" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ServerAliveInterval=30 -R 80:127.0.0.1:"$TARGET_PORT" nokey@localhost.run >"$RUNTIME_DIR/lhr.log" 2>&1 &
  for i in $(seq 1 18); do
    LHR_HOST=$(grep -oE '[a-zA-Z0-9-]+\.lhr\.life' "$RUNTIME_DIR/lhr.log" | head -n1 || true)
    if [ -n "$LHR_HOST" ]; then
      VLESS_URIS="${VLESS_URIS}vless://${UUID}@${LHR_HOST}:443?encryption=${TARGET_ENC}&security=tls&sni=${LHR_HOST}&fp=chrome&alpn=http%2F1.1&type=ws&host=${LHR_HOST}&path=${TARGET_PATH}#GitHub-Codespace-WS\n"
      break
    fi
    sleep 1
  done
fi

EGRESS_IP=$(curl -4 -s --max-time 5 https://ifconfig.me || echo "unknown")

if [ -n "$VLESS_URIS" ]; then
  echo ""
  echo "============================================================"
  echo "GitHub Zero-Storage Post-Quantum VPN Active (RAM-Only / Zero-Log)"
  echo "PQC Suite   : $([ "$PQ_ACTIVE" -eq 1 ] && echo 'ML-KEM-768 + X25519 (NIST FIPS 203)' || echo 'X25519 Reality')"
  echo "Egress IPv4 : $EGRESS_IP"
  printf "%b" "$VLESS_URIS"
  echo "============================================================"
else
  echo "[gitvpn] Could not start tunnel."
fi
