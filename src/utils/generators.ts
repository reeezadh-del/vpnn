import type {
  ClientConnectionArtifact,
  GeneratedRepoFile,
  RuntimeTunnelStatus,
  VpnConfigState,
} from '../types/vpn';

function sanitizeSlug(input: string, fallback: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

export function generateRepoFiles(config: VpnConfigState): GeneratedRepoFile[] {
  const duration = Math.min(Math.max(config.actionsDurationMinutes, 10), 350);

  const devcontainerContent = `{
  "name": "GitVPN Zero-Storage Studio",
  "image": "mcr.microsoft.com/devcontainers/base:ubuntu",
  "features": {
    "ghcr.io/devcontainers/features/node:1": {
      "version": "22"
    }
  },
  "forwardPorts": [3000],
  "portsAttributes": {
    "3000": {
      "label": "GitVPN Studio UI",
      "onAutoForward": "openBrowser"
    }
  },
  "postCreateCommand": "npm install",
  "postStartCommand": "bash vpn/scripts/start-zero-storage-vpn.sh & npm run dev"
}
`;

  const workflowContent = `name: Run Zero-Storage VPN Node

on:
  push:
    branches:
      - main
      - master
  workflow_dispatch:
    inputs:
      duration_minutes:
        description: 'Duration in minutes (10-350)'
        required: true
        default: '${duration}'

jobs:
  verify-ready:
    if: github.event_name == 'push'
    name: Ready Check
    runs-on: ubuntu-latest
    steps:
      - name: Workflow Ready Notice
        run: |
          {
            echo "## Zero-Storage VPN Workflow is Ready"
            echo "Go to **Actions -> Run Zero-Storage VPN Node -> Run workflow** to launch a live tunnel."
          } >> "$GITHUB_STEP_SUMMARY"

  ephemeral-vpn:
    if: github.event_name == 'workflow_dispatch'
    name: Ephemeral Xray + Cloudflare Tunnel
    runs-on: ubuntu-latest
    timeout-minutes: 355
    steps:
      - name: Generate Ephemeral Keys & Launch Tunnel (Zero Secrets)
        run: |
          set -euo pipefail
          WORKDIR="/tmp/gitvpn-actions"
          mkdir -p "$WORKDIR"

          UUID=$(cat /proc/sys/kernel/random/uuid)
          WS_SLUG="ws-$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \\n')"
          WS_PATH="/\${WS_SLUG}"
          LOCAL_PORT=${config.localPort}

          curl -fsSL -o "$WORKDIR/xray.zip" https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-64.zip
          unzip -qo "$WORKDIR/xray.zip" xray -d "$WORKDIR/"
          chmod +x "$WORKDIR/xray"

          curl -fsSL -o "$WORKDIR/cloudflared" https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
          chmod +x "$WORKDIR/cloudflared"

          cat <<EOF >"$WORKDIR/xray.json"
          {
            "log": { "loglevel": "warning" },
            "inbounds": [
              {
                "listen": "127.0.0.1",
                "port": $LOCAL_PORT,
                "protocol": "vless",
                "settings": {
                  "clients": [{ "id": "$UUID", "email": "ephemeral-user" }],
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

          nohup "$WORKDIR/xray" run -c "$WORKDIR/xray.json" >"$WORKDIR/xray.log" 2>&1 &
          nohup "$WORKDIR/cloudflared" tunnel --no-autoupdate --url "http://127.0.0.1:$LOCAL_PORT" >"$WORKDIR/cf.log" 2>&1 &

          HOST=""
          for i in $(seq 1 30); do
            HOST=$(grep -oE 'https://[a-zA-Z0-9-]+\\.trycloudflare\\.com' "$WORKDIR/cf.log" | head -n1 | sed 's|https://||' || true)
            [ -n "$HOST" ] && break
            sleep 1
          done

          if [ -z "$HOST" ]; then
            echo "Failed to acquire Cloudflare quick tunnel URL."
            cat "$WORKDIR/cf.log"
            exit 1
          fi

          EGRESS_IP=$(curl -4 -s --max-time 5 https://ifconfig.me || echo "unknown")
          VLESS_URI="vless://\${UUID}@\${HOST}:443?encryption=none&security=tls&sni=\${HOST}&fp=chrome&type=ws&host=\${HOST}&path=%2F\${WS_SLUG}#GitHub-ZeroStorage"

          {
            echo "## Zero-Storage VPN Node Active"
            echo "- **Nothing was saved to GitHub.** Keys exist only in runner RAM."
            echo "- **Runner Egress IPv4:** \\\`$EGRESS_IP\\\`"
            echo "- **Tunnel Host:** \\\`$HOST\\\`"
            echo "\`\`\`text"
            echo "$VLESS_URI"
            echo "\`\`\`"
          } >> "$GITHUB_STEP_SUMMARY"

          MINS="\${{ inputs.duration_minutes }}"
          if ! [[ "$MINS" =~ ^[0-9]+$ ]] || [ "$MINS" -lt 10 ] || [ "$MINS" -gt 350 ]; then
            MINS=${duration}
          fi
          echo "Tunnel active for $MINS minutes."
          sleep "$(( MINS * 60 ))"
`;

  const startScriptContent = `#!/usr/bin/env bash
set -euo pipefail

RUNTIME_DIR="/tmp/gitvpn-runtime"
LOCAL_PORT="\${LOCAL_PORT:-${config.localPort}}"
mkdir -p "$RUNTIME_DIR"

# Generate fresh ephemeral credentials in /tmp (never stored in Git)
UUID=$(cat /proc/sys/kernel/random/uuid)
WS_PATH="/ws-$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \\n')"

# Downloads Xray + cloudflared into /tmp, starts tunnel, and writes gitignored public/runtime-tunnel.json
`;

  const gitignoreContent = `node_modules/
build/
dist/
coverage/
.DS_Store
*.log
.env*
!.env.example
public/runtime-tunnel.json
.bin/
`;

  return [
    {
      path: '.devcontainer/devcontainer.json',
      label: 'devcontainer.json',
      language: 'json',
      description: 'فایل موجود در همین پروژه برای اجرای خودکار بدون تنظیمات در Codespaces',
      content: devcontainerContent,
    },
    {
      path: '.github/workflows/zero-storage-vpn.yml',
      label: 'zero-storage-vpn.yml',
      language: 'yaml',
      description: 'ورک‌فلوی آماده در همین پروژه بدون نیاز به هیچ Secret روی گیت‌هاب',
      content: workflowContent,
    },
    {
      path: 'vpn/scripts/start-zero-storage-vpn.sh',
      label: 'start-zero-storage-vpn.sh',
      language: 'bash',
      description: 'اسکریپت راه‌اندازی لحظه‌ای در /tmp بدون ذخیره هیچ داده‌ای در گیت',
      content: startScriptContent,
    },
    {
      path: '.gitignore',
      label: '.gitignore',
      language: 'markdown',
      description: 'جلوگیری از ثبت فایل‌های موقت زمان اجرا در مخزن گیت‌هاب',
      content: gitignoreContent,
    },
  ];
}

export function generateClientArtifact(
  config: VpnConfigState,
  runtimeTunnel: RuntimeTunnelStatus | null
): ClientConnectionArtifact {
  if (runtimeTunnel?.active && runtimeTunnel.vlessUri) {
    return {
      title: 'لینک زنده اتصال از کانتینر فعال گیت‌هاب',
      uriOrConfig: runtimeTunnel.vlessUri,
      filename: `${sanitizeSlug(config.clientName, 'github-vpn')}-live.txt`,
      qrPayload: runtimeTunnel.vlessUri,
      notes: `متصل به تانل زنده ${runtimeTunnel.host} (آی‌پی خروجی کانتینر: ${runtimeTunnel.egressIp}) بدون ذخیره هیچ داده‌ای در گیت‌هاب.`,
    };
  }

  const host = config.customTunnelHost.trim() || 'YOUR-TUNNEL.trycloudflare.com';
  const wsPath = config.keys.wsPath || '/ws-ephemeral';
  const clientTag = encodeURIComponent(config.clientName || 'GitHub-ZeroStorage');

  const params = new URLSearchParams({
    encryption: 'none',
    security: 'tls',
    sni: host,
    fp: 'chrome',
    type: 'ws',
    host,
    path: wsPath,
  });

  const uri = `vless://${config.keys.vlessUuid}@${host}:443?${params.toString()}#${clientTag}`;
  return {
    title: 'پیش‌نمایش لینک اتصال VLESS (حالت Zero-Storage)',
    uriOrConfig: uri,
    filename: `${sanitizeSlug(config.clientName, 'github-vpn')}.txt`,
    qrPayload: uri,
    notes:
      'پس از آپلود همین پروژه روی گیت‌هاب و اجرای Codespaces یا GitHub Actions، آدرس *.trycloudflare.com را اینجا وارد کنید (یا در Codespaces به‌صورت خودکار بارگذاری می‌شود).',
  };
}
