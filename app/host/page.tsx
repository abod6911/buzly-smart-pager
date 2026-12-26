'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Users,
  BellRing,
  CheckCircle2,
  UserPlus,
  Undo2,
  XCircle,
  LogOut,
  RefreshCw,
  ArrowRight,
  Clock,
  Sparkles,
  Phone,
  Lock,
} from 'lucide-react';
import { useLanguage, LanguageSwitcher } from '@/context/LanguageContext';
import type {
  HostKpis,
  WaitlistAiBrief,
  WaitlistEntry,
  SeatingPreference,
} from '@/types/waitlist';

interface HostSessionInfo {
  email: string;
  restaurantSlug: string;
  role: string;
}

interface HostWaitlistPayload {
  waiting: WaitlistEntry[];
  called: WaitlistEntry[];
  kpis: HostKpis;
  restaurantSlug: string;
  restaurantName: string;
}

const CLAIM_WINDOW_MS = 5 * 60 * 1000;

function formatTicketNum(n: number): string {
  return String(n).padStart(3, '0');
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export default function HostStandPage() {
  const { language, isRTL } = useLanguage();
  const isAr = language === 'ar';

  const [checkingSession, setCheckingSession] = useState(true);
  const [session, setSession] = useState<HostSessionInfo | null>(null);

  // Login form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // Real Waitlist State (matching exact /api/host/waitlist response shape)
  const [waiting, setWaiting] = useState<WaitlistEntry[]>([]);
  const [called, setCalled] = useState<WaitlistEntry[]>([]);
  const [kpis, setKpis] = useState<HostKpis | null>(null);
  const [restaurantName, setRestaurantName] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [busyId, setBusyId] = useState<string | null>(null);
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [walkInName, setWalkInName] = useState('');
  const [walkInSize, setWalkInSize] = useState(2);
  const [walkInSeating, setWalkInSeating] = useState<SeatingPreference>('either');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInBusy, setWalkInBusy] = useState(false);
  const [brief, setBrief] = useState<WaitlistAiBrief | null>(null);
  const [loadingBrief, setLoadingBrief] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const fetchWaitlist = useCallback(async () => {
    try {
      const res = await fetch('/api/host/waitlist', { cache: 'no-store' });
      if (res.status === 401) {
        setSession(null);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as HostWaitlistPayload;
      setWaiting(Array.isArray(data.waiting) ? data.waiting : []);
      setCalled(Array.isArray(data.called) ? data.called : []);
      if (data.kpis) setKpis(data.kpis);
      if (data.restaurantName) setRestaurantName(data.restaurantName);
    } catch {}
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/host/session', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data?.authenticated && data?.session) {
            setSession(data.session);
          }
        }
      } catch {} finally {
        setCheckingSession(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!session) return;
    fetchWaitlist();

    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/host/stream');
      es.onmessage = () => {
        fetchWaitlist();
      };
    } catch {}

    const poll = setInterval(fetchWaitlist, 6000);
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      if (es) es.close();
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [session, fetchWaitlist]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await fetch('/api/host/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setLoginError(data?.error || (isAr ? 'بيانات الدخول غير صحيحة' : 'Invalid credentials'));
        return;
      }
      setSession(data.session);
      setPassword('');
    } catch {
      setLoginError(isAr ? 'تعذر الاتصال بالخادم' : 'Network error');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/host/logout', { method: 'POST' });
    } catch {}
    setSession(null);
    setWaiting([]);
    setCalled([]);
    setKpis(null);
    setBrief(null);
  };

  const runEntryAction = async (
    id: string,
    action: 'notify' | 'undo-notify' | 'seat' | 'no-show'
  ) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/host/entries/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
      });
      if (res.ok) {
        await fetchWaitlist();
        const labelMap = {
          notify: isAr ? 'تم استدعاء الضيف وإطلاق الرنين' : 'Guest notified',
          'undo-notify': isAr ? 'تم إرجاع التذكرة للانتظار' : 'Returned to waiting',
          seat: isAr ? 'تم إجلاس الضيف' : 'Guest seated',
          'no-show': isAr ? 'تم تسجيل عدم حضور' : 'Marked no-show',
        };
        showToast(labelMap[action]);
      }
    } catch {} finally {
      setBusyId(null);
    }
  };

  const handleAddWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkInName.trim()) return;
    setWalkInBusy(true);
    try {
      const res = await fetch('/api/host/walk-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: walkInName.trim(),
          partySize: walkInSize,
          seatingPreference: walkInSeating,
          phoneNumber: walkInPhone.trim() || null,
        }),
      });
      if (res.ok) {
        setWalkInName('');
        setWalkInPhone('');
        setWalkInSize(2);
        setShowWalkIn(false);
        await fetchWaitlist();
        showToast(isAr ? 'تمت إضافة الضيف لقائمة الانتظار' : 'Walk-in added');
      }
    } catch {} finally {
      setWalkInBusy(false);
    }
  };

  const loadBrief = async () => {
    setLoadingBrief(true);
    try {
      const res = await fetch('/api/host/insights', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data?.brief) {
        setBrief(data.brief as WaitlistAiBrief);
      }
    } catch {} finally {
      setLoadingBrief(false);
    }
  };

  if (checkingSession) {
    return (
      <div className="min-h-[100dvh] bg-[#09090B] text-white flex items-center justify-center p-4">
        <div className="w-8 h-8 rounded-full border-2 border-amber-400 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-[100dvh] bg-[#09090B] text-white flex flex-col items-center justify-center p-4 pb-safe">
        <div className="w-full max-w-sm bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-7 shadow-2xl">
          <div className="flex items-center justify-between mb-6">
            <Link
              href="/"
              className="text-xs text-zinc-400 hover:text-white flex items-center gap-1"
            >
              <ArrowRight className={`w-3.5 h-3.5 ${isRTL ? '' : 'rotate-180'}`} />
              <span>{isAr ? 'الرئيسية' : 'Home'}</span>
            </Link>
            <LanguageSwitcher variant="minimal" />
          </div>

          <div className="text-center mb-6">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-300 flex items-center justify-center mx-auto mb-3">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-white">
              {isAr ? 'شاشة الاستقبال (Host Stand)' : 'Host Stand Login'}
            </h1>
            <p className="text-xs text-zinc-400 mt-1">
              {isAr ? 'إدارة قائمة انتظار الطاولات واستدعاء الضيوف' : 'Manage the live table waitlist'}
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                {isAr ? 'البريد الإلكتروني' : 'Email'}
              </label>
              <input
                type="email"
                required
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="host@chimer.app"
                className="w-full bg-[#09090B] border border-white/[0.1] rounded-xl px-3.5 py-3 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                {isAr ? 'كلمة المرور' : 'Password'}
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-[#09090B] border border-white/[0.1] rounded-xl px-3.5 py-3 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            {loginError && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl p-3">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full min-h-[46px] rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-sm transition-colors cursor-pointer disabled:opacity-50"
            >
              {loggingIn ? (isAr ? 'جارِ الدخول...' : 'Signing in...') : isAr ? 'دخول الاستقبال' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#09090B] text-white flex flex-col pb-safe">
      <header className="border-b border-white/[0.08] bg-[#09090B]/90 backdrop-blur-md sticky top-0 z-30 px-3 sm:px-6 py-3 pt-safe">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-zinc-300 shrink-0"
            >
              <ArrowRight className={`w-4 h-4 ${isRTL ? '' : 'rotate-180'}`} />
            </Link>
            <div className="min-w-0">
              <h1 className="font-bold text-sm sm:text-base text-white truncate">
                {isAr
                  ? `استقبال ${restaurantName || session.restaurantSlug}`
                  : `${restaurantName || session.restaurantSlug} Host Stand`}
              </h1>
              <p className="hidden sm:block text-[11px] text-zinc-400">
                {session.email} • /{session.restaurantSlug}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <LanguageSwitcher variant="minimal" />
            <button
              type="button"
              onClick={loadBrief}
              disabled={loadingBrief}
              className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-semibold text-amber-300 flex items-center gap-1.5 cursor-pointer"
              title={isAr ? 'ملخص الوردية' : 'Shift Brief'}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{isAr ? 'ملخص' : 'Brief'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowWalkIn(!showWalkIn)}
              className="min-h-[38px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isAr ? 'إضافة ضيف' : 'Walk-in'}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/20 cursor-pointer"
              title={isAr ? 'تسجيل الخروج' : 'Sign out'}
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-3 sm:p-6 space-y-5">
        {toast && (
          <div className="px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold text-center">
            {toast}
          </div>
        )}

        {brief && (
          <div className="bg-[#121215] border border-amber-500/25 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isAr ? 'ملخص أداء قائمة الانتظار (بيانات حقيقية)' : 'Waitlist Shift Brief'}</span>
                </p>
                <p className="text-xs text-zinc-200 leading-relaxed">{brief.summaryWhereLost}</p>
              </div>
              <button
                type="button"
                onClick={() => setBrief(null)}
                className="text-xs text-zinc-500 hover:text-white shrink-0 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {brief.stats && (
              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="bg-[#18181C] rounded-xl p-2 border border-white/[0.06]">
                  <span className="text-zinc-400 block">{isAr ? 'تم إجلاسهم' : 'Seated'}</span>
                  <span className="font-mono font-bold text-emerald-400 text-sm">{brief.stats.seatedCount}</span>
                </div>
                <div className="bg-[#18181C] rounded-xl p-2 border border-white/[0.06]">
                  <span className="text-zinc-400 block">{isAr ? 'غادروا' : 'Left'}</span>
                  <span className="font-mono font-bold text-amber-300 text-sm">{brief.stats.leftCount}</span>
                </div>
                <div className="bg-[#18181C] rounded-xl p-2 border border-white/[0.06]">
                  <span className="text-zinc-400 block">{isAr ? 'عدم حضور' : 'No-show'}</span>
                  <span className="font-mono font-bold text-rose-400 text-sm">{brief.stats.noShowCount}</span>
                </div>
              </div>
            )}

            {Array.isArray(brief.recommendations) && brief.recommendations.length > 0 && (
              <ul className="space-y-1 text-xs text-zinc-400 list-disc list-inside">
                {brief.recommendations.map((rec, i) => (
                  <li key={i}>{rec}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {showWalkIn && (
          <form
            onSubmit={handleAddWalkIn}
            className="bg-[#121215] border border-white/[0.1] rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
          >
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {isAr ? 'الاسم' : 'Guest Name'}
              </label>
              <input
                type="text"
                required
                value={walkInName}
                onChange={(e) => setWalkInName(e.target.value)}
                placeholder={isAr ? 'مثال: خالد' : 'e.g. Sarah'}
                className="w-full bg-[#18181C] border border-white/[0.08] rounded-xl px-3 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {isAr ? 'عدد الأشخاص' : 'Party Size'}
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={walkInSize}
                onChange={(e) => setWalkInSize(Number(e.target.value))}
                className="w-full bg-[#18181C] border border-white/[0.08] rounded-xl px-3 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {isAr ? 'المكان المفضل' : 'Seating'}
              </label>
              <select
                value={walkInSeating}
                onChange={(e) => setWalkInSeating(e.target.value as SeatingPreference)}
                className="w-full bg-[#18181C] border border-white/[0.08] rounded-xl px-3 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
              >
                <option value="either">{isAr ? 'أي مكان' : 'Either'}</option>
                <option value="inside">{isAr ? 'داخلي' : 'Inside'}</option>
                <option value="patio">{isAr ? 'خارجي' : 'Patio'}</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {isAr ? 'الجوال (اختياري)' : 'Phone (optional)'}
              </label>
              <input
                type="tel"
                dir="ltr"
                value={walkInPhone}
                onChange={(e) => setWalkInPhone(e.target.value)}
                placeholder="05XXXXXXXX"
                className="w-full bg-[#18181C] border border-white/[0.08] rounded-xl px-3 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <button
              type="submit"
              disabled={walkInBusy}
              className="min-h-[40px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#052E16] font-bold text-xs cursor-pointer disabled:opacity-50"
            >
              {walkInBusy ? '...' : isAr ? 'إضافة للقائمة' : 'Add to List'}
            </button>
          </form>
        )}

        {/* Real KPI Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-[#121215] border border-white/[0.08] rounded-2xl p-3.5 text-center">
            <p className="text-[11px] text-zinc-400">{isAr ? 'بالانتظار' : 'Waiting'}</p>
            <p className="text-2xl font-bold font-mono text-amber-300 mt-0.5 tabular-nums">
              {kpis?.waitingCount ?? waiting.length}
            </p>
          </div>
          <div className="bg-[#121215] border border-emerald-500/20 rounded-2xl p-3.5 text-center">
            <p className="text-[11px] text-emerald-400">{isAr ? 'تم نداؤهم' : 'Called'}</p>
            <p className="text-2xl font-bold font-mono text-emerald-400 mt-0.5 tabular-nums">
              {kpis?.calledCount ?? called.length}
            </p>
          </div>
          <div className="bg-[#121215] border border-white/[0.08] rounded-2xl p-3.5 text-center">
            <p className="text-[11px] text-zinc-400">{isAr ? 'تم إجلاسهم اليوم' : 'Seated Today'}</p>
            <p className="text-2xl font-bold font-mono text-white mt-0.5 tabular-nums">
              {kpis?.seatedCount ?? 0}
            </p>
          </div>
          <div className="bg-[#121215] border border-white/[0.08] rounded-2xl p-3.5 text-center">
            <p className="text-[11px] text-zinc-400">{isAr ? 'متوسط الانتظار' : 'Avg Wait'}</p>
            <p className="text-2xl font-bold font-mono text-zinc-200 mt-0.5 tabular-nums">
              {kpis?.avgWaitMinutes ?? 5}
              <span className="text-xs text-zinc-500 ms-1">{isAr ? 'د' : 'm'}</span>
            </p>
          </div>
        </div>

        {/* Two Columns: Waiting & Called */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Waiting Column */}
          <section className="bg-[#121215] border border-white/[0.08] rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h2 className="text-sm font-bold text-zinc-200 flex items-center gap-2">
                <Users className="w-4 h-4 text-amber-300" />
                <span>{isAr ? 'قائمة الانتظار' : 'Waiting List'}</span>
              </h2>
              <button
                type="button"
                onClick={fetchWaitlist}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            {waiting.length === 0 ? (
              <p className="text-xs text-zinc-500 py-10 text-center">
                {isAr ? 'لا يوجد ضيوف بالانتظار حالياً' : 'No parties waiting right now'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {waiting.map((entry) => (
                  <div
                    key={entry.id}
                    className="bg-[#18181C] border border-white/[0.08] rounded-xl p-3.5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span dir="ltr" className="font-mono font-bold text-sm bg-zinc-900 px-2 py-0.5 rounded-lg text-amber-300">
                            #{formatTicketNum(entry.ticketNumber)}
                          </span>
                          <span className="font-bold text-sm text-white">
                            {entry.guestName || (isAr ? 'ضيف' : 'Guest')}
                          </span>
                          <span className="text-xs text-zinc-400">
                            ({entry.partySize} {isAr ? 'أشخاص' : 'guests'})
                          </span>
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-[11px] text-zinc-400 flex-wrap">
                          <span className="capitalize">{entry.seatingPreference}</span>
                          {entry.phoneNumber && (
                            <span className="inline-flex items-center gap-1 font-mono dir-ltr">
                              <Phone className="w-3 h-3" /> {entry.phoneNumber}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {Math.max(0, Math.floor((nowMs - new Date(entry.joinedAt).getTime()) / 60000))}
                            {isAr ? 'د' : 'm'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busyId === entry.id}
                        onClick={() => runEntryAction(entry.id, 'notify')}
                        className="min-h-[40px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#052E16] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <BellRing className="w-3.5 h-3.5" />
                        <span>{isAr ? 'نداء الطاولة' : 'Notify'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === entry.id}
                        onClick={() => runEntryAction(entry.id, 'seat')}
                        className="min-h-[40px] rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>{isAr ? 'إجلاس' : 'Seat'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Called Column */}
          <section className="bg-[#121215] border border-emerald-500/20 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h2 className="text-sm font-bold text-emerald-400 flex items-center gap-2">
                <BellRing className="w-4 h-4" />
                <span>{isAr ? 'طاولات جاهزة (تم النداء)' : 'Called / On Their Way'}</span>
              </h2>
            </div>

            {called.length === 0 ? (
              <p className="text-xs text-zinc-500 py-10 text-center">
                {isAr ? 'لا توجد طاولات قيد النداء' : 'No guests called yet'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {called.map((entry) => {
                  const remainingMs = entry.calledAt
                    ? Math.max(0, new Date(entry.calledAt).getTime() + CLAIM_WINDOW_MS - nowMs)
                    : CLAIM_WINDOW_MS;
                  return (
                    <div
                      key={entry.id}
                      className="bg-[#071F18] border border-emerald-500/30 rounded-xl p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span dir="ltr" className="font-mono font-bold text-sm bg-emerald-500 text-[#052E16] px-2 py-0.5 rounded-lg">
                            #{formatTicketNum(entry.ticketNumber)}
                          </span>
                          <span className="font-bold text-sm text-white">
                            {entry.guestName || (isAr ? 'ضيف' : 'Guest')}
                          </span>
                          <span className="text-xs text-emerald-200/80">
                            ({entry.partySize})
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {entry.status === 'on_my_way' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-400 text-zinc-950">
                              {isAr ? 'في الطريق' : 'On the way'}
                            </span>
                          )}
                          <span dir="ltr" className="font-mono text-xs font-bold text-emerald-200">
                            {formatCountdown(remainingMs)}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          disabled={busyId === entry.id}
                          onClick={() => runEntryAction(entry.id, 'seat')}
                          className="min-h-[40px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#052E16] font-bold text-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{isAr ? 'إجلاس' : 'Seat'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === entry.id}
                          onClick={() => runEntryAction(entry.id, 'undo-notify')}
                          className="min-h-[40px] rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-amber-300 font-semibold text-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          <span>{isAr ? 'تراجع' : 'Undo'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === entry.id}
                          onClick={() => runEntryAction(entry.id, 'no-show')}
                          className="min-h-[40px] rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-semibold text-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{isAr ? 'لم يحضر' : 'No-show'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
