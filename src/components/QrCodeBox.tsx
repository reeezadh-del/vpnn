import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeBoxProps {
  value: string;
  label: string;
}

export function QrCodeBox({ value, label }: QrCodeBoxProps) {
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: 'svg',
      margin: 2,
      width: 200,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    })
      .then((svg) => {
        if (active) {
          setSvgMarkup(svg);
          setError(null);
        }
      })
      .catch(() => {
        if (active) {
          setError('تولید کد QR برای این طول متن ممکن نشد.');
        }
      });

    return () => {
      active = false;
    };
  }, [value]);

  if (error) {
    return (
      <div className="flex h-[200px] w-[200px] items-center justify-center border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
        {error}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      <div
        className="flex h-[208px] w-[208px] items-center justify-center border border-slate-200 bg-white p-2"
        aria-label={label}
        dangerouslySetInnerHTML={{ __html: svgMarkup }}
      />
      <span className="mt-2 text-xs text-slate-500">اسکن مستقیم با اپلیکیشن کلاینت</span>
    </div>
  );
}
