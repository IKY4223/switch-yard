import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Play, RotateCcw, Search } from 'lucide-react';
import type {
  GatewayConfig,
  GatewayLog,
  GatewayStats,
  GatewayStatus,
  GatewayTelemetryPoint,
  Language,
  Theme,
  UserRole,
} from '../../lib/types';
import type { Translations } from '../../lib/i18n';
import { streamGateway } from '../../lib/stream';
import {
  AnimatedNumber,
  StatusLabel,
  SwitchToggle,
} from '../Primitives';
import { SignalSchematic } from '../SignalSchematic';

interface GatewayViewProps {
  t: Translations;
  tenantId: string;
  language: Language;
  role: UserRole;
  theme: Theme;
  logs: GatewayLog[];
  stats: GatewayStats;
  telemetry: GatewayTelemetryPoint[];
  config: GatewayConfig;
  onUpdateConfig: (patch: Partial<GatewayConfig>) => Promise<void>;
  onResetBreaker: () => Promise<void>;
  onSelectLog: (log: GatewayLog) => void;
  onStreamComplete: (trace: GatewayLog, nextStats?: GatewayStats, nextTelemetry?: GatewayTelemetryPoint[]) => void;
}

const DEFAULT_PROMPTS: Record<Language, string> = {
  ru: 'Уточните компенсацию за задержку доставки. Контакт: ivan@acme.uz, тел +998 90 123 45 67.',
  en: 'Clarify refund rules for delayed settlements. Contact: billing@nordic.se, +46 70 123 45 67.',
};

function formatTimeAgo(iso: string, language: Language): string {
  const diffSec = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return language === 'ru' ? `${diffSec}с назад` : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return language === 'ru' ? `${diffMin}м назад` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return language === 'ru' ? `${diffHr}ч назад` : `${diffHr}h ago`;
}

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
}

function ChartTooltip({
  active,
  payload,
  label,
  unit = '',
}: {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
  unit?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-[2px] border border-paper-300 bg-white px-3 py-2 text-xs font-mono shadow-sm dark:border-obsidian-700 dark:bg-obsidian-950">
      <div className="mb-1.5 font-medium text-neutral-900 dark:text-neutral-100">{label}</div>
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={entry.dataKey ?? idx} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-400">
              <span
                className="h-2 w-2 rounded-[1px] shrink-0"
                style={{ backgroundColor: entry.color }}
                aria-hidden="true"
              />
              {entry.name}
            </span>
            <span className="tabular-nums font-semibold text-neutral-950 dark:text-neutral-50">
              {entry.value}{unit}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GatewayView({
  t,
  tenantId,
  language,
  role,
  theme,
  logs,
  stats,
  telemetry,
  config,
  onUpdateConfig,
  onResetBreaker,
  onSelectLog,
  onStreamComplete,
}: GatewayViewProps) {
  const readOnly = role === 'viewer';
  const [statusFilter, setStatusFilter] = useState<'all' | GatewayStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [probePrompt, setProbePrompt] = useState(DEFAULT_PROMPTS[language]);
  const [promptDirty, setPromptDirty] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamMeta, setStreamMeta] = useState<{ traceId: string; piiMasked: number; fallback?: string } | null>(null);
  const [freshFallbackId, setFreshFallbackId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!promptDirty) {
      setProbePrompt(DEFAULT_PROMPTS[language]);
    }
  }, [language, promptDirty]);

  const trafficSeries = useMemo(
    () =>
      telemetry.map((pt) => {
        const direct = Math.max(0, pt.requests - pt.cacheHits - pt.fallbacks);
        return {
          ...pt,
          direct,
        };
      }),
    [telemetry],
  );

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (statusFilter !== 'all' && log.status !== statusFilter) return false;
      if (!q) return true;
      return (
        log.traceId.toLowerCase().includes(q) ||
        log.route.toLowerCase().includes(q) ||
        log.provider.toLowerCase().includes(q) ||
        log.promptMaskedPreview.toLowerCase().includes(q)
      );
    });
  }, [logs, statusFilter, searchQuery]);

  const hasActiveFilters = statusFilter !== 'all' || searchQuery.trim().length > 0;

  const handleRunProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!probePrompt.trim() || streaming) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setStreamText('');
    setStreamMeta(null);

    try {
      await streamGateway(
        {
          tenantId,
          prompt: probePrompt,
          route: '/v1/chat/completions',
          role,
          language,
          simulateFailure: config.simulateFailure,
        },
        {
          onMeta: (meta) => setStreamMeta({ traceId: meta.traceId, piiMasked: meta.piiMasked }),
          onFallback: (fb) =>
            setStreamMeta((prev) => ({
              traceId: prev?.traceId ?? '',
              piiMasked: prev?.piiMasked ?? 0,
              fallback: `${fb.from} → ${fb.to}`,
            })),
          onDelta: (chunk) => setStreamText((prev) => prev + chunk),
          onDone: ({ trace, stats: nextStats, telemetry: nextTelemetry }) => {
            if (trace.status === 'fallback') {
              setFreshFallbackId(trace.id);
              setTimeout(() => setFreshFallbackId(null), 2600);
            }
            onStreamComplete(trace, nextStats, nextTelemetry);
          },
          onError: (msg, trace) => {
            setStreamText(msg);
            if (trace) onStreamComplete(trace);
          },
        },
        controller.signal,
      );
    } finally {
      setStreaming(false);
    }
  };

  const chartGridColor = theme === 'dark' ? '#23262e' : '#e4e4de';
  const chartTickColor = theme === 'dark' ? '#9ba1ac' : '#52545b';
  const isRu = language === 'ru';

  const circuitColor =
    stats.circuitState === 'open'
      ? 'text-copper-700 dark:text-copper-400'
      : stats.circuitState === 'half_open'
      ? 'text-sky-700 dark:text-sky-400'
      : 'text-emerald-700 dark:text-emerald-400';

  return (
    <div className="space-y-0">
      {/* BAND 1: Asymmetric 5 / 7 Dispatch Sheet (Hero Readout + Interactive Signal Schematic) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 border-b border-paper-300 dark:border-obsidian-700/90 lg:divide-x lg:divide-paper-300 dark:lg:divide-obsidian-700/90">
        {/* Left 5 cols: Editorial title, dominant numeric readout, and hardware switches */}
        <div className="lg:col-span-5 pb-7 lg:pr-8 flex flex-col justify-between gap-6">
          <div className="space-y-2.5">
            <h1 className="font-display text-[32px] sm:text-[36px] font-bold tracking-[-0.035em] leading-[1.08] text-neutral-950 dark:text-neutral-50">
              {t.gateway.title}
            </h1>
            <p className="text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400 text-pretty max-w-[46ch]">
              {t.gateway.subtitle}
            </p>
          </div>

          {/* Dominant hero telemetry anchor + secondary hairline matrix */}
          <div className="border-t border-paper-300 pt-5 dark:border-obsidian-700/80 space-y-5">
            <div className="flex items-end justify-between gap-6">
              <div>
                <div className="text-[13px] font-medium text-neutral-600 dark:text-neutral-400">
                  {t.gateway.kpi.p95}
                </div>
                <div className="mt-1 font-display text-[44px] sm:text-[50px] font-bold leading-none tracking-[-0.04em] text-neutral-950 dark:text-neutral-50">
                  <AnimatedNumber value={stats.p95LatencyMs} suffix=" ms" />
                </div>
              </div>

              <div className="flex gap-6 text-right">
                <div>
                  <div className="text-[13px] text-neutral-600 dark:text-neutral-400">
                    {t.gateway.kpi.cacheHit}
                  </div>
                  <div className="mt-1 text-xl font-semibold leading-none text-sky-700 dark:text-sky-400">
                    <AnimatedNumber value={stats.cacheHitRate * 100} decimals={1} suffix="%" />
                  </div>
                </div>
                <div>
                  <div className="text-[13px] text-neutral-600 dark:text-neutral-400">
                    {t.gateway.kpi.fallbacks}
                  </div>
                  <div className="mt-1 text-xl font-semibold leading-none text-copper-700 dark:text-copper-400">
                    <AnimatedNumber value={stats.fallbackRate * 100} decimals={1} suffix="%" />
                  </div>
                </div>
              </div>
            </div>

            {/* Secondary hairline ledger */}
            <div className="grid grid-cols-3 border-t border-paper-300 pt-3.5 dark:border-obsidian-700/80 gap-4">
              <div>
                <div className="text-xs text-neutral-600 dark:text-neutral-400">
                  {t.gateway.kpi.requests}
                </div>
                <div className="mt-1 text-base font-semibold text-neutral-950 dark:text-neutral-50">
                  <AnimatedNumber value={stats.totalRequests} />
                </div>
              </div>
              <div>
                <div className="text-xs text-neutral-600 dark:text-neutral-400">
                  {t.gateway.kpi.piiMasked}
                </div>
                <div className="mt-1 text-base font-semibold text-neutral-950 dark:text-neutral-50">
                  <AnimatedNumber value={stats.piiEvents} />
                </div>
              </div>
              <div>
                <div className="text-xs text-neutral-600 dark:text-neutral-400">
                  {t.gateway.kpi.circuit}
                </div>
                <div className={`mt-1 font-mono text-[13px] font-semibold truncate ${circuitColor}`}>
                  {t.gateway.circuitStates[stats.circuitState]}
                </div>
              </div>
            </div>
          </div>

          {/* Tactile gateway switches */}
          <div className="border-t border-paper-300 pt-3 dark:border-obsidian-700/80 divide-y divide-paper-200 dark:divide-obsidian-800/80">
            <div className="py-1.5">
              <SwitchToggle
                checked={config.simulateFailure}
                disabled={readOnly}
                tone="danger"
                label={t.gateway.simulateFailure}
                description={t.gateway.simulateFailureHint}
                onChange={(next) => onUpdateConfig({ simulateFailure: next })}
              />
            </div>
            <div className="py-1.5">
              <SwitchToggle
                checked={config.piiMaskingEnabled}
                disabled={readOnly}
                label={t.gateway.piiMasking}
                onChange={(next) => onUpdateConfig({ piiMaskingEnabled: next })}
              />
            </div>
            <div className="py-1.5">
              <SwitchToggle
                checked={config.cacheEnabled}
                disabled={readOnly}
                label={t.gateway.cache}
                onChange={(next) => onUpdateConfig({ cacheEnabled: next })}
              />
            </div>
            {stats.circuitState !== 'closed' && !readOnly && (
              <div className="pt-3">
                <button
                  type="button"
                  onClick={onResetBreaker}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[2px] border border-copper-600/40 bg-copper-50 px-3.5 text-[13px] font-medium text-copper-700 hover:bg-copper-100 dark:border-copper-500/40 dark:bg-copper-500/12 dark:text-copper-300"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {t.gateway.resetBreaker}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right 7 cols: Switchyard Track Schematic + Live SSE Console */}
        <div className="lg:col-span-7 pt-6 lg:pt-0 lg:pl-8 pb-7 flex flex-col justify-between gap-5">
          <SignalSchematic
            config={config}
            circuitState={stats.circuitState}
            streaming={streaming}
            activeFallback={Boolean(streamMeta?.fallback)}
            language={language}
          />

          <form onSubmit={handleRunProbe} className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label htmlFor="gateway-probe-input" className="text-sm font-semibold text-neutral-950 dark:text-neutral-100">
                {t.gateway.runTest}
              </label>
              <span className="font-mono text-xs tabular-nums text-neutral-600 dark:text-neutral-400">
                POST /v1/chat/completions · {stats.rateLimitRemaining} {isRu ? 'RPM ост.' : 'RPM left'}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="gateway-probe-input"
                type="text"
                value={probePrompt}
                onChange={(e) => {
                  setProbePrompt(e.target.value);
                  setPromptDirty(true);
                }}
                placeholder={t.gateway.testPlaceholder}
                className="w-full sm:flex-1 h-11 shrink-0 rounded-[2px] border border-paper-300 bg-white px-3.5 text-[15px] text-neutral-950 placeholder:text-neutral-500 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
              />
              <button
                type="submit"
                disabled={streaming || !probePrompt.trim()}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-[2px] bg-copper-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-copper-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                {streaming ? t.helpdesk.generating : t.gateway.testSend}
              </button>
            </div>

            {(streaming || streamText) ? (
              <div
                aria-live="polite"
                className="bg-paper-200/65 dark:bg-obsidian-900 p-4 space-y-2 border-l-0"
              >
                <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono text-neutral-600 dark:text-neutral-400">
                  <span>{t.gateway.streamingLabel}</span>
                  {streamMeta?.traceId && <span>· {streamMeta.traceId}</span>}
                  {streamMeta && streamMeta.piiMasked > 0 && (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      · {streamMeta.piiMasked} {isRu ? 'PII скрыто' : 'PII redacted'}
                    </span>
                  )}
                  {streamMeta?.fallback && (
                    <span className="inline-flex items-center gap-1 text-copper-700 dark:text-copper-400 font-medium">
                      · Fallback {streamMeta.fallback}
                      <ArrowRight className="w-3 h-3" />
                    </span>
                  )}
                </div>
                <p className="text-[15px] leading-relaxed text-neutral-900 dark:text-neutral-200 whitespace-pre-wrap max-w-[75ch]">
                  {streamText}
                  {streaming && <span className="stream-cursor" aria-hidden="true" />}
                </p>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 font-mono text-xs text-neutral-600 dark:text-neutral-400">
                <span>
                  {isRu
                    ? 'Введите запрос с email или телефоном — шлюз замаскирует PII до отправки в провайдера.'
                    : 'Submit a prompt with email or phone to verify pre-dispatch PII redaction and SSE streaming.'}
                </span>
              </div>
            )}
          </form>
        </div>
      </section>

      {/* BAND 2: Asymmetric 7 / 5 Telemetry Canvas (Zero card boxes) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 border-b border-paper-300 dark:border-obsidian-700/90 lg:divide-x lg:divide-paper-300 dark:lg:divide-obsidian-700/90">
        {/* Left 7 cols: Latency curves */}
        <div className="lg:col-span-7 py-6 lg:pr-8">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
                {t.gateway.charts.latencyTitle}
              </h2>
              <p className="mt-0.5 text-[13px] text-neutral-600 dark:text-neutral-400">
                {t.gateway.charts.latencySub}
              </p>
            </div>
            <div className="flex items-center gap-4 font-mono text-xs text-neutral-600 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[1px] bg-copper-500" aria-hidden="true" />
                P95 · {stats.p95LatencyMs} ms
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[1px] bg-sky-600" aria-hidden="true" />
                P50
              </span>
            </div>
          </div>
          <div className="h-[224px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={telemetry} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="syP95Grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#e54e16" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#e54e16" stopOpacity={0.01} />
                  </linearGradient>
                  <linearGradient id="syP50Grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.16} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="2 4" stroke={chartGridColor} vertical={false} />
                <XAxis
                  dataKey="bucket"
                  tick={{ fontSize: 12, fill: chartTickColor, fontFamily: 'IBM Plex Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  dy={6}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: chartTickColor, fontFamily: 'IBM Plex Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<ChartTooltip unit=" ms" />} />
                <Area
                  type="monotone"
                  dataKey="p95Ms"
                  name="P95"
                  stroke="#e54e16"
                  strokeWidth={2}
                  activeDot={{ r: 4, strokeWidth: 0, fill: '#e54e16' }}
                  fill="url(#syP95Grad)"
                />
                <Area
                  type="monotone"
                  dataKey="p50Ms"
                  name="P50"
                  stroke="#0284c7"
                  strokeWidth={1.75}
                  activeDot={{ r: 3.5, strokeWidth: 0, fill: '#0284c7' }}
                  fill="url(#syP50Grad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Right 5 cols: Traffic & Cost */}
        <div className="lg:col-span-5 py-6 lg:pl-8 border-t lg:border-t-0 border-paper-300 dark:border-obsidian-700/90">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
                {t.gateway.charts.costTitle}
              </h2>
              <p className="mt-0.5 text-[13px] text-neutral-600 dark:text-neutral-400">
                {t.gateway.charts.costSub}
              </p>
            </div>
            <span className="font-mono text-lg font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
              ${stats.totalCostUsd.toFixed(4)}
            </span>
          </div>

          <div className="mb-2 flex items-center gap-3.5 font-mono text-xs text-neutral-600 dark:text-neutral-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[1px]" style={{ backgroundColor: theme === 'dark' ? '#3a414e' : '#c5c5be' }} aria-hidden="true" />
              {isRu ? 'Прямые' : 'Direct'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[1px] bg-sky-600" aria-hidden="true" />
              {isRu ? 'Кэш' : 'Cache'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[1px] bg-copper-500" aria-hidden="true" />
              Fallback
            </span>
          </div>

          <div className="h-[196px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trafficSeries} margin={{ top: 6, right: 8, left: -18, bottom: 0 }} maxBarSize={32}>
                <CartesianGrid strokeDasharray="2 4" stroke={chartGridColor} vertical={false} />
                <XAxis
                  dataKey="bucket"
                  tick={{ fontSize: 12, fill: chartTickColor, fontFamily: 'IBM Plex Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  dy={6}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: chartTickColor, fontFamily: 'IBM Plex Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: theme === 'dark' ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)' }} />
                <Bar dataKey="direct" stackId="traffic" name={isRu ? 'Прямые' : 'Direct'} fill={theme === 'dark' ? '#3a414e' : '#c5c5be'} />
                <Bar dataKey="cacheHits" stackId="traffic" name={isRu ? 'Кэш' : 'Cache'} fill="#0284c7" />
                <Bar dataKey="fallbacks" stackId="traffic" name="Fallback" fill="#e54e16" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* BAND 3: Full-Bleed Request Dispatch Ledger */}
      <section className="pt-6">
        <div className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
              {t.gateway.table.title}
            </h2>
            <p className="mt-0.5 text-[13px] text-neutral-600 dark:text-neutral-400">
              {t.gateway.table.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {/* Typographic underline filters (zero pill bar) */}
            <div className="flex items-center gap-4 border-b border-paper-300 dark:border-obsidian-700/80 overflow-x-auto max-w-full">
              {(['all', 'ok', 'cache_hit', 'fallback', 'error'] as const).map((status) => {
                const active = statusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(status)}
                    aria-pressed={active}
                    className={`relative pb-2 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'text-neutral-950 dark:text-white'
                        : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100'
                    }`}
                  >
                    {status === 'all' ? t.common.all : t.common.status[status]}
                    {active && (
                      <motion.span
                        layoutId="log-status-underline"
                        transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                        className="absolute inset-x-0 bottom-[-1px] h-[2px] bg-copper-600 dark:bg-copper-400"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.common.search}
                aria-label={t.common.search}
                className="h-9 w-52 rounded-[2px] border border-paper-300 bg-white pl-8.5 pr-3 text-[13px] text-neutral-900 placeholder:text-neutral-500 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto border-y border-paper-300 dark:border-obsidian-700/90">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-paper-300 bg-paper-200/50 text-xs font-medium text-neutral-600 dark:border-obsidian-700/90 dark:bg-obsidian-900 dark:text-neutral-400">
                <th className="py-3 pl-3 pr-3">{t.gateway.table.trace}</th>
                <th className="py-3 px-3">{t.gateway.table.route}</th>
                <th className="py-3 px-3">{t.gateway.table.provider}</th>
                <th className="py-3 px-3">{t.gateway.table.status}</th>
                <th className="py-3 px-3 text-right">{t.gateway.table.latency}</th>
                <th className="py-3 px-3 text-right">{t.gateway.table.tokens}</th>
                <th className="py-3 px-3 text-right">{t.gateway.table.cost}</th>
                <th className="py-3 px-3 text-right">{t.gateway.table.pii}</th>
                <th className="py-3 pl-3 pr-3 text-right">{t.gateway.table.time}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-paper-300/70 dark:divide-obsidian-800 text-[13px]">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-neutral-600 dark:text-neutral-400 space-y-2.5">
                    <div>{t.gateway.table.empty}</div>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusFilter('all');
                          setSearchQuery('');
                        }}
                        className="inline-flex items-center rounded-[2px] border border-paper-300 bg-white px-3.5 py-2 text-[13px] font-medium text-neutral-900 hover:border-neutral-900 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
                      >
                        {isRu ? 'Сбросить фильтры' : 'Reset filters'}
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    tabIndex={0}
                    role="button"
                    aria-label={`${log.traceId} ${t.common.status[log.status]} ${log.latencyMs} ms`}
                    onClick={() => onSelectLog(log)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectLog(log);
                      }
                    }}
                    className={`cursor-pointer transition-colors hover:bg-paper-200/60 dark:hover:bg-obsidian-900 ${
                      freshFallbackId === log.id ? 'fallback-row-flash' : ''
                    }`}
                  >
                    <td className="py-2.5 pl-3 pr-3 font-mono font-medium text-neutral-950 dark:text-neutral-100 whitespace-nowrap">
                      {log.traceId}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                      {log.route}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                      {log.fallbackFrom ? `${log.fallbackFrom} → ${log.provider}` : log.provider}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <StatusLabel status={log.status} label={t.common.status[log.status]} />
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                      {log.latencyMs} ms
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                      {log.tokensIn}/{log.tokensOut}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-800 dark:text-neutral-200 whitespace-nowrap">
                      ${log.costUsd.toFixed(5)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                      {log.piiMasked > 0 ? log.piiMasked : '—'}
                    </td>
                    <td className="py-3 pl-3 pr-3 text-right font-mono text-xs text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                      {formatTimeAgo(log.timestamp, language)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
