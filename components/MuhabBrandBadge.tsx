'use client';

import React from 'react';
import { useLanguage } from '@/context/LanguageContext';

interface MuhabBrandBadgeProps {
  className?: string;
  variant?: 'minimal' | 'badge';
  tone?: 'dark' | 'light';
}

export const MuhabBrandBadge: React.FC<MuhabBrandBadgeProps> = ({
  className = '',
  variant = 'minimal',
  tone = 'dark',
}) => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  if (variant === 'badge') {
    return (
      <div
        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] select-none tracking-wide font-sans ${
          tone === 'light'
            ? 'bg-zinc-900/[0.04] border border-zinc-900/10 text-zinc-600'
            : 'bg-white/[0.03] border border-white/[0.06] text-zinc-400'
        } ${className}`}
      >
        <span>{isAr ? 'تم تطوير وبناء هذا الموقع بواسطة' : 'Designed & Built by'}</span>
        <span className={`font-bold tracking-wider ${tone === 'light' ? 'text-zinc-900' : 'text-white'}`}>
          MUHAB
        </span>
      </div>
    );
  }

  return (
    <div
      className={`flex items-center justify-center gap-1.5 text-[11px] font-sans tracking-wide select-none ${
        tone === 'light' ? 'text-zinc-500' : 'text-zinc-500'
      } ${className}`}
    >
      <span>{isAr ? 'تم تطوير وبناء هذا الموقع بواسطة' : 'Designed & Built by'}</span>
      <span
        className={`font-semibold tracking-wider transition-colors ${
          tone === 'light' ? 'text-zinc-800 hover:text-zinc-950' : 'text-zinc-300 hover:text-white'
        }`}
      >
        MUHAB
      </span>
    </div>
  );
};
