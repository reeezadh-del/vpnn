import { useCallback, useEffect, useState } from 'react';
import {
  decryptLegacyVaultStringV1,
  decryptVaultString,
  encryptVaultString,
} from './utils/crypto';

type VpnStatus = 'checking' | 'connected' | 'disconnected';

interface CountryApiResponse {
  ip?: string;
  country?: string;
}

interface IpInfo {
  ip: string | null;
  country: string | null;
}

const LAST_IP_PQ_KEY = 'dh-last-vpn-ip-pq-v2';
const LEGACY_CIPHER_V1_KEY = 'dh-last-vpn-ip-enc-v1';
const LEGACY_PLAINTEXT_KEY = 'dh-last-vpn-ip';

const IPV4_REGEX =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6_REGEX = /^[0-9a-fA-F:]{2,45}$/;
const COUNTRY_REGEX = /^[A-Z]{2}$/;

function sanitizeIp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (IPV4_REGEX.test(trimmed) || (trimmed.includes(':') && IPV6_REGEX.test(trimmed))) {
    return trimmed;
  }
  return null;
}

function sanitizeCountry(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  return COUNTRY_REGEX.test(upper) ? upper : null;
}

async function probeEndpoint(url: string, timeoutMs = 4000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(url, {
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function detectIpInfo(timeoutMs = 4000): Promise<IpInfo> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://api.country.is/?t=${Date.now()}`, {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!res.ok) return { ip: null, country: null };
    const data = (await res.json()) as CountryApiResponse;
    return {
      ip: sanitizeIp(data.ip),
      country: sanitizeCountry(data.country),
    };
  } catch {
    return { ip: null, country: null };
  } finally {
    clearTimeout(timer);
  }
}

export default function App() {
  const [status, setStatus] = useState<VpnStatus>('checking');
  const [currentIp, setCurrentIp] = useState<string | null>(null);
  const [country, setCountry] = useState<string | null>(null);
  const [previousIp, setPreviousIp] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        // Purge any legacy unencrypted storage key
        localStorage.removeItem(LEGACY_PLAINTEXT_KEY);

        const pqCipher = localStorage.getItem(LAST_IP_PQ_KEY);
        if (pqCipher) {
          const plain = await decryptVaultString(pqCipher);
          const validIp = sanitizeIp(plain);
          if (active && validIp) {
            setPreviousIp(validIp);
            return;
          }
        }

        // Migrate legacy v1 AES-GCM ciphertext once into pqv2 ML-KEM-1024 + ML-DSA-87 vault
        const legacyCipher = localStorage.getItem(LEGACY_CIPHER_V1_KEY);
        if (legacyCipher) {
          const legacyPlain = await decryptLegacyVaultStringV1(legacyCipher);
          const validLegacyIp = sanitizeIp(legacyPlain);
          if (validLegacyIp) {
            if (active) setPreviousIp(validLegacyIp);
            const upgraded = await encryptVaultString(validLegacyIp);
            if (upgraded) {
              localStorage.setItem(LAST_IP_PQ_KEY, upgraded);
              localStorage.removeItem(LEGACY_CIPHER_V1_KEY);
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const persistEncryptedIp = useCallback(async (ip: string) => {
    try {
      const cipher = await encryptVaultString(ip);
      if (cipher) {
        localStorage.setItem(LAST_IP_PQ_KEY, cipher);
        localStorage.removeItem(LEGACY_CIPHER_V1_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const checkConnection = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatus('disconnected');
      setCurrentIp(null);
      setCountry(null);
      return;
    }

    const [ipInfo, reachYoutube, reachTelegram] = await Promise.all([
      detectIpInfo(4000),
      probeEndpoint(`https://www.youtube.com/favicon.ico?t=${Date.now()}`, 4000),
      probeEndpoint(`https://t.me/favicon.ico?t=${Date.now()}`, 4000),
    ]);

    setCountry(ipInfo.country);

    if (ipInfo.country === 'IR') {
      setStatus('disconnected');
      setCurrentIp(null);
      return;
    }

    const connected =
      (Boolean(ipInfo.country) && reachYoutube) ||
      (reachYoutube && reachTelegram);

    if (connected) {
      setStatus('connected');
      if (ipInfo.ip) {
        setCurrentIp(ipInfo.ip);
        setPreviousIp(ipInfo.ip);
        void persistEncryptedIp(ipInfo.ip);
      }
      return;
    }

    setStatus('disconnected');
    setCurrentIp(null);
  }, [persistEncryptedIp]);

  useEffect(() => {
    checkConnection();
    const interval = setInterval(checkConnection, 15000);
    const handleOnlineChange = () => {
      checkConnection();
    };

    window.addEventListener('online', handleOnlineChange);
    window.addEventListener('offline', handleOnlineChange);
    window.addEventListener('focus', handleOnlineChange);

    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnlineChange);
      window.removeEventListener('offline', handleOnlineChange);
      window.removeEventListener('focus', handleOnlineChange);
    };
  }, [checkConnection]);

  return (
    <main
      aria-label="dh"
      className="flex min-h-screen items-center justify-center bg-slate-50 p-6 select-none"
    >
      <div className="flex flex-col items-center gap-5">
        <svg
          width="112"
          height="112"
          viewBox="0 0 112 112"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          role="img"
          aria-label="dh logo"
        >
          <rect
            x="4"
            y="4"
            width="104"
            height="104"
            rx="24"
            fill="#0F172A"
          />
          <path
            d="M46 28V76M46 58C46 50.268 39.732 44 32 44C24.268 44 18 50.268 18 58C18 65.732 24.268 72 32 72C39.732 72 46 65.732 46 58Z"
            stroke="#FFFFFF"
            strokeWidth="7.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M64 28V76M64 56C64 49.373 69.373 44 76 44C82.627 44 88 49.373 88 56V76"
            stroke="#38BDF8"
            strokeWidth="7.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>

        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setStatus('checking');
              checkConnection();
            }}
            className="inline-flex items-center gap-2.5 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 cursor-pointer"
            aria-live="polite"
          >
            {status === 'connected' && (
              <>
                <span className="relative flex h-3 w-3 items-center justify-center">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                </span>
                <span className="text-emerald-700">
                  متصل{country ? ` · ${country}` : ''}
                </span>
              </>
            )}

            {status === 'disconnected' && (
              <>
                <span className="inline-flex h-2.5 w-2.5 rounded-full bg-red-600" />
                <span className="text-red-700">متصل نیست</span>
              </>
            )}

            {status === 'checking' && (
              <>
                <span className="inline-flex h-2.5 w-2.5 animate-pulse rounded-full bg-slate-400" />
                <span className="text-slate-500">در حال بررسی...</span>
              </>
            )}
          </button>

          {(currentIp || previousIp) && (
            <div
              dir="ltr"
              className="font-mono text-[11px] text-slate-500 tabular-nums"
            >
              {status === 'connected' && currentIp
                ? currentIp
                : previousIp
                  ? `Last IP: ${previousIp}`
                  : ''}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
