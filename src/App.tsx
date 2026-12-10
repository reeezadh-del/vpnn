import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  FolderGit2,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { QrCodeBox } from './components/QrCodeBox';
import { TopologyDiagram } from './components/TopologyDiagram';
import type {
  DeploymentMode,
  RuntimeTunnelStatus,
  VpnConfigState,
} from './types/vpn';
import { generateCryptoBundle } from './utils/crypto';
import { generateClientArtifact, generateRepoFiles } from './utils/generators';
import { buildZipArchive } from './utils/zip';

const DEPLOYMENT_MODES: Array<{
  id: DeploymentMode;
  title: string;
  summary: string;
  note: string;
  recommended?: boolean;
}> = [
  {
    id: 'github-codespaces-zero-storage',
    title: 'اجرای خودکار در GitHub Codespaces',
    summary:
      'همین پروژه شامل فایل .devcontainer است؛ به محض آپلود روی گیت‌هاب و باز کردن Codespace، تونل Xray و پنل وب به‌صورت لحظه‌ای در /tmp بالا می‌آید.',
    note: 'بدون نیاز به ثبت هیچ Secret یا کلید توسط کاربر',
    recommended: true,
  },
  {
    id: 'github-actions-zero-storage',
    title: 'اجرا از تب Actions با یک کلیک',
    summary:
      'ورک‌فلوی آماده داخل همین مخزن (.github/workflows/zero-storage-vpn.yml) در حافظه موقت اجرا می‌شود و لینک آماده اتصال را در Summary چاپ می‌کند.',
    note: 'بدون نیاز به باز ماندن Codespace و بدون ذخیره فایل',
  },
];

function createInitialConfig(): VpnConfigState {
  const keys = generateCryptoBundle();
  return {
    githubUsername: 'YOUR_GITHUB_USERNAME',
    repoName: 'github-zero-storage-vpn',
    deploymentMode: 'github-codespaces-zero-storage',
    protocol: 'vless-ws-tls',
    customTunnelHost: '',
    localPort: 10086,
    clientName: 'GitHub-ZeroStorage',
    actionsDurationMinutes: 180,
    keys: {
      vlessUuid: keys.vlessUuid,
      wsPath: keys.wsPath,
      generatedAt: keys.generatedAt,
    },
  };
}

function triggerTextDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function App() {
  const [config, setConfig] = useState<VpnConfigState>(() => createInitialConfig());
  const [selectedFileIndex, setSelectedFileIndex] = useState<number>(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [runtimeTunnel, setRuntimeTunnel] = useState<RuntimeTunnelStatus | null>(
    null
  );
  const [checkingRuntime, setCheckingRuntime] = useState<boolean>(false);
  const [pastedUri, setPastedUri] = useState<string>('');

  const fetchRuntimeTunnel = useCallback(async () => {
    setCheckingRuntime(true);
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
      setCheckingRuntime(false);
    }
  }, []);

  useEffect(() => {
    fetchRuntimeTunnel();
  }, [fetchRuntimeTunnel]);

  const repoFiles = useMemo(() => generateRepoFiles(config), [config]);
  const generatedArtifact = useMemo(
    () => generateClientArtifact(config, runtimeTunnel),
    [config, runtimeTunnel]
  );

  const effectiveArtifact = useMemo(() => {
    const trimmed = pastedUri.trim();
    if (trimmed.startsWith('vless://') || trimmed.startsWith('ss://')) {
      return {
        title: 'لینک اتصال مستقیم (واردشده توسط شما)',
        uriOrConfig: trimmed,
        filename: 'github-vpn-client.txt',
        qrPayload: trimmed,
        notes: 'این لینک فقط در حافظه مرورگر شما قرار دارد و در هیچ جایی ذخیره نشده است.',
      };
    }
    return generatedArtifact;
  }, [pastedUri, generatedArtifact]);

  const activeFile = repoFiles[selectedFileIndex] ?? repoFiles[0];

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard blocked fallback
    }
  };

  const handleRegenerateKeys = () => {
    const fresh = generateCryptoBundle();
    setConfig((prev) => ({
      ...prev,
      keys: {
        vlessUuid: fresh.vlessUuid,
        wsPath: fresh.wsPath,
        generatedAt: fresh.generatedAt,
      },
    }));
  };

  const handleDownloadZip = () => {
    const zipBlob = buildZipArchive(
      repoFiles.map((f) => ({
        path: f.path,
        content: f.content,
      }))
    );
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    const cleanName =
      config.repoName.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-') ||
      'github-zero-storage-vpn';
    a.download = `${cleanName}-files.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const cleanUser = config.githubUsername.trim() || 'YOUR_GITHUB_USERNAME';
  const cleanRepo =
    config.repoName.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-') ||
    'github-zero-storage-vpn';

  const gitUploadCommands = `git init
git add .
git commit -m "feat: zero-storage github vpn project"
git branch -M main
git remote add origin https://github.com/${cleanUser}/${cleanRepo}.git
git push -u origin main`;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#upload-guide"
            className="whitespace-nowrap shrink-0 text-base font-bold tracking-tight text-slate-900"
          >
            گیت‌وی‌پی‌ان استودیو
          </a>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav
            aria-label="ناوبری بخش‌ها"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a
              href="#upload-guide"
              className="whitespace-nowrap shrink-0 hover:text-slate-900 hover:underline underline-offset-4 transition-colors"
            >
              آپلود روی گیت‌هاب
            </a>
            <a
              href="#runtime"
              className="whitespace-nowrap shrink-0 hover:text-slate-900 hover:underline underline-offset-4 transition-colors"
            >
              تونل لحظه‌ای
            </a>
            <a
              href="#repo-files"
              className="whitespace-nowrap shrink-0 hover:text-slate-900 hover:underline underline-offset-4 transition-colors"
            >
              فایل‌های پروژه
            </a>
            <a
              href="#client-qr"
              className="whitespace-nowrap shrink-0 hover:text-slate-900 hover:underline underline-offset-4 transition-colors"
            >
              لینک و کد QR
            </a>
          </nav>

          {/* Zone 3: 1 primary CTA button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>دانلود فایل‌های گیت‌هاب (.zip)</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace Canvas */}
      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-6 px-6 py-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        {/* Sidebar: Zero-Storage Guarantees & Quick Git Upload */}
        <aside className="space-y-6">
          <section className="border border-slate-200 bg-white p-4">
            <div className="mb-2 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-slate-700" />
              <h2 className="text-sm font-semibold text-slate-900">
                بدون ذخیره داده روی گیت‌هاب
              </h2>
            </div>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-600">
              <li>
                ۱. هیچ Secret، کلید خصوصی یا اطلاعات کاربر در مخزن گیت‌هاب ذخیره نمی‌شود.
              </li>
              <li>
                ۲. در هر بار اجرا در Codespaces یا Actions، یک UUID جدید در حافظه <span className="font-mono">/tmp</span> ساخته می‌شود.
              </li>
              <li>
                ۳. فایل خروجی <span className="font-mono">runtime-tunnel.json</span> در <span className="font-mono">.gitignore</span> است و هرگز Commit نمی‌شود.
              </li>
            </ul>
          </section>

          <section className="border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-900">
              فایل‌های آماده در همین پروژه
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              فایل‌های زیر هم‌اکنون در ساختار این پروژه قرار دارند تا مستقیماً روی گیت‌هاب آپلود شوند:
            </p>
            <ul className="mt-3 space-y-1.5 font-mono text-[11px] text-slate-700" dir="ltr">
              <li className="border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                .devcontainer/devcontainer.json
              </li>
              <li className="border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                .github/workflows/zero-storage-vpn.yml
              </li>
              <li className="border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                vpn/scripts/start-zero-storage-vpn.sh
              </li>
              <li className="border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                README.md
              </li>
            </ul>
          </section>

          <section className="border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-slate-900">
              وضعیت آی‌پی در اجرای لحظه‌ای
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              در اجرای بدون ذخیره روی گیت‌هاب، تانل به‌صورت آنی روی زیرساخت ابری گیت‌هاب ساخته می‌شود و آی‌پی خروجی متعلق به دیتاسنتر Azure گیت‌هاب در همان نشست است (پس از پایان نشست یا ساخت مجدد Codespace تغییر می‌کند).
            </p>
          </section>
        </aside>

        {/* Main Studio */}
        <main className="min-w-0 space-y-6">
          {/* Section 1: Ready-to-Push Overview & Git Commands */}
          <section
            id="upload-guide"
            className="border border-slate-200 bg-white p-6"
          >
            <div className="mb-5 flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h1 className="text-xl font-bold text-slate-900 text-balance">
                  پروژه آماده آپلود مستقیم روی گیت‌هاب (Zero-Storage)
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  همین پروژه را مستقیم روی مخزن GitHub خود آپلود کنید؛ کاربران بدون ذخیره هیچ فایل یا Secret روی گیت‌هاب می‌توانند از Codespaces یا Actions متصل شوند.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Zero Secrets</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">Codespaces + Actions Ready</span>
              </div>
            </div>

            {/* Deployment Modes */}
            <div className="mb-6 grid grid-cols-1 gap-3 md:grid-cols-2">
              {DEPLOYMENT_MODES.map((mode) => {
                const active = config.deploymentMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setConfig((p) => ({ ...p, deploymentMode: mode.id }));
                      setSelectedFileIndex(
                        mode.id === 'github-actions-zero-storage' ? 1 : 0
                      );
                    }}
                    className={`flex flex-col justify-between border p-4 text-right transition-colors cursor-pointer ${
                      active
                        ? 'border-blue-600 bg-blue-50/40'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <span className="text-sm font-semibold text-slate-900">
                        {mode.title}
                      </span>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600">
                        {mode.summary}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-2.5 text-[11px] font-medium text-slate-700">
                      <span>{mode.note}</span>
                      {mode.recommended && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700">پیش‌فرض خودکار</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Git Push Helper */}
            <div className="border border-slate-200 bg-slate-50/70 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <Terminal className="h-4 w-4" />
                  <span>دستور آپلود همین پروژه روی مخزن گیت‌هاب شما</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('git-upload', gitUploadCommands)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {copiedId === 'git-upload' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span>کپی شد</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>کپی دستورات Push</span>
                    </>
                  )}
                </button>
              </div>

              <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    نام کاربری گیت‌هاب شما
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={config.githubUsername}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        githubUsername: e.target.value,
                      }))
                    }
                    className="w-full border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    نام مخزن (Repository)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={config.repoName}
                    onChange={(e) =>
                      setConfig((p) => ({ ...p, repoName: e.target.value }))
                    }
                    className="w-full border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <pre
                dir="ltr"
                className="overflow-x-auto bg-[#0b1120] p-3 font-mono text-xs leading-relaxed text-slate-100"
              >
                <code>{gitUploadCommands}</code>
              </pre>
            </div>
          </section>

          {/* Live Topology Visualizer */}
          <TopologyDiagram
            deploymentMode={config.deploymentMode}
            tunnelHost={
              runtimeTunnel?.active
                ? runtimeTunnel.host
                : config.customTunnelHost
            }
            egressIp={runtimeTunnel?.egressIp || ''}
            isLive={Boolean(runtimeTunnel?.active)}
          />

          {/* Section 2: Live Runtime Detector & Ephemeral Params */}
          <section
            id="runtime"
            className="grid grid-cols-1 gap-6 xl:grid-cols-12"
          >
            {/* Runtime Tunnel Detection Panel */}
            <div className="border border-slate-200 bg-white p-6 xl:col-span-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h2 className="text-base font-semibold text-slate-900">
                  وضعیت تونل لحظه‌ای (Codespaces Runtime)
                </h2>
                <button
                  type="button"
                  onClick={fetchRuntimeTunnel}
                  disabled={checkingRuntime}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${checkingRuntime ? 'animate-spin' : ''}`}
                  />
                  <span>بررسی تونل زنده</span>
                </button>
              </div>

              {runtimeTunnel?.active ? (
                <div className="space-y-3 text-xs">
                  <div className="border border-emerald-300 bg-emerald-50 p-3 text-emerald-900">
                    تونل زنده داخل کانتینر فعال است و لینک اتصال به‌صورت خودکار دریافت شد (بدون ذخیره در گیت‌هاب).
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="border border-slate-200 bg-slate-50 p-2.5">
                      <div className="text-[11px] text-slate-500">Tunnel Host</div>
                      <div className="mt-1 truncate font-mono text-slate-900" dir="ltr">
                        {runtimeTunnel.host}
                      </div>
                    </div>
                    <div className="border border-slate-200 bg-slate-50 p-2.5">
                      <div className="text-[11px] text-slate-500">Egress IPv4</div>
                      <div className="mt-1 font-mono text-slate-900 tabular-nums" dir="ltr">
                        {runtimeTunnel.egressIp}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
                    در محیط فعلی هنوز کانتینر Codespaces بالا نیامده است. پس از آپلود این پروژه روی گیت‌هاب و باز کردن Codespace، فایل موقت <span className="font-mono">/runtime-tunnel.json</span> به‌صورت لحظه‌ای در حافظه ساخته شده و لینک زنده اینجا نمایش داده می‌شود.
                  </div>
                  <div className="flex items-start gap-2 border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <span>
                      اگر از تب <strong>Actions</strong> اجرا کرده‌اید، لینک <span className="font-mono">vless://</span> چاپ‌شده در <strong>Summary</strong> را در کادر کنار قرار دهید تا کد QR آن ساخته شود.
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Ephemeral Session Builder (In-Memory Only) */}
            <div className="border border-slate-200 bg-white p-6 xl:col-span-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-slate-700" />
                  <h2 className="text-base font-semibold text-slate-900">
                    تنظیمات نشست موقت (فقط در حافظه مرورگر)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleRegenerateKeys}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>UUID موقت جدید</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    آدرس تانل خروجی (اختیاری)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={config.customTunnelHost}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        customTunnelHost: e.target.value,
                      }))
                    }
                    placeholder="example-tunnel.trycloudflare.com"
                    className="w-full border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    مدت اجرای Actions (دقیقه)
                  </label>
                  <input
                    type="number"
                    dir="ltr"
                    min={10}
                    max={350}
                    value={config.actionsDurationMinutes}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        actionsDurationMinutes: Math.min(
                          350,
                          Math.max(10, Number(e.target.value) || 180)
                        ),
                      }))
                    }
                    className="w-full border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    تبدیل مستقیم لینک vless:// خروجی Actions به QR Code
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={pastedUri}
                    onChange={(e) => setPastedUri(e.target.value)}
                    placeholder="vless://... (در صورت داشتن لینک از Summary اینجا بچسبانید)"
                    className="w-full border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Section 3: Project Files Included in Repository */}
          <section id="repo-files" className="border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <FolderGit2 className="h-5 w-5 text-slate-700" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    فایل‌های استقرار تعبیه‌شده در همین پروژه
                  </h2>
                  <p className="text-xs text-slate-500">
                    این فایل‌ها هم‌اکنون در سورس پروژه وجود دارند و پس از Push مستقیماً در گیت‌هاب فعال می‌شوند.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  handleCopy(`file-${activeFile.path}`, activeFile.content)
                }
                className="inline-flex items-center gap-1.5 whitespace-nowrap border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {copiedId === `file-${activeFile.path}` ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>کپی شد</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>کپی محتوای فایل</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)]">
              <div className="border-b border-slate-200 bg-slate-50/70 p-3 lg:border-b-0 lg:border-l">
                <div className="mb-2 px-2 text-xs font-semibold text-slate-500">
                  فایل‌های اصلی گیت‌هاب ({repoFiles.length})
                </div>
                <ul className="space-y-1">
                  {repoFiles.map((file, idx) => {
                    const isSelected = idx === selectedFileIndex;
                    return (
                      <li key={file.path}>
                        <button
                          type="button"
                          onClick={() => setSelectedFileIndex(idx)}
                          className={`flex w-full items-center gap-2 px-2.5 py-2 text-left font-mono text-xs transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-blue-600 font-medium text-white'
                              : 'text-slate-700 hover:bg-slate-200/70'
                          }`}
                          dir="ltr"
                        >
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          <span className="truncate">{file.path}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="min-w-0 bg-[#0b1120] text-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5 text-xs">
                  <span className="text-slate-300">{activeFile.description}</span>
                  <span className="font-mono text-slate-400" dir="ltr">
                    {activeFile.path}
                  </span>
                </div>
                <pre
                  dir="ltr"
                  className="code-scroll max-h-[380px] overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-100"
                >
                  <code>{activeFile.content}</code>
                </pre>
              </div>
            </div>
          </section>

          {/* Section 4: Client Link & QR Code */}
          <section id="client-qr" className="border border-slate-200 bg-white p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {effectiveArtifact.title}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {effectiveArtifact.notes}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleCopy('client-artifact', effectiveArtifact.uriOrConfig)
                  }
                  className="inline-flex items-center gap-1.5 whitespace-nowrap border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {copiedId === 'client-artifact' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span>کپی شد</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>کپی لینک</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerTextDownload(
                      effectiveArtifact.filename,
                      effectiveArtifact.uriOrConfig
                    )
                  }
                  className="inline-flex items-center gap-1.5 whitespace-nowrap bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>دانلود</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,1fr)_220px]">
              <pre
                dir="ltr"
                className="code-scroll max-h-[240px] overflow-auto border border-slate-200 bg-[#0b1120] p-4 font-mono text-xs leading-relaxed text-emerald-300 break-all whitespace-pre-wrap"
              >
                {effectiveArtifact.uriOrConfig}
              </pre>

              <div className="flex justify-center">
                <QrCodeBox
                  value={effectiveArtifact.qrPayload}
                  label={effectiveArtifact.title}
                />
              </div>
            </div>
          </section>
        </main>
      </div>

      {/* Minimal Quiet Footer */}
      <footer className="mt-8 border-t border-slate-200 bg-white py-5">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 text-xs text-slate-500">
          <span>
            گیت‌وی‌پی‌ان استودیو — پروژه آماده آپلود روی گیت‌هاب بدون ذخیره هیچ داده کاربری
          </span>
          <div className="flex items-center gap-3">
            <span>Zero-Storage Ephemeral Runtime</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">Xray + Cloudflared</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
