'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  PlugZap,
  Copy,
  Check,
  RefreshCw,
  Eye,
  EyeOff,
  Save,
  Play,
  BellRing,
  CheckCircle2,
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Code2,
} from 'lucide-react';
import { FoodusPosConfig, FoodusWebhookLogEntry, Restaurant } from '@/types/queue';
import { useLanguage } from '@/context/LanguageContext';

interface FoodusIntegrationPanelProps {
  restaurant: Restaurant;
  onConfigUpdated: (nextPos: FoodusPosConfig) => void;
}

export const FoodusIntegrationPanel: React.FC<FoodusIntegrationPanelProps> = ({
  restaurant,
  onConfigUpdated,
}) => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  const [enabled, setEnabled] = useState<boolean>(Boolean(restaurant.posIntegration?.enabled));
  const [branchId, setBranchId] = useState<string>(restaurant.posIntegration?.branchId || '');
  const [callbackUrl, setCallbackUrl] = useState<string>(restaurant.posIntegration?.callbackUrl || '');
  const [defaultEst, setDefaultEst] = useState<number>(
    restaurant.posIntegration?.defaultEstimatedMinutes || 10
  );
  const [apiKey, setApiKey] = useState<string>(restaurant.posIntegration?.apiKey || '');
  const [webhookSecret, setWebhookSecret] = useState<string>(
    restaurant.posIntegration?.webhookSecret || ''
  );
  const [lastSyncAt, setLastSyncAt] = useState<string | undefined>(
    restaurant.posIntegration?.lastSyncAt
  );

  const [showKey, setShowKey] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [logs, setLogs] = useState<FoodusWebhookLogEntry[]>([]);
  const [isSimulating, setIsSimulating] = useState<string | null>(null);
  const [origin, setOrigin] = useState<string>('');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
    }
  }, []);

  const loadFullConfig = useCallback(async () => {
    try {
      const res = await fetch(`/api/restaurants/${encodeURIComponent(restaurant.slug)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json();
      const pos: FoodusPosConfig | undefined = data?.restaurant?.posIntegration;
      if (pos) {
        setEnabled(Boolean(pos.enabled));
        setBranchId(pos.branchId || '');
        setCallbackUrl(pos.callbackUrl || '');
        setDefaultEst(pos.defaultEstimatedMinutes || 10);
        setApiKey(pos.apiKey || '');
        setWebhookSecret(pos.webhookSecret || '');
        setLastSyncAt(pos.lastSyncAt);
      }
    } catch {}
  }, [restaurant.slug]);

  const loadLogs = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/integrations/foodus/logs?slug=${encodeURIComponent(restaurant.slug)}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.logs)) {
        setLogs(data.logs);
      }
    } catch {}
  }, [restaurant.slug]);

  useEffect(() => {
    loadFullConfig();
    loadLogs();
  }, [loadFullConfig, loadLogs]);

  const webhookUrl = `${origin || 'https://YOUR_DOMAIN'}/api/integrations/foodus/webhook`;

  const handleCopy = async (field: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {}
  };

  const handleSave = async (regenerateKeys = false) => {
    setIsSaving(true);
    setSaveMessage(null);
    try {
      const res = await fetch('/api/restaurants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurant: {
            slug: restaurant.slug,
            name: restaurant.name,
            logoUrl: restaurant.logoUrl,
            themeColor: restaurant.themeColor,
            whatsappFallbackEnabled: restaurant.whatsappFallbackEnabled,
            chimeTheme: restaurant.chimeTheme,
            voiceAnnounceEnabled: restaurant.voiceAnnounceEnabled,
            posIntegration: {
              enabled,
              branchId: branchId.trim() || undefined,
              callbackUrl: callbackUrl.trim() || undefined,
              defaultEstimatedMinutes: Math.max(1, Math.min(180, Number(defaultEst) || 10)),
              regenerateKeys,
            },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setSaveMessage({
          type: 'err',
          text: data?.error || (isAr ? 'تعذر حفظ الإعدادات' : 'Failed to save settings'),
        });
        return;
      }
      const nextPos: FoodusPosConfig | undefined = data.posIntegration || data.restaurant?.posIntegration;
      if (nextPos) {
        setApiKey(nextPos.apiKey || '');
        setWebhookSecret(nextPos.webhookSecret || '');
        setEnabled(Boolean(nextPos.enabled));
        setLastSyncAt(nextPos.lastSyncAt);
        onConfigUpdated(nextPos);
      }
      setSaveMessage({
        type: 'ok',
        text: regenerateKeys
          ? isAr
            ? 'تم توليد مفاتيح Foodus الجديدة وحفظها بنجاح'
            : 'New Foodus keys generated and saved'
          : isAr
          ? 'تم حفظ إعدادات ربط Foodus POS بنجاح'
          : 'Foodus POS settings saved',
      });
    } catch {
      setSaveMessage({
        type: 'err',
        text: isAr ? 'تعذر الاتصال بالخادم' : 'Network error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSimulate = async (event: 'order.created' | 'order.ready' | 'order.completed') => {
    setIsSimulating(event);
    try {
      const res = await fetch('/api/integrations/foodus/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: restaurant.slug,
          event,
          orderNumber: 'F101',
        }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data?.logs)) {
        setLogs(data.logs);
        setLastSyncAt(new Date().toISOString());
      }
    } catch {} finally {
      setIsSimulating(null);
    }
  };

  const sampleCurl = `curl -X POST "${webhookUrl}" \\
  -H "Content-Type: application/json" \\
  -H "X-Foodus-Api-Key: ${apiKey || 'YOUR_FOODUS_API_KEY'}" \\
  -d '{"event":"order.created","order_number":"105","external_order_id":"FD-105","estimated_minutes":10}'`;

  return (
    <div className="space-y-6">
      {/* Top Status Banner */}
      <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-sky-500/15 border border-sky-500/30 text-sky-400 flex items-center justify-center shrink-0">
            <PlugZap className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white">
                {isAr ? 'ربط نظام المطبخ والكاشير Foodus POS' : 'Foodus POS & KDS Integration'}
              </h2>
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                  enabled
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                }`}
              >
                {enabled ? (isAr ? 'مفعّل' : 'ENABLED') : isAr ? 'غير مفعّل' : 'DISABLED'}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
              {isAr
                ? 'استقبل طلبات Foodus وحالات التحضير والجاهزية لحظياً، وأرسل رابط التتبع لطباعته كـ QR على الفاتورة.'
                : 'Receive Foodus orders & KDS ready events in real time and return a live QR tracking URL for receipts.'}
            </p>
            {lastSyncAt && (
              <p className="text-[11px] text-zinc-500 font-mono mt-1">
                {isAr ? 'آخر مزامنة:' : 'Last sync:'}{' '}
                {new Date(lastSyncAt).toLocaleString(isAr ? 'ar-SA' : 'en-US')}
              </p>
            )}
          </div>
        </div>

        <label className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-[#18181C] border border-white/[0.08] cursor-pointer shrink-0 self-start sm:self-center">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="w-5 h-5 accent-emerald-500 cursor-pointer"
          />
          <span className="text-xs font-bold text-white">
            {isAr ? 'تفعيل الربط' : 'Enable Integration'}
          </span>
        </label>
      </div>

      {/* Credentials & Configuration Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-5 bg-[#121215] border border-white/[0.08] rounded-3xl p-5 sm:p-6">
          <h3 className="text-sm font-bold text-white border-b border-white/[0.06] pb-3">
            {isAr ? 'بيانات الاتصال والمفاتيح السرية' : 'Connection Endpoint & Credentials'}
          </h3>

          {/* Webhook URL */}
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
              {isAr ? 'رابط Webhook لاستقبال طلبات Foodus (POST)' : 'Foodus Webhook URL (POST)'}
            </label>
            <div className="flex items-center gap-2 bg-[#18181C] border border-white/[0.08] rounded-xl p-2">
              <code className="flex-1 min-w-0 truncate text-xs font-mono text-emerald-300 px-2 dir-ltr text-start">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={() => handleCopy('webhook', webhookUrl)}
                className="min-h-[36px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-xs flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {copiedField === 'webhook' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'webhook' ? (isAr ? 'تم' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {/* API Key */}
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
              {isAr ? 'مفتاح API (Header: X-Foodus-Api-Key)' : 'API Key (Header: X-Foodus-Api-Key)'}
            </label>
            <div className="flex items-center gap-2 bg-[#18181C] border border-white/[0.08] rounded-xl p-2">
              <code className="flex-1 min-w-0 truncate text-xs font-mono text-zinc-200 px-2 dir-ltr text-start">
                {apiKey
                  ? showKey
                    ? apiKey
                    : `${apiKey.slice(0, 10)}••••••••••••••••••••`
                  : isAr
                  ? 'اضغط حفظ لتوليد المفتاح تلقائياً'
                  : 'Click Save to auto-generate'}
              </code>
              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                aria-label="Toggle API Key visibility"
                className="min-h-[36px] min-w-[36px] rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => handleCopy('apiKey', apiKey)}
                disabled={!apiKey}
                className="min-h-[36px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-xs flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-40"
              >
                {copiedField === 'apiKey' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'apiKey' ? (isAr ? 'تم' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {/* Webhook Secret */}
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
              {isAr ? 'مفتاح التوقيع (HMAC-SHA256 Secret)' : 'Webhook Signing Secret (HMAC-SHA256)'}
            </label>
            <div className="flex items-center gap-2 bg-[#18181C] border border-white/[0.08] rounded-xl p-2">
              <code className="flex-1 min-w-0 truncate text-xs font-mono text-zinc-200 px-2 dir-ltr text-start">
                {webhookSecret
                  ? showSecret
                    ? webhookSecret
                    : `${webhookSecret.slice(0, 10)}••••••••••••••••••••`
                  : isAr
                  ? 'اضغط حفظ لتوليد المفتاح تلقائياً'
                  : 'Click Save to auto-generate'}
              </code>
              <button
                type="button"
                onClick={() => setShowSecret(!showSecret)}
                aria-label="Toggle Secret visibility"
                className="min-h-[36px] min-w-[36px] rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => handleCopy('secret', webhookSecret)}
                disabled={!webhookSecret}
                className="min-h-[36px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-xs flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-40"
              >
                {copiedField === 'secret' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'secret' ? (isAr ? 'تم' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {/* Branch ID & Defaults */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                {isAr ? 'معرف الفرع في Foodus (Branch ID)' : 'Foodus Branch ID (optional)'}
              </label>
              <input
                type="text"
                dir="ltr"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                placeholder="BR-01"
                className="w-full bg-[#18181C] border border-white/[0.08] rounded-xl px-3.5 py-2.5 text-base sm:text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                {isAr ? 'الوقت التقديري الافتراضي (دقيقة)' : 'Default Prep Time (mins)'}
              </label>
              <input
                type="number"
                min={1}
                max={180}
                value={defaultEst}
                onChange={(e) => setDefaultEst(Number(e.target.value))}
                className="w-full bg-[#18181C] border border-white/[0.08] rounded-xl px-3.5 py-2.5 text-base sm:text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Outbound Callback URL */}
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
              {isAr
                ? 'رابط Callback اختياري لإبلاغ Foodus عند تحديث الطلب'
                : 'Optional Outbound Callback URL (to notify Foodus)'}
            </label>
            <input
              type="url"
              dir="ltr"
              value={callbackUrl}
              onChange={(e) => setCallbackUrl(e.target.value)}
              placeholder="https://your-foodus-server.com/webhooks/chimer"
              className="w-full bg-[#18181C] border border-white/[0.08] rounded-xl px-3.5 py-2.5 text-base sm:text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          {saveMessage && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs flex items-center gap-2 border ${
                saveMessage.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {saveMessage.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{saveMessage.text}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleSave(false)}
              className="flex-1 min-h-[44px] py-3 px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#052E16] font-bold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? (isAr ? 'جارِ الحفظ...' : 'Saving...') : isAr ? 'حفظ إعدادات الربط' : 'Save Integration'}</span>
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                if (
                  window.confirm(
                    isAr
                      ? 'سيؤدي توليد مفاتيح جديدة إلى إيقاف المفاتيح القديمة فوراً. هل تريد المتابعة؟'
                      : 'Regenerating keys invalidates old keys immediately. Continue?'
                  )
                ) {
                  handleSave(true);
                }
              }}
              className="min-h-[44px] py-3 px-4 rounded-xl bg-[#18181C] hover:bg-[#222228] border border-white/[0.1] text-zinc-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isAr ? 'توليد مفاتيح جديدة' : 'Rotate Keys'}</span>
            </button>
          </div>
        </div>

        {/* Right Column: Live Simulator + Logs */}
        <div className="lg:col-span-5 space-y-5">
          {/* Simulator */}
          <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-5 sm:p-6 space-y-3.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Play className="w-4 h-4 text-emerald-400" />
              <span>{isAr ? 'اختبار حي فوري (طلب #F101)' : 'Live Foodus Simulator (#F101)'}</span>
            </h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {isAr
                ? 'اختبر كيف تظهر طلبات Foodus في شاشة الكاشير والتلفاز وجوال الزبون بنقرة واحدة.'
                : 'Simulate incoming Foodus events to verify Cashier, TV, and Guest Pager sync.'}
            </p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={isSimulating !== null}
                onClick={() => handleSimulate('order.created')}
                className="min-h-[42px] px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isAr ? '1. إرسال طلب جديد (order.created)' : '1. Send order.created'}</span>
              </button>
              <button
                type="button"
                disabled={isSimulating !== null}
                onClick={() => handleSimulate('order.ready')}
                className="min-h-[42px] px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>{isAr ? '2. الطلب جاهز (order.ready)' : '2. Trigger order.ready'}</span>
              </button>
              <button
                type="button"
                disabled={isSimulating !== null}
                onClick={() => handleSimulate('order.completed')}
                className="min-h-[42px] px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-zinc-200 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isAr ? '3. تم الاستلام (order.completed)' : '3. Mark order.completed'}</span>
              </button>
            </div>
          </div>

          {/* Recent Webhook Logs */}
          <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-5 sm:p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {isAr ? 'سجل آخر الأحداث (Webhooks)' : 'Recent Webhook Logs'}
              </h3>
              <button
                type="button"
                onClick={loadLogs}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                title={isAr ? 'تحديث السجل' : 'Refresh logs'}
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            {logs.length === 0 ? (
              <p className="text-xs text-zinc-500 py-6 text-center border border-dashed border-white/[0.08] rounded-2xl">
                {isAr ? 'لا توجد أحداث مسجلة بعد — جرّب المحاكاة بالأعلى.' : 'No events yet — try the simulator above.'}
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto custom-scrollbar pe-1">
                {logs.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-2.5 rounded-xl bg-[#18181C] border border-white/[0.06] text-[11px] flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-mono">
                        {entry.direction === 'inbound' ? (
                          <ArrowDownLeft className="w-3 h-3 text-sky-400 shrink-0" />
                        ) : (
                          <ArrowUpRight className="w-3 h-3 text-amber-400 shrink-0" />
                        )}
                        <span className="font-bold text-white truncate">{entry.event}</span>
                        {entry.orderNumber && (
                          <span className="text-zinc-400">#{entry.orderNumber}</span>
                        )}
                      </div>
                      <p className="text-zinc-400 mt-0.5 leading-snug">{entry.message}</p>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] shrink-0 ${
                        entry.status === 'success'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : entry.status === 'error'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {entry.httpStatus || 'ERR'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Developer Quick-Start Snippet */}
      <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-5 sm:p-6 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Code2 className="w-4 h-4 text-sky-400" />
            <span>{isAr ? 'مثال ربط سريع (cURL / Foodus POS)' : 'Quick-Start Integration Example (cURL)'}</span>
          </h3>
          <button
            type="button"
            onClick={() => handleCopy('curl', sampleCurl)}
            className="min-h-[34px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {copiedField === 'curl' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedField === 'curl' ? (isAr ? 'تم' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
          </button>
        </div>
        <pre
          dir="ltr"
          className="bg-[#09090B] border border-white/[0.06] rounded-2xl p-4 text-[11px] font-mono text-zinc-300 overflow-x-auto leading-relaxed"
        >
          {sampleCurl}
        </pre>
      </div>
    </div>
  );
};
