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
        strokeLinecap="square"
      />
      <path
        d="M3 16h18"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.75"
        strokeLinecap="square"
      />
      <path
        d="M18 5.5L21 8.5L18 11.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <rect x="6.5" y="14.5" width="3" height="3" fill="currentColor" />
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
      className={`spotlight-surface border border-paper-300 bg-paper-50 dark:border-obsidian-700/80 dark:bg-obsidian-900 ${className}`}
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

    const duration = 360;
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
    <span className={`inline-flex items-center gap-1.5 font-mono text-[13px] font-medium whitespace-nowrap ${STATUS_STYLE[status]}`}>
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
      className="group flex min-h-9 w-full items-center justify-between gap-4 text-left disabled:opacity-50 disabled:cursor-not-allowed rounded-[2px] py-1"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-neutral-900 dark:text-neutral-100 group-hover:text-neutral-950 dark:group-hover:text-white transition-colors leading-snug">
          {label}
        </div>
        {description && (
          <div className="mt-0.5 text-xs leading-snug text-neutral-600 dark:text-neutral-400">
            {description}
          </div>
        )}
      </div>
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-[2px] transition-colors duration-150 ${
          checked
            ? activeBg
            : 'bg-paper-300 dark:bg-obsidian-700'
        }`}
      >
        <motion.span
          layout
          transition={{ type: 'spring', stiffness: 540, damping: 34 }}
          className={`inline-block h-3.5 w-3.5 rounded-[1px] bg-white ${
            checked ? 'ml-[19px]' : 'ml-[3px]'
          }`}
        />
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
          className="shimmer-line h-3.5 rounded-[2px]"
          style={{ width: idx === lines - 1 ? '64%' : '100%' }}
        />
      ))}
    </div>
  );
}
