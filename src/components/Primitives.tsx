import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { GatewayStatus } from '../lib/types';

export function BrandMark({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M3 16h5.5c2.2 0 3.2-1.2 4.5-3.8C14.3 9.6 15.3 8.5 17.5 8.5H21"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M3 16h18"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M18.5 5.5L21.5 8.5L18.5 11.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="16" r="2" fill="currentColor" />
    </svg>
  );
}

interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export function SpotlightCard({ children, className = '', onMouseMove, ...rest }: SpotlightCardProps) {
  const ref = useRef<HTMLDivElement>(null);

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--spot-x', `${e.clientX - rect.left}px`);
      el.style.setProperty('--spot-y', `${e.clientY - rect.top}px`);
    }
    onMouseMove?.(e);
  };

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      className={`spotlight-surface rounded-lg border border-neutral-200 bg-white dark:border-neutral-800/90 dark:bg-obsidian-900 ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

interface AnimatedNumberProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}

export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  className = '',
}: AnimatedNumberProps) {
  const shouldReduce = useReducedMotion();
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    if (shouldReduce) {
      setDisplay(value);
      prevRef.current = value;
      return;
    }

    const from = prevRef.current;
    const to = value;
    if (from === to) return;
    prevRef.current = value;

    const duration = 420;
    const start = performance.now();
    let frame = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from + (to - from) * eased);
      if (t < 1) {
        frame = requestAnimationFrame(step);
      } else {
        setDisplay(to);
      }
    };

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, shouldReduce]);

  const formatted = decimals > 0 ? display.toFixed(decimals) : Math.round(display).toLocaleString();

  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

const STATUS_STYLE: Record<GatewayStatus, string> = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  cache_hit: 'text-sky-700 dark:text-sky-400',
  fallback: 'text-copper-700 dark:text-copper-400',
  error: 'text-rose-700 dark:text-rose-400',
};

const STATUS_GLYPH: Record<GatewayStatus, string> = {
  ok: '■',
  cache_hit: '◆',
  fallback: '▲',
  error: '×',
};

export function StatusLabel({
  status,
  label,
}: {
  status: GatewayStatus;
  label: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium whitespace-nowrap ${STATUS_STYLE[status]}`}>
      <span aria-hidden="true" className="text-[10px] leading-none">{STATUS_GLYPH[status]}</span>
      {label}
    </span>
  );
}

interface SwitchToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}

export function SwitchToggle({
  checked,
  onChange,
  label,
  description,
  tone = 'default',
  disabled = false,
}: SwitchToggleProps) {
  const activeBg = tone === 'danger'
    ? 'bg-copper-600 dark:bg-copper-500'
    : 'bg-neutral-900 dark:bg-copper-500';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      title={description}
      className="group flex items-center gap-2.5 text-left disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 rounded-md"
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 ${
          checked
            ? `${activeBg} border-transparent`
            : 'bg-neutral-200 border-neutral-300 dark:bg-obsidian-800 dark:border-neutral-700'
        }`}
      >
        <motion.span
          layout
          transition={{ type: 'spring', stiffness: 520, damping: 32 }}
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs ${
            checked ? 'ml-[18px]' : 'ml-[2px]'
          }`}
        />
      </span>
      <span className="text-xs font-medium text-neutral-700 dark:text-neutral-200 whitespace-nowrap">
        {label}
      </span>
    </button>
  );
}

export function ShimmerBlock({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-2.5" aria-busy="true">
      {Array.from({ length: lines }).map((_, idx) => (
        <div
          key={idx}
          className="shimmer-line h-3.5 rounded"
          style={{ width: idx === lines - 1 ? '68%' : '100%' }}
        />
      ))}
    </div>
  );
}
