'use client';

import React, { useEffect, useState, useMemo } from 'react';
import QRCode from 'qrcode';
import {
  Copy,
  Check,
  Download,
  Printer,
  AlertTriangle,
  SlidersHorizontal,
} from 'lucide-react';
import { AppleBottomSheet } from '@/components/AppleBottomSheet';
import { useLanguage } from '@/context/LanguageContext';

const STORAGE_OVERRIDE_KEY = 'chimer_base_url_override';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

interface QrModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderNumber?: string;
  restaurantSlug?: string;
  orderNotes?: string;
  estimatedMinutes?: number;
}

export const QrModal: React.FC<QrModalProps> = ({
  isOpen,
  onClose,
  orderNumber,
  restaurantSlug = 'demo-cafe',
}) => {
  const { language, isRTL } = useLanguage();
  const isAr = language === 'ar';

  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [currentOrigin, setCurrentOrigin] = useState<string>('');
  const [activeBaseUrl, setActiveBaseUrl] = useState<string>('');
  const [customInputUrl, setCustomInputUrl] = useState<string>('');
  const [showOverrideSettings, setShowOverrideSettings] = useState<boolean>(false);
  const [saveConfirmation, setSaveConfirmation] = useState<boolean>(false);
  const [printError, setPrintError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const origin = window.location.origin;
      setCurrentOrigin(origin);
      const savedOverride = localStorage.getItem(STORAGE_OVERRIDE_KEY);
      const initial = savedOverride?.trim() || origin;
      setActiveBaseUrl(initial);
      setCustomInputUrl(initial);
      setPrintError(null);
    }
  }, [isOpen]);

  const isLocalhost = useMemo(() => {
    if (!activeBaseUrl) return false;
    return (
      activeBaseUrl.includes('localhost') ||
      activeBaseUrl.includes('127.0.0.1') ||
      activeBaseUrl.includes('0.0.0.0')
    );
  }, [activeBaseUrl]);

  const targetUrl = useMemo(() => {
    const base = (activeBaseUrl || currentOrigin || '').replace(/\/+$/, '');
    const cleanSlug = (restaurantSlug || 'demo-cafe').toLowerCase();

    if (orderNumber) {
      return `${base}/${cleanSlug}/track/${encodeURIComponent(orderNumber)}?created=${Date.now()}`;
    }

    return `${base}/${cleanSlug}/track`;
  }, [activeBaseUrl, currentOrigin, restaurantSlug, orderNumber]);

  useEffect(() => {
    if (!isOpen || !targetUrl) return;

    QRCode.toDataURL(targetUrl, {
      width: 480,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'H',
    })
      .then((url) => setQrDataUrl(url))
      .catch((err) => console.error('Failed to generate QR code', err));
  }, [targetUrl, isOpen]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const handleSaveOverride = (newUrl: string) => {
    const trimmed = newUrl.trim().replace(/\/+$/, '');
    setActiveBaseUrl(trimmed);
    setCustomInputUrl(trimmed);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_OVERRIDE_KEY, trimmed);
    }
    setSaveConfirmation(true);
    setTimeout(() => setSaveConfirmation(false), 2500);
  };

  const handleResetToOrigin = () => {
    setActiveBaseUrl(currentOrigin);
    setCustomInputUrl(currentOrigin);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_OVERRIDE_KEY);
    }
    setSaveConfirmation(true);
    setTimeout(() => setSaveConfirmation(false), 2000);
  };

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `chimer-qr-${orderNumber || restaurantSlug || 'counter'}.png`;
    a.click();
  };

  const handlePrint = () => {
    if (!qrDataUrl) return;
    setPrintError(null);
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setPrintError(
        isAr
          ? 'تم حظر نافذة الطباعة بواسطة المتصفح. يمكنك تحميل الصورة PNG وطباعتها مباشرة.'
          : 'Print popup blocked by browser. Download the PNG to print directly.'
      );
      return;
    }

    const safeStore = escapeHtml(restaurantSlug || 'Store');
    const safeOrder = orderNumber ? escapeHtml(orderNumber) : '';

    if (orderNumber) {
      printWindow.document.write(`
        <!DOCTYPE html>
        <html dir="${isRTL ? 'rtl' : 'ltr'}" lang="${language}">
          <head>
            <title>${isAr ? `إيصال طلب #${safeOrder}` : `Order Slip #${safeOrder}`}</title>
            <style>
              body { font-family: system-ui, -apple-system, sans-serif; text-align: center; padding: 16px; color: #000; margin: 0; background: #fff; }
              .receipt { border: 2px dashed #71717A; border-radius: 12px; padding: 20px; max-width: 260px; margin: 10px auto; }
              .store-name { font-size: 16px; font-weight: 800; text-transform: uppercase; margin-bottom: 4px; }
              .badge { display: inline-block; font-size: 11px; background: #000; color: #fff; padding: 2px 8px; border-radius: 99px; margin-bottom: 8px; }
              .order-num { font-size: 54px; font-weight: 900; font-family: monospace; margin: 4px 0; letter-spacing: -1px; }
              img { width: 180px; height: 180px; margin: 8px 0; }
              .instructions { font-size: 12px; font-weight: 700; color: #18181B; line-height: 1.4; margin-top: 6px; }
              .footer { font-size: 10px; color: #71717A; margin-top: 12px; border-top: 1px solid #E4E4E7; padding-top: 8px; }
            </style>
          </head>
          <body>
            <div class="receipt">
              <div class="store-name">${safeStore}</div>
              <div class="badge">${isAr ? 'بيجر ذكي للطلب' : 'Smart Order Pager'}</div>
              <div class="order-num">#${safeOrder}</div>
              <img src="${qrDataUrl}" alt="QR" />
              <div class="instructions">${isAr ? 'امسح الكود بكاميرا جوالك وسيرن هاتفك تلقائياً فور جاهزية طلبك.' : 'Scan with your phone camera to get alerted the moment your order is ready.'}</div>
              <div class="footer">${escapeHtml(new Date().toLocaleString(isAr ? 'ar-SA' : 'en-US'))}</div>
            </div>
            <script>window.onload = function() { window.print(); }</script>
          </body>
        </html>
      `);
    } else {
      printWindow.document.write(`
        <!DOCTYPE html>
        <html dir="${isRTL ? 'rtl' : 'ltr'}" lang="${language}">
          <head>
            <title>${isAr ? `ستاند طاولة - ${safeStore}` : `Table Stand - ${safeStore}`}</title>
            <style>
              body { font-family: system-ui, -apple-system, sans-serif; text-align: center; padding: 30px; color: #000; margin: 0; background: #fff; }
              .stand { border: 3px solid #18181B; border-radius: 20px; padding: 32px 24px; max-width: 320px; margin: 20px auto; box-shadow: 0 10px 25px rgba(0,0,0,0.05); }
              .store-name { font-size: 22px; font-weight: 900; margin-bottom: 6px; }
              .subtitle { font-size: 13px; color: #71717A; margin-bottom: 16px; font-weight: 600; }
              img { width: 220px; height: 220px; border-radius: 12px; margin: 10px 0; }
              .callout { font-size: 15px; font-weight: 800; color: #059669; margin-top: 14px; }
              .instructions { font-size: 12px; color: #52525B; margin-top: 6px; line-height: 1.5; font-weight: 500; }
            </style>
          </head>
          <body>
            <div class="stand">
              <div class="store-name">${safeStore}</div>
              <div class="subtitle">${isAr ? 'خدمة النداء والبيجر الذكي' : 'Smart Order Pager Service'}</div>
              <img src="${qrDataUrl}" alt="QR" />
              <div class="callout">${isAr ? 'امسح لمتابعة طلبك من طاولتك' : 'Scan to track your order'}</div>
              <div class="instructions">${isAr ? 'افتح كاميرا جوالك وامسح الرمز لتفعيل جرس التنبيه الفوري عند جاهزية طلبك للاستلام.' : 'Point your phone camera at this code to receive an instant chime when ready.'}</div>
            </div>
            <script>window.onload = function() { window.print(); }</script>
          </body>
        </html>
      `);
    }
    printWindow.document.close();
  };

  return (
    <AppleBottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={
        orderNumber
          ? isAr
            ? `باركود استلام الطلب #${orderNumber}`
            : `Order #${orderNumber} QR Code`
          : isAr
          ? 'رمز الطاولات والكاونتر الموحد'
          : 'Table & Counter QR Code'
      }
      maxWidth="max-w-md"
    >
      <div className="space-y-4 text-center">
        <p className="text-xs text-zinc-400 font-medium leading-relaxed">
          {orderNumber
            ? isAr
              ? `هذا الباركود مخصص للطلب #${orderNumber} فقط، يفتحه العميل لمتابعة طلبه ورنين جواله فور الجاهزية.`
              : `This QR code links directly to order #${orderNumber} for live tracking and ready alerts.`
            : isAr
            ? 'هذا الباركود موحد للطاولات والكاونتر لمسحه بواسطة العملاء لمتابعة طلباتهم.'
            : 'Print and place this QR code on tables or the counter for guests to track orders.'}
        </p>

        {isLocalhost && (
          <div className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-3 text-start">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-amber-300">
                  {isAr ? 'تنبيه: الرابط محلي (localhost)' : 'Notice: Localhost URL'}
                </p>
                <p className="text-[11px] text-zinc-300 mt-0.5 leading-relaxed">
                  {isAr
                    ? 'افتح إعدادات الرابط بالأسفل وأدخل رابط موقعك المنشور أو عنوان Wi-Fi حتى يعمل الكود على جوالات العملاء.'
                    : 'Open URL settings below and enter your public domain or LAN IP so phones can scan it.'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Network & Base URL Settings Drawer */}
        <div className="text-start">
          <button
            type="button"
            onClick={() => setShowOverrideSettings(!showOverrideSettings)}
            className="min-h-[36px] px-2 text-xs text-zinc-400 hover:text-zinc-200 flex items-center gap-1.5 transition-colors mx-auto cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-400" />
            <span>
              {showOverrideSettings
                ? isAr
                  ? 'إخفاء إعدادات الرابط'
                  : 'Hide URL settings'
                : isAr
                ? 'تخصيص رابط الباركود'
                : 'Customize QR Base URL'}
            </span>
          </button>

          {showOverrideSettings && (
            <div className="mt-2 bg-[#18181C] border border-white/[0.08] rounded-2xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-zinc-300">
                  {isAr ? 'الرابط الأساسي للباركود:' : 'QR Base URL:'}
                </label>
                <button
                  type="button"
                  onClick={handleResetToOrigin}
                  className="text-[11px] px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-zinc-300 transition-colors cursor-pointer"
                >
                  {isAr ? 'استعادة التلقائي' : 'Reset'}
                </button>
              </div>

              <div className="flex gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={customInputUrl}
                  onChange={(e) => setCustomInputUrl(e.target.value)}
                  placeholder="https://your-domain.com"
                  className="flex-1 min-w-0 bg-[#121215] border border-white/[0.1] rounded-xl px-3 py-2 text-base sm:text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => handleSaveOverride(customInputUrl)}
                  className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs transition-colors shrink-0 cursor-pointer"
                >
                  {isAr ? 'تطبيق' : 'Apply'}
                </button>
              </div>

              {saveConfirmation && (
                <p className="text-[11px] text-emerald-400 flex items-center gap-1">
                  <Check className="w-3 h-3" />
                  <span>{isAr ? 'تم تحديث رابط الباركود' : 'QR URL updated'}</span>
                </p>
              )}
            </div>
          )}
        </div>

        {/* QR Code Box */}
        <div className="bg-white p-4 rounded-3xl flex items-center justify-center mx-auto shadow-xl w-56 h-56 sm:w-60 sm:h-60 border border-zinc-200">
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt="QR Code"
              className="w-full h-full object-contain rounded-2xl"
            />
          ) : (
            <div className="text-zinc-400 text-xs">
              {isAr ? 'جارِ إنشاء الرمز...' : 'Generating QR...'}
            </div>
          )}
        </div>

        {/* Target URL Preview */}
        <div className="bg-[#18181C] border border-white/[0.06] rounded-2xl p-2.5 flex items-center gap-2 text-xs">
          <span className="min-w-0 flex-1 truncate font-mono dir-ltr text-[11px] text-zinc-400 text-start px-1 select-all">
            {targetUrl}
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 font-medium transition-colors text-xs shrink-0 cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
            )}
            <span>{copied ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
          </button>
        </div>

        {printError && (
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl p-2.5">
            {printError}
          </p>
        )}

        {/* Action Buttons */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={handlePrint}
            className="min-h-[44px] py-3 px-3 rounded-2xl bg-[#18181C] hover:bg-[#202026] border border-white/[0.08] text-zinc-200 font-medium text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">
              {orderNumber
                ? isAr
                  ? 'طباعة إيصال'
                  : 'Print Slip'
                : isAr
                ? 'طباعة ستاند'
                : 'Print Stand'}
            </span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="min-h-[44px] py-3 px-3 rounded-2xl bg-[#18181C] hover:bg-[#202026] border border-white/[0.08] text-zinc-200 font-medium text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">{isAr ? 'تحميل PNG' : 'Download PNG'}</span>
          </button>
        </div>
      </div>
    </AppleBottomSheet>
  );
};
