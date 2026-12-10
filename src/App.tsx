import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { QrCodeBox } from './components/QrCodeBox';
import type { RuntimeTunnelStatus } from './types/vpn';
import { generateCryptoBundle } from './utils/crypto';

export default function App() {
  const [runtimeTunnel, setRuntimeTunnel] = useState<RuntimeTunnelStatus | null>(
    null
  );
  const [checking, setChecking] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);
  const [fallbackKeys, setFallbackKeys] = useState(() => generateCryptoBundle());

  const loadTunnel = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch(`/runtime-tunnel.json?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        setRuntimeTunnel(null);
        return;
      }
      const data = (await res.json()) as RuntimeTunnelStatus;
      if (data && data.active && data.vlessUri) {
        setRuntimeTunnel(data);
      } else {
        setRuntimeTunnel(null);
      }
    } catch {
      setRuntimeTunnel(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    loadTunnel();
  }, [loadTunnel]);

  const vpnLink = useMemo(() => {
    if (runtimeTunnel?.active && runtimeTunnel.vlessUri) {
      return runtimeTunnel.vlessUri;
    }
    const host =
      typeof window !== 'undefined' && window.location.hostname
        ? window.location.hostname
        : 'localhost';
    const params = new URLSearchParams({
      encryption: 'none',
      security: 'tls',
      sni: host,
      fp: 'chrome',
      type: 'ws',
      host,
      path: fallbackKeys.wsPath,
    });
    return `vless://${fallbackKeys.vlessUuid}@${host}:443?${params.toString()}#GitHub-VPN`;
  }, [runtimeTunnel, fallbackKeys]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(vpnLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleRefresh = () => {
    setFallbackKeys(generateCryptoBundle());
    loadTunnel();
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10 text-slate-900">
      <main className="w-full max-w-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <h1 className="text-lg font-bold text-slate-900">لینک اتصال VPN</h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={checking}
              className="inline-flex items-center gap-1.5 whitespace-nowrap border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`}
              />
              <span>بروزرسانی</span>
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 whitespace-nowrap bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>کپی شد</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>کپی لینک</span>
                </>
              )}
            </button>
          </div>
        </div>

        <pre
          dir="ltr"
          className="code-scroll mb-6 overflow-x-auto border border-slate-200 bg-[#0b1120] p-4 font-mono text-xs leading-relaxed text-emerald-300 break-all whitespace-pre-wrap select-all"
        >
          {vpnLink}
        </pre>

        <div className="flex justify-center">
          <QrCodeBox value={vpnLink} label="کد QR اتصال VPN" />
        </div>
      </main>
    </div>
  );
}
