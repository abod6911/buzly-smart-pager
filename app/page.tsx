'use client';

import React from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { BrandLogo } from '@/components/BrandLogo';
import { useLanguage, LanguageSwitcher } from '@/context/LanguageContext';
import {
  Smartphone,
  Store,
  Layers,
  Sparkles,
  ArrowLeft,
  ExternalLink,
  Shield,
  Users,
} from 'lucide-react';
import { MuhabBrandBadge } from '@/components/MuhabBrandBadge';

export default function LandingRoleSwitcherPage() {
  const { language, isRTL, t } = useLanguage();
  const isAr = language === 'ar';

  return (
    <div className="min-h-[100dvh] bg-[#09090B] text-white flex flex-col font-sans selection:bg-emerald-500 selection:text-black relative pb-safe">
      {/* Subtle Luxury Radial Spotlight */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-[480px] bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-emerald-950/20 via-zinc-950/0 to-transparent pointer-events-none z-0" />

      {/* Main Navbar */}
      <header className="border-b border-white/[0.07] px-3 sm:px-6 py-3 bg-[#09090B]/80 backdrop-blur-md sticky top-0 z-30 pt-safe">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
          <Link href="/" className="flex items-center gap-2 group shrink-0">
            <BrandLogo size="md" />
            <span className="font-extrabold text-lg sm:text-xl tracking-tight text-white font-mono">
              CHIMER
            </span>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <LanguageSwitcher variant="minimal" />

            <Link
              href="/demo-cafe/staff"
              className="hidden sm:inline-flex text-xs text-zinc-300 hover:text-white px-3 py-1.5 font-medium transition-colors whitespace-nowrap"
            >
              {t('cashierLogin')}
            </Link>

            <Link
              href="/admin"
              className="min-h-[36px] px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 hover:text-white font-medium text-xs flex items-center gap-1.5 transition-colors border border-white/[0.08] whitespace-nowrap"
            >
              <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="hidden xs:inline sm:inline">
                {isAr ? 'الإدارة' : 'Admin'}
              </span>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex flex-col justify-center relative z-10">
        <div className="text-center max-w-3xl mx-auto pt-6 sm:pt-8 pb-8 sm:pb-10">
          <div className="inline-flex items-center px-3 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-emerald-400 text-xs font-medium mb-5">
            <span>{t('cloudPagingSystem')}</span>
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight leading-tight sm:leading-tight">
            {t('smartRestaurantPager')}
            <br />
            <span className="text-zinc-400">{t('inCustomerBrowserDirectly')}</span>
          </h1>

          <p className="text-sm sm:text-base text-zinc-400 mt-4 leading-relaxed max-w-xl mx-auto">
            {t('heroDescription')}
          </p>

          <div className="mt-7 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-center gap-3">
            <Link
              href="/admin"
              className="min-h-[48px] px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm transition-all shadow-sm flex items-center justify-center gap-2"
            >
              <Shield className="w-4 h-4 shrink-0" />
              <span>{isAr ? 'لوحة المالك والعمليات' : 'Owner Control Panel'}</span>
            </Link>

            <Link
              href="/demo-cafe/staff"
              className="min-h-[48px] px-5 py-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-200 font-medium text-sm transition-all flex items-center justify-center"
            >
              {t('liveDemo')}
            </Link>

            <Link
              href="/join"
              className="min-h-[48px] px-5 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-sm transition-all flex items-center justify-center"
            >
              {isAr ? 'تذكرة انتظار طاولة' : 'Join Table Waitlist'}
            </Link>

            <Link
              href="/host"
              className="min-h-[48px] px-5 py-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-200 font-medium text-sm transition-all flex items-center justify-center gap-2"
            >
              <Users className="w-4 h-4 text-amber-300 shrink-0" />
              <span>{isAr ? 'شاشة الاستقبال' : 'Host Stand'}</span>
            </Link>
          </div>
        </div>

        {/* 4 Feature Cards (Bento Grid) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 max-w-6xl mx-auto w-full my-6">
          {/* Card 1: Staff Cashier Pad */}
          <motion.div whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 350, damping: 25 }}>
            <Link
              href="/demo-cafe/staff"
              className="h-full bg-[#111114] hover:bg-[#151519] border border-white/[0.07] hover:border-emerald-500/30 rounded-2xl p-5 transition-all flex flex-col justify-between group"
            >
              <div>
                <div className="w-11 h-11 rounded-xl bg-white/[0.04] border border-white/[0.08] text-emerald-400 flex items-center justify-center mb-4 group-hover:scale-105 transition-transform">
                  <Store className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-white mb-6">
                  {isAr ? 'شاشة الكاشير POS' : 'Cashier POS Terminal'}
                </h2>
              </div>
              <div className="w-full py-2.5 px-3 rounded-xl bg-white/[0.04] group-hover:bg-emerald-500 group-hover:text-black border border-white/[0.06] text-zinc-300 font-semibold text-xs flex items-center justify-center gap-1.5 transition-all">
                <span>{isAr ? 'فتح الكاشير' : 'Open Cashier'}</span>
                <ArrowLeft className={`w-3.5 h-3.5 ${isRTL ? '' : 'rotate-180'}`} />
              </div>
            </Link>
          </motion.div>

          {/* Card 2: Kitchen TV Screen */}
          <motion.div whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 350, damping: 25 }}>
            <Link
              href="/demo-cafe/tv"
              target="_blank"
              className="h-full bg-[#111114] hover:bg-[#151519] border border-white/[0.07] hover:border-amber-500/30 rounded-2xl p-5 transition-all flex flex-col justify-between group"
            >
              <div>
                <div className="w-11 h-11 rounded-xl bg-white/[0.04] border border-white/[0.08] text-amber-300 flex items-center justify-center mb-4 group-hover:scale-105 transition-transform">
                  <Layers className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-white mb-6">
                  {isAr ? 'شاشة التلفاز التفاعلية' : 'Interactive TV Board'}
                </h2>
              </div>
              <div className="w-full py-2.5 px-3 rounded-xl bg-white/[0.04] group-hover:bg-amber-400 group-hover:text-black border border-white/[0.06] text-zinc-300 font-semibold text-xs flex items-center justify-center gap-1.5 transition-all">
                <span>{isAr ? 'عرض شاشة التلفاز' : 'Launch TV Display'}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </div>
            </Link>
          </motion.div>

          {/* Card 3: Customer Tracker */}
          <motion.div whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 350, damping: 25 }}>
            <Link
              href="/demo-cafe/track"
              target="_blank"
              className="h-full bg-[#111114] hover:bg-[#151519] border border-white/[0.07] hover:border-emerald-500/30 rounded-2xl p-5 transition-all flex flex-col justify-between group"
            >
              <div>
                <div className="w-11 h-11 rounded-xl bg-white/[0.04] border border-white/[0.08] text-teal-400 flex items-center justify-center mb-4 group-hover:scale-105 transition-transform">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-white mb-6">
                  {isAr ? 'شاشة بيجر العميل' : 'Guest Pager Screen'}
                </h2>
              </div>
              <div className="w-full py-2.5 px-3 rounded-xl bg-white/[0.04] group-hover:bg-emerald-500 group-hover:text-black border border-white/[0.06] text-zinc-300 font-semibold text-xs flex items-center justify-center gap-1.5 transition-all">
                <span>{isAr ? 'تجربة شاشة العميل' : 'Preview Guest Pager'}</span>
                <ArrowLeft className={`w-3.5 h-3.5 ${isRTL ? '' : 'rotate-180'}`} />
              </div>
            </Link>
          </motion.div>

          {/* Card 4: Settings & Foodus POS */}
          <motion.div whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 350, damping: 25 }}>
            <Link
              href="/demo-cafe/admin"
              className="h-full bg-[#111114] hover:bg-[#151519] border border-white/[0.07] hover:border-purple-500/30 rounded-2xl p-5 transition-all flex flex-col justify-between group"
            >
              <div>
                <div className="w-11 h-11 rounded-xl bg-white/[0.04] border border-white/[0.08] text-purple-400 flex items-center justify-center mb-4 group-hover:scale-105 transition-transform">
                  <Sparkles className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-white mb-6">
                  {isAr ? 'الإدارة وربط Foodus' : 'Settings & Foodus POS'}
                </h2>
              </div>
              <div className="w-full py-2.5 px-3 rounded-xl bg-white/[0.04] group-hover:bg-purple-500 group-hover:text-black border border-white/[0.06] text-zinc-300 font-semibold text-xs flex items-center justify-center gap-1.5 transition-all">
                <span>{isAr ? 'إعدادات المتجر والطباعة' : 'Store Management'}</span>
                <ArrowLeft className={`w-3.5 h-3.5 ${isRTL ? '' : 'rotate-180'}`} />
              </div>
            </Link>
          </motion.div>
        </div>
      </main>

      {/* Minimal Luxury Footer */}
      <footer className="border-t border-white/[0.07] px-4 py-6 text-center text-xs text-zinc-500 mt-auto flex flex-col sm:flex-row items-center justify-between max-w-6xl w-full mx-auto gap-3">
        <div className="flex flex-col sm:flex-row items-center gap-2">
          <p>Chimer Smart Restaurant Pager © 2026</p>
          <span className="hidden sm:inline text-zinc-700">•</span>
          <MuhabBrandBadge />
        </div>
        <Link
          href="/admin"
          className="text-zinc-500 hover:text-zinc-300 transition-colors flex items-center gap-1.5"
        >
          <Shield className="w-3.5 h-3.5" />
          <span>{isAr ? 'بوابة الإدارة المركزية' : 'Central Admin Portal'}</span>
        </Link>
      </footer>
    </div>
  );
}
