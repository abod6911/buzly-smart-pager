'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  BellRing,
  CheckCircle2,
  Clock,
  LogOut,
  Radio,
  ShieldCheck,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { GuestTicketProjection, SeatingPreference } from '@/types/waitlist';
import { formatOrdinal } from '@/lib/wait-estimator';
import { waitlistBuzzer } from '@/lib/waitlist-buzzer';
import { useWakeLock } from '@/lib/useWakeLock';
import { useLanguage, LanguageSwitcher } from '@/context/LanguageContext';

const PARTY_SIZES = [1, 2, 3, 4, 5, 6, 7, 8] as const;

function formatTicketNum(n: number): string {
  return String(n).padStart(3, '0');
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function JoinWaitlistContent() {
  const searchParams = useSearchParams();
  const slug = (searchParams.get('slug') || 'demo-cafe').toLowerCase().trim();
  const { language, isRTL } = useLanguage();
  const isAr = language === 'ar';

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [ticket, setTicket] = useState<GuestTicketProjection | null>(null);

  // Join form state — strictly zero fake defaults
  const [restaurantName, setRestaurantName] = useState('');
  const [nextTicketNumber, setNextTicketNumber] = useState(1);
  const [waitingCount, setWaitingCount] = useState(0);
  const [estimateMinutes, setEstimateMinutes] = useState(5);

  const [name, setName] = useState('');
  const [partySize, setPartySize] = useState<number>(2);
  const [seatingPreference, setSeatingPreference] = useState<SeatingPreference>('either');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Ticket live state
  const [sseConnected, setSseConnected] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const prevStatusRef = useRef<string | null>(null);

  const shouldStayAwake = Boolean(
    ticket && (ticket.status === 'waiting' || ticket.status === 'called')
  );
  const wakeLock = useWakeLock(shouldStayAwake);

  const formatSeatingLabel = useCallback(
    (pref: SeatingPreference): string => {
      if (pref === 'inside') return isAr ? 'داخلي' : 'inside';
      if (pref === 'patio') return isAr ? 'خارجي' : 'patio';
      return isAr ? 'أول طاولة متاحة' : 'first open table';
    },
    [isAr]
  );

  const fetchMyTicket = useCallback(async (): Promise<GuestTicketProjection | null> => {
    try {
      const res = await fetch('/api/waitlist/my-ticket', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = (await res.json()) as { ticket?: GuestTicketProjection };
      return data.ticket || null;
    } catch {
      return null;
    }
  }, []);

  const fetchEstimate = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/waitlist/estimate?slug=${encodeURIComponent(slug)}&partySize=${partySize}&seating=${seatingPreference}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();
      setEstimateMinutes(data.estimateMinutes ?? 5);
      setWaitingCount(data.waitingCount ?? 0);
      setNextTicketNumber(data.nextTicketNumber ?? 1);
      if (data.restaurantName) setRestaurantName(data.restaurantName);
    } catch {
      // Non-blocking
    }
  }, [slug, partySize, seatingPreference]);

  useEffect(() => {
    let active = true;
    (async () => {
      const existing = await fetchMyTicket();
      if (!active) return;
      if (
        existing &&
        existing.status !== 'left' &&
        existing.status !== 'seated' &&
        existing.status !== 'no_show'
      ) {
        setTicket(existing);
        prevStatusRef.current = existing.status;
      }
      setLoadingInitial(false);
    })();
    return () => {
      active = false;
    };
  }, [fetchMyTicket]);

  useEffect(() => {
    if (!ticket && !loadingInitial) {
      fetchEstimate();
    }
  }, [ticket, loadingInitial, fetchEstimate]);

  // 1-second tick for 5:00 claim countdown when called
  useEffect(() => {
    if (!ticket || (ticket.status !== 'called' && ticket.status !== 'on_my_way')) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticket?.status]);

  // Trigger buzzer loop when status transitions to called
  useEffect(() => {
    const status = ticket?.status || null;
    if (status === 'called' && prevStatusRef.current !== 'called') {
      waitlistBuzzer.startPagerLoop();
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([400, 150, 400, 150, 800]);
        } catch {}
      }
    } else if (status !== 'called') {
      waitlistBuzzer.stopPagerLoop();
    }
    prevStatusRef.current = status;
    return () => {
      if (status !== 'called') {
        waitlistBuzzer.stopPagerLoop();
      }
    };
  }, [ticket?.status]);

  // Dedicated per-ticket SSE stream + calm 6s fallback
  useEffect(() => {
    if (
      !ticket ||
      ticket.status === 'left' ||
      ticket.status === 'seated' ||
      ticket.status === 'no_show'
    ) {
      setSseConnected(false);
      return;
    }

    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/waitlist/stream');
      es.onopen = () => setSseConnected(true);
      es.onerror = () => setSseConnected(false);
      es.onmessage = async (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { type?: string };
          if (msg.type === 'CONNECTED') {
            setSseConnected(true);
            return;
          }
          const updated = await fetchMyTicket();
          if (updated) {
            setTicket(updated);
          }
        } catch {}
      };
    } catch {
      setSseConnected(false);
    }

    const poll = setInterval(async () => {
      const updated = await fetchMyTicket();
      if (updated) {
        setTicket(updated);
      }
    }, 6000);

    return () => {
      if (es) es.close();
      clearInterval(poll);
    };
  }, [ticket?.realtimeChannel, ticket?.status, fetchMyTicket]);

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const unlocked = await waitlistBuzzer.unlock();
    setAudioUnlocked(unlocked);

    setSubmitting(true);
    setFormError(null);

    try {
      const res = await fetch('/api/waitlist/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantSlug: slug,
          name: name.trim() || undefined,
          partySize,
          seatingPreference,
          phoneNumber: phoneNumber.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(
          data.error ||
            (isAr ? 'تعذر إضافتك للقائمة، حاول مرة أخرى.' : 'Could not join the line. Please try again.')
        );
        return;
      }
      prevStatusRef.current = data.ticket.status;
      setTicket(data.ticket);
    } catch {
      setFormError(
        isAr ? 'تعذر الاتصال بالخادم، تحقق من الإنترنت.' : 'Network error. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleOnMyWay = async () => {
    setActionBusy(true);
    waitlistBuzzer.stopPagerLoop();
    try {
      const res = await fetch('/api/waitlist/on-my-way', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.ticket) {
        setTicket(data.ticket);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleLeaveLine = async () => {
    setActionBusy(true);
    waitlistBuzzer.stopPagerLoop();
    try {
      const res = await fetch('/api/waitlist/leave', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.ticket) {
        setTicket(data.ticket);
      } else {
        setTicket(null);
      }
      setShowLeaveModal(false);
    } finally {
      setActionBusy(false);
    }
  };

  const handleTestBuzzer = async () => {
    const ok = await waitlistBuzzer.unlock();
    setAudioUnlocked(ok);
    waitlistBuzzer.playPagerBurst();
  };

  const handleResetToJoin = () => {
    waitlistBuzzer.stopPagerLoop();
    setTicket(null);
    setFormError(null);
    setName('');
    setPhoneNumber('');
    fetchEstimate();
  };

  const claimMsRemaining = useMemo(() => {
    if (!ticket?.claimDeadlineAt) return 5 * 60 * 1000;
    return Math.max(0, new Date(ticket.claimDeadlineAt).getTime() - nowMs);
  }, [ticket?.claimDeadlineAt, nowMs]);

  if (loadingInitial) {
    return (
      <div className="min-h-[100dvh] bg-[#F4F1EA] flex items-center justify-center p-6">
        <div className="w-8 h-8 rounded-full border-2 border-zinc-900 border-t-transparent animate-spin" />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // STATE: CALLED — FULL-SCREEN TAKEOVER
  // ---------------------------------------------------------------------------
  if (ticket && ticket.status === 'called') {
    const formattedNum = formatTicketNum(ticket.ticketNumber);
    return (
      <div
        data-testid="called-takeover"
        className="min-h-[100dvh] bg-emerald-600 text-white flex flex-col justify-between p-5 sm:p-8 pb-safe"
      >
        <div className="max-w-md w-full mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2 text-emerald-100 text-sm font-semibold">
            <Radio className="w-4 h-4 animate-pulse" />
            <span>{ticket.restaurantName}</span>
          </div>
          <span
            dir="ltr"
            data-testid="claim-countdown"
            className="bg-emerald-700/80 border border-emerald-400/40 px-3 py-1 rounded-full font-mono text-sm font-bold flex items-center gap-1.5"
          >
            <Clock className="w-3.5 h-3.5" />
            {formatCountdown(claimMsRemaining)}
          </span>
        </div>

        <div className="max-w-md w-full mx-auto text-center my-auto py-8">
          <div className="w-20 h-20 rounded-full bg-white/20 backdrop-blur flex items-center justify-center mx-auto mb-6 animate-pulse">
            <BellRing className="w-10 h-10 text-white" />
          </div>

          <h1 className="text-4xl sm:text-5xl font-black tracking-tight mb-3">
            {isAr ? 'طاولتك جاهزة!' : 'Your table is ready!'}
          </h1>
          <p className="text-emerald-50 text-base sm:text-lg font-medium mb-6">
            {isAr
              ? 'تفضل بالتوجه إلى مكتب الاستقبال الآن.'
              : 'Head to the host stand to be seated.'}
          </p>

          <div className="bg-emerald-700/60 border border-emerald-400/30 rounded-3xl p-6 mb-6">
            <p className="text-emerald-200 text-xs uppercase tracking-widest font-bold mb-1">
              {isAr ? 'رقم التذكرة' : 'Ticket Number'}
            </p>
            <p dir="ltr" className="text-6xl sm:text-7xl font-black font-mono tracking-tight">
              #{formattedNum}
            </p>
            <p className="text-emerald-100 text-sm font-medium mt-2">
              {ticket.name} • {ticket.partySize} {isAr ? 'أشخاص' : 'guests'} •{' '}
              {formatSeatingLabel(ticket.seatingPreference)}
            </p>
          </div>

          <button
            type="button"
            disabled={actionBusy}
            onClick={handleOnMyWay}
            data-testid="on-my-way-btn"
            className="w-full min-h-[56px] bg-white hover:bg-emerald-50 active:scale-[0.98] text-emerald-950 font-extrabold text-lg py-4 px-6 rounded-2xl shadow-xl transition-all disabled:opacity-70 cursor-pointer"
          >
            {actionBusy
              ? isAr
                ? 'جارِ التأكيد...'
                : 'Confirming...'
              : isAr
              ? 'أنا في طريقي'
              : "I'm on my way"}
          </button>

          <button
            type="button"
            onClick={() => waitlistBuzzer.stopPagerLoop()}
            className="mt-4 text-emerald-100/90 hover:text-white text-sm font-medium underline underline-offset-4 cursor-pointer"
          >
            {isAr ? 'إيقاف صوت الرنين' : 'Silence buzzer sound'}
          </button>
        </div>

        <p className="max-w-md w-full mx-auto text-center text-emerald-100/80 text-xs">
          {isAr
            ? 'نحتفظ بطاولتك لمدة 5 دقائق قبل إتاحتها للدور التالي.'
            : 'We hold your table for 5 minutes before releasing it.'}
        </p>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // STATE: ON MY WAY
  // ---------------------------------------------------------------------------
  if (ticket && ticket.status === 'on_my_way') {
    const formattedNum = formatTicketNum(ticket.ticketNumber);
    return (
      <div
        data-testid="on-my-way-view"
        className="min-h-[100dvh] bg-emerald-700 text-white flex flex-col justify-between p-6 pb-safe"
      >
        <div className="max-w-md w-full mx-auto flex items-center justify-between text-emerald-100 text-sm font-semibold">
          <span>{ticket.restaurantName}</span>
          <span dir="ltr" className="font-mono">
            #{formattedNum}
          </span>
        </div>

        <div className="max-w-md w-full mx-auto text-center my-auto py-8">
          <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 className="w-9 h-9 text-white" />
          </div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight mb-3">
            {isAr ? 'بانتظارك عند الاستقبال' : 'See you at the host stand'}
          </h1>
          <p className="text-emerald-50 text-base mb-6">
            {isAr
              ? `تم إبلاغ موظف الاستقبال بأنك في طريقك (#${formattedNum}).`
              : `The host knows you're heading over with ticket #${formattedNum}.`}
          </p>
          <div
            dir="ltr"
            className="inline-flex items-center gap-2 bg-emerald-800/70 border border-emerald-400/30 rounded-full px-4 py-2 font-mono font-bold text-sm"
          >
            <Clock className="w-4 h-4" />
            {isAr ? 'الوقت المتبقي:' : 'Hold expires in'} {formatCountdown(claimMsRemaining)}
          </div>
        </div>

        <div className="max-w-md w-full mx-auto text-center">
          <button
            type="button"
            onClick={() => setShowLeaveModal(true)}
            className="text-emerald-100/80 hover:text-white text-sm underline underline-offset-4 cursor-pointer"
          >
            {isAr ? 'إلغاء الدور' : 'Cancel my spot'}
          </button>
        </div>

        {showLeaveModal && (
          <LeaveConfirmModal
            isAr={isAr}
            busy={actionBusy}
            onCancel={() => setShowLeaveModal(false)}
            onConfirm={handleLeaveLine}
          />
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // STATE: RESOLVED (SEATED / NO_SHOW / LEFT)
  // ---------------------------------------------------------------------------
  if (
    ticket &&
    (ticket.status === 'seated' || ticket.status === 'no_show' || ticket.status === 'left')
  ) {
    const title =
      ticket.status === 'seated'
        ? isAr
          ? 'نتمنى لك وقتاً ممتعاً!'
          : 'Enjoy your meal!'
        : ticket.status === 'no_show'
        ? isAr
          ? 'انتهت مهلة استلام الطاولة'
          : 'Table claim window expired'
        : isAr
        ? 'تمت مغادرة قائمة الانتظار'
        : 'You left the line';

    const subtitle =
      ticket.status === 'seated'
        ? isAr
          ? `تم إجلاس التذكرة #${formatTicketNum(ticket.ticketNumber)}.`
          : `Ticket #${formatTicketNum(ticket.ticketNumber)} has been seated.`
        : ticket.status === 'no_show'
        ? isAr
          ? 'يرجى مراجعة موظف الاستقبال أو حجز دور جديد.'
          : 'Please check with the host stand or rejoin.'
        : isAr
        ? 'تم إتاحة دورك للضيف التالي.'
        : 'Your spot has been freed for the next party.';

    return (
      <div className="min-h-[100dvh] bg-[#F4F1EA] text-zinc-900 flex items-center justify-center p-6 pb-safe">
        <div className="max-w-md w-full bg-[#FFFDF9] border border-zinc-200 rounded-3xl p-8 text-center shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-zinc-100 flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 className="w-7 h-7 text-zinc-800" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight mb-2">{title}</h1>
          <p className="text-zinc-600 text-sm mb-6">{subtitle}</p>
          <button
            type="button"
            onClick={handleResetToJoin}
            className="w-full min-h-[48px] bg-zinc-900 hover:bg-zinc-800 text-white font-semibold py-3.5 rounded-2xl transition-colors cursor-pointer"
          >
            {isAr ? 'حجز دور جديد' : 'Join the line again'}
          </button>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // STATE: WAITING TACTILE PERFORATED TICKET
  // ---------------------------------------------------------------------------
  if (ticket && ticket.status === 'waiting') {
    const formattedNum = formatTicketNum(ticket.ticketNumber);
    return (
      <div
        data-testid="waiting-ticket-view"
        className="min-h-[100dvh] bg-[#F4F1EA] text-zinc-900 flex flex-col justify-between p-4 sm:p-6 pb-safe"
      >
        <div className="max-w-md w-full mx-auto flex justify-end">
          <LanguageSwitcher variant="minimal" tone="light" />
        </div>

        <div className="max-w-md w-full mx-auto my-auto py-4">
          {!audioUnlocked && (
            <button
              type="button"
              onClick={handleTestBuzzer}
              className="w-full mb-3 bg-amber-100 hover:bg-amber-200/80 border border-amber-300 text-amber-950 rounded-2xl px-4 py-2.5 text-xs font-bold flex items-center justify-between transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Volume2 className="w-4 h-4 shrink-0" />
                {isAr ? 'انقر لتفعيل وتجربة رنين الطاولة' : 'Tap to enable & test table buzzer'}
              </span>
              <span className="underline shrink-0">{isAr ? 'تجربة' : 'Test'}</span>
            </button>
          )}

          <div className="drop-shadow-[0_14px_34px_rgba(24,24,27,0.08)]">
            {/* Upper Ticket Body */}
            <div className="bg-[#FFFDF9] border border-b-0 border-zinc-200/90 rounded-t-[28px] p-6 sm:p-7">
              <div className="flex items-center justify-between gap-2 mb-6">
                <span className="text-xs font-bold uppercase tracking-widest text-zinc-500 truncate">
                  {ticket.restaurantName}
                </span>
                <span
                  dir="ltr"
                  className="font-mono text-sm font-bold text-zinc-900 bg-zinc-100 px-3 py-1 rounded-full shrink-0"
                >
                  No. {formattedNum}
                </span>
              </div>

              <div className="text-center py-2">
                <div
                  data-testid="ticket-rank"
                  className="text-5xl sm:text-6xl font-black tracking-tight text-zinc-950 leading-none mb-2"
                >
                  {isAr ? `الترتيب #${ticket.place}` : `${formatOrdinal(ticket.place)} in line`}
                </div>
                <p className="text-sm font-medium text-zinc-600">
                  {ticket.name} • {ticket.partySize} {isAr ? 'أشخاص' : 'guests'} •{' '}
                  {formatSeatingLabel(ticket.seatingPreference)}
                </p>

                <div className="mt-5 inline-flex items-center gap-2 bg-amber-100 border border-amber-200 text-amber-950 px-4 py-1.5 rounded-full text-sm font-bold">
                  <Clock className="w-4 h-4 text-amber-700" />
                  <span>
                    {isAr
                      ? `حوالي ${ticket.estimateMinutes} دقيقة`
                      : `About ${ticket.estimateMinutes} minutes`}
                  </span>
                </div>
              </div>
            </div>

            {/* Perforated Tear Line (LTR-locked so notches NEVER flip in RTL) */}
            <div dir="ltr" className="relative flex items-center bg-[#FFFDF9] border-x border-zinc-200/90">
              <div className="w-5 h-10 bg-[#F4F1EA] rounded-r-full border-y border-r border-zinc-200/90 -ml-px" />
              <div className="flex-1 border-t-2 border-dashed border-zinc-300 mx-2" />
              <div className="w-5 h-10 bg-[#F4F1EA] rounded-l-full border-y border-l border-zinc-200/90 -mr-px" />
            </div>

            {/* Lower Ticket Stub */}
            <div className="bg-[#FAF7F0] border border-t-0 border-zinc-200/90 rounded-b-[28px] p-5 sm:p-7 pt-5 flex items-center gap-4 sm:gap-5">
              <div className="flex items-center justify-center w-12 shrink-0 border-e border-zinc-200 pe-4">
                <span
                  dir="ltr"
                  className="font-mono text-2xl font-black tracking-widest text-zinc-400 -rotate-90 select-none"
                >
                  {formattedNum}
                </span>
              </div>

              <div className="flex-1 space-y-2.5 text-start">
                <p className="text-sm font-medium text-zinc-700 leading-snug">
                  {isAr
                    ? 'سيرن هاتفك فور جاهزية طاولتك. أبقِ هذه الصفحة مفتوحة.'
                    : "We'll buzz this phone when your table is ready. Keep this page open."}
                </p>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        sseConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                      }`}
                    />
                    {sseConnected
                      ? isAr
                        ? 'مباشر • يتحدث دورك تلقائياً'
                        : 'Live. Updates automatically.'
                      : isAr
                      ? 'جارِ إعادة الاتصال...'
                      : 'Reconnecting...'}
                  </span>

                  {wakeLock.isActive && (
                    <span className="inline-flex items-center gap-1 text-zinc-500 font-medium">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      {isAr ? 'الشاشة تبقى مضيئة' : 'Screen staying awake'}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Utility Bar: REAL Test Buzzer + Leave Line */}
        <div className="max-w-md w-full mx-auto pt-3">
          <div className="bg-zinc-900 text-white rounded-2xl p-2 flex items-center justify-between gap-2 shadow-lg">
            <button
              type="button"
              onClick={handleTestBuzzer}
              className="flex-1 min-h-[44px] py-2.5 px-3 rounded-xl text-sm font-semibold hover:bg-zinc-800 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Volume2 className="w-4 h-4 text-emerald-400" />
              <span>{isAr ? 'تجربة الرنين' : 'Test buzzer'}</span>
            </button>
            <div className="w-px h-6 bg-zinc-700" />
            <button
              type="button"
              onClick={() => setShowLeaveModal(true)}
              data-testid="leave-line-btn"
              className="flex-1 min-h-[44px] py-2.5 px-3 rounded-xl text-sm font-semibold text-rose-300 hover:bg-zinc-800 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>{isAr ? 'مغادرة الدور' : 'Leave line'}</span>
            </button>
          </div>
        </div>

        {showLeaveModal && (
          <LeaveConfirmModal
            isAr={isAr}
            busy={actionBusy}
            onCancel={() => setShowLeaveModal(false)}
            onConfirm={handleLeaveLine}
          />
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // STATE: GUEST JOIN FORM (100% Real, Bilingual AR/EN)
  // ---------------------------------------------------------------------------
  return (
    <div className="min-h-[100dvh] bg-[#F4F1EA] text-zinc-900 py-6 sm:py-8 px-4 sm:px-6 pb-safe">
      <div className="max-w-md mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 mb-5">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="text-sm font-bold tracking-tight text-zinc-800 truncate">
              {restaurantName || slug}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span
              dir="ltr"
              className="font-mono text-xs font-bold bg-zinc-900 text-white px-3 py-1.5 rounded-full"
            >
              #{formatTicketNum(nextTicketNumber)}
            </span>
            <LanguageSwitcher variant="minimal" tone="light" />
          </div>
        </div>

        <div className="bg-[#FFFDF9] border border-zinc-200/90 rounded-[28px] p-5 sm:p-7 shadow-[0_12px_36px_rgba(24,24,27,0.06)]">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-950 mb-4">
            {isAr ? 'احجز دورك لطاولة' : 'Get in line for a table'}
          </h1>

          {/* Real Dynamic Wait Banner */}
          <div
            data-testid="dynamic-wait-banner"
            className="bg-amber-100/90 border border-amber-200 rounded-2xl p-4 mb-6"
          >
            <div className="flex items-center gap-2 text-amber-950 font-bold text-base">
              <Sparkles className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {waitingCount === 0
                  ? isAr
                    ? 'لا يوجد انتظار حالياً'
                    : 'No wait right now'
                  : isAr
                  ? `حوالي ${estimateMinutes} دقيقة لعدد ${partySize === 8 ? '8+' : partySize}`
                  : `About ${estimateMinutes} minutes for ${partySize === 8 ? '8+' : partySize}`}
              </span>
            </div>
            <p className="text-xs text-amber-900/80 mt-1 leading-relaxed">
              {waitingCount === 0
                ? isAr
                  ? 'لا توجد مجموعات قبلك الآن — دورك هو التالي مباشرة.'
                  : "No parties ahead of you right now — you're next!"
                : isAr
                ? `يوجد ${waitingCount} في الانتظار قبلك حالياً.`
                : `${waitingCount} ${waitingCount === 1 ? 'party is' : 'parties are'} ahead of you right now.`}
            </p>
          </div>

          <form onSubmit={handleJoinSubmit} className="space-y-5">
            {/* 0. Guest Name */}
            <div>
              <label htmlFor="guest-name" className="block text-sm font-bold text-zinc-800 mb-1.5">
                {isAr ? 'الاسم' : 'Your name'}{' '}
                <span className="font-normal text-zinc-500">
                  {isAr ? '(اختياري)' : '(optional)'}
                </span>
              </label>
              <input
                id="guest-name"
                type="text"
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isAr ? 'مثال: عمر' : 'e.g. Omar'}
                className="w-full rounded-2xl border border-zinc-300 bg-white px-4 py-3 text-base font-medium text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900"
              />
            </div>

            {/* 1. Party Size 2x4 Grid */}
            <div>
              <span className="block text-sm font-bold text-zinc-800 mb-2">
                {isAr ? 'كم عدد الأشخاص؟' : 'How many of you?'}
              </span>
              <div dir="ltr" className="grid grid-cols-4 gap-2">
                {PARTY_SIZES.map((size) => {
                  const selected = partySize === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setPartySize(size)}
                      data-testid={`party-size-${size}`}
                      className={`min-h-[46px] py-3 rounded-2xl font-mono text-base font-bold transition-all cursor-pointer ${
                        selected
                          ? 'bg-zinc-900 text-white shadow-sm scale-[1.02]'
                          : 'bg-zinc-100 text-zinc-800 hover:bg-zinc-200'
                      }`}
                    >
                      {size === 8 ? '8+' : size}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Seating Preference */}
            <div>
              <span className="block text-sm font-bold text-zinc-800 mb-2">
                {isAr ? 'أين تفضل الجلوس؟' : 'Where do you want to sit?'}
              </span>
              <div className="grid grid-cols-3 gap-2 bg-zinc-100 p-1.5 rounded-2xl">
                {(['inside', 'patio', 'either'] as const).map((opt) => {
                  const selected = seatingPreference === opt;
                  const label =
                    opt === 'inside'
                      ? isAr
                        ? 'داخلي'
                        : 'Inside'
                      : opt === 'patio'
                      ? isAr
                        ? 'خارجي'
                        : 'Patio'
                      : isAr
                      ? 'أي مكان'
                      : 'Either';
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setSeatingPreference(opt)}
                      className={`min-h-[42px] py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer ${
                        selected
                          ? 'bg-white text-zinc-950 shadow-sm'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-zinc-500 mt-1.5">
                {isAr
                  ? 'اختيار "أي مكان" يمنحك أول طاولة تتاح مباشرة.'
                  : 'Either gets you the first open table.'}
              </p>
            </div>

            {/* 3. Optional Phone Number */}
            <div>
              <label htmlFor="guest-phone" className="block text-sm font-bold text-zinc-800 mb-1.5">
                {isAr ? 'رقم الجوال' : 'Phone number'}{' '}
                <span className="font-normal text-zinc-500">
                  {isAr ? '(اختياري)' : '(optional)'}
                </span>
              </label>
              <input
                id="guest-phone"
                type="tel"
                dir="ltr"
                maxLength={30}
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder={isAr ? '05XXXXXXXX' : '+1 555 012 3456'}
                className="w-full rounded-2xl border border-zinc-300 bg-white px-4 py-3 text-base font-medium text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <p className="text-xs text-zinc-500 mt-1.5">
                {isAr
                  ? 'يظهر فقط لموظف الاستقبال للاتصال بك عند الحاجة.'
                  : 'Only visible to the host stand in case they need to call you.'}
              </p>
            </div>

            {formError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm font-medium px-4 py-3 rounded-2xl">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              data-testid="join-line-submit"
              className="w-full min-h-[54px] bg-zinc-950 hover:bg-zinc-800 active:scale-[0.99] text-white font-bold text-base py-4 rounded-2xl shadow-md transition-all disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? isAr
                  ? 'جارِ إضافتك للقائمة...'
                  : 'Adding you to the line...'
                : isAr
                ? 'انضم إلى قائمة الانتظار'
                : 'Join the line'}
            </button>
          </form>

          <p className="text-center text-xs text-zinc-500 mt-4">
            {isAr
              ? 'أبقِ الصفحة مفتوحة بعد الانضمام — سيعمل هاتفك كجرس فوري للطاولة.'
              : 'Keep this page open after joining. Your phone acts as your table buzzer.'}
          </p>
        </div>
      </div>
    </div>
  );
}

function LeaveConfirmModal({
  isAr,
  busy,
  onCancel,
  onConfirm,
}: {
  isAr: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#FFFDF9] text-zinc-900 rounded-3xl max-w-sm w-full p-6 shadow-2xl">
        <h2 className="text-xl font-bold mb-2">
          {isAr ? 'مغادرة قائمة الانتظار؟' : 'Leave the line?'}
        </h2>
        <p className="text-sm text-zinc-600 mb-6">
          {isAr
            ? 'سيتم منح دورك للضيف التالي مباشرة.'
            : 'Your spot will be given to the next party waiting.'}
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 min-h-[44px] py-3 rounded-2xl bg-zinc-100 hover:bg-zinc-200 font-semibold text-sm cursor-pointer"
          >
            {isAr ? 'البقاء في الدور' : 'Stay in line'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            data-testid="confirm-leave-btn"
            className="flex-1 min-h-[44px] py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm disabled:opacity-60 cursor-pointer"
          >
            {busy ? (isAr ? 'جارِ الإلغاء...' : 'Leaving...') : isAr ? 'مغادرة' : 'Leave line'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function JoinPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[100dvh] bg-[#F4F1EA] flex items-center justify-center">
          <div className="w-8 h-8 rounded-full border-2 border-zinc-900 border-t-transparent animate-spin" />
        </div>
      }
    >
      <JoinWaitlistContent />
    </Suspense>
  );
}
