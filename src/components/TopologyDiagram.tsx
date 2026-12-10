import type { DeploymentMode } from '../types/vpn';

interface TopologyDiagramProps {
  deploymentMode: DeploymentMode;
  tunnelHost: string;
  egressIp: string;
  isLive: boolean;
}

export function TopologyDiagram({
  deploymentMode,
  tunnelHost,
  egressIp,
  isLive,
}: TopologyDiagramProps) {
  const hostTitle =
    deploymentMode === 'github-actions-zero-storage'
      ? 'GitHub Actions Runner'
      : 'GitHub Codespaces Container';

  const hostSub =
    deploymentMode === 'github-actions-zero-storage'
      ? 'اجرا در RAM بدون ذخیره روی گیت‌هاب'
      : 'کانتینر لحظه‌ای /tmp بدون Secret';

  return (
    <div className="border border-slate-200 bg-white p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">
          معماری بدون ذخیره داده (Zero-Storage روی گیت‌هاب)
        </h3>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span>بدون نیاز به Secret</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">
            {isLive ? 'Runtime Tunnel Active' : 'VLESS + WS + Cloudflare'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-5" dir="ltr">
        {/* Client */}
        <div className="border border-slate-200 bg-slate-50 px-4 py-3 text-center">
          <div className="text-xs font-medium text-slate-500">Client Device</div>
          <div className="mt-1 text-sm font-semibold text-slate-900" dir="rtl">
            کاربر (بدون ثبت هیچ داده)
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-500">
            v2rayNG / Hiddify / Streisand
          </div>
        </div>

        {/* Arrow 1 */}
        <div className="hidden items-center justify-center md:flex">
          <div className="flex w-full items-center">
            <div className="h-[1.5px] flex-1 bg-blue-600/40" />
            <span className="px-2 font-mono text-[11px] text-blue-700">
              TLS 443
            </span>
            <div className="h-[1.5px] flex-1 bg-blue-600/40" />
            <svg
              className="h-3.5 w-3.5 shrink-0 text-blue-600"
              viewBox="0 0 16 16"
              fill="none"
            >
              <path
                d="M6 3l5 5-5 5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </div>

        {/* Cloudflare Quick Tunnel */}
        <div className="border border-blue-200 bg-blue-50/40 px-4 py-3 text-center">
          <div className="text-xs font-medium text-blue-700">
            Ephemeral Edge Bridge
          </div>
          <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-900">
            {tunnelHost || '*.trycloudflare.com'}
          </div>
          <div className="mt-1 text-[11px] text-slate-600" dir="rtl">
            تانل موقت بدون توکن و دامنه
          </div>
        </div>

        {/* Arrow 2 */}
        <div className="hidden items-center justify-center md:flex">
          <div className="flex w-full items-center">
            <div className="h-[1.5px] flex-1 bg-slate-300" />
            <span className="px-2 font-mono text-[11px] text-slate-600">
              /tmp RAM
            </span>
            <div className="h-[1.5px] flex-1 bg-slate-300" />
            <svg
              className="h-3.5 w-3.5 shrink-0 text-slate-500"
              viewBox="0 0 16 16"
              fill="none"
            >
              <path
                d="M6 3l5 5-5 5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </div>

        {/* GitHub Container */}
        <div className="border border-slate-200 bg-slate-900 px-4 py-3 text-center text-white">
          <div className="text-xs font-medium text-slate-400">GitHub Runtime</div>
          <div className="mt-1 text-xs font-semibold text-white">
            {hostTitle}
          </div>
          <div className="mt-1 truncate font-mono text-[11px] text-emerald-400 tabular-nums">
            {egressIp ? `Egress: ${egressIp}` : 'Ephemeral Azure IP'}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400" dir="rtl">
            {hostSub}
          </div>
        </div>
      </div>
    </div>
  );
}
