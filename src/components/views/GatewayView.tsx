import React, { useMemo, useRef, useState } from 'react';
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
  SpotlightCard,
  StatusLabel,
  SwitchToggle,
} from '../Primitives';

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

function formatTimeAgo(iso: string, language: Language): string {
  const diffSec = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return language === 'ru' ? `${diffSec}с назад` : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return language === 'ru' ? `${diffMin}м назад` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return language === 'ru' ? `${diffHr}ч назад` : `${diffHr}h ago`;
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
  const [probePrompt, setProbePrompt] = useState(
    language === 'ru'
      ? 'Уточните компенсацию за задержку доставки. Контакт: ivan@acme.uz, тел +998 90 123 45 67.'
      : 'Clarify refund rules for delayed settlements. Contact: billing@nordic.se, +46 70 123 45 67.',
  );
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamMeta, setStreamMeta] = useState<{ traceId: string; piiMasked: number; fallback?: string } | null>(null);
  const [freshFallbackId, setFreshFallbackId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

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

  const chartGridColor = theme === 'dark' ? '#232832' : '#e6e8ec';
  const chartTickColor = theme === 'dark' ? '#8c95a3' : '#656d78';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#141820' : '#ffffff',
    borderColor: theme === 'dark' ? '#2a303b' : '#dfe3e8',
    borderRadius: '6px',
    fontSize: '12px',
    fontFamily: 'JetBrains Mono, monospace',
    color: theme === 'dark' ? '#eceef1' : '#14171c',
  };

  const circuitColor =
    stats.circuitState === 'open'
      ? 'text-copper-700 dark:text-copper-400'
      : stats.circuitState === 'half_open'
      ? 'text-sky-700 dark:text-sky-400'
      : 'text-emerald-700 dark:text-emerald-400';

  return (
    <div className="space-y-6">
      {/* Page header + single-row controls */}
      <div className="space-y-4">
        <div className="space-y-1 max-w-2xl">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
            {t.gateway.title}
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {t.gateway.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-neutral-200 py-3 dark:border-neutral-800/80">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
            <SwitchToggle
              checked={config.simulateFailure}
              disabled={readOnly}
              tone="danger"
              label={t.gateway.simulateFailure}
              description={t.gateway.simulateFailureHint}
              onChange={(next) => onUpdateConfig({ simulateFailure: next })}
            />
            <SwitchToggle
              checked={config.piiMaskingEnabled}
              disabled={readOnly}
              label={t.gateway.piiMasking}
              onChange={(next) => onUpdateConfig({ piiMaskingEnabled: next })}
            />
            <SwitchToggle
              checked={config.cacheEnabled}
              disabled={readOnly}
              label={t.gateway.cache}
              onChange={(next) => onUpdateConfig({ cacheEnabled: next })}
            />
          </div>
          {stats.circuitState !== 'closed' && (
            <button
              type="button"
              disabled={readOnly}
              onClick={onResetBreaker}
              className="inline-flex items-center gap-1.5 rounded-md border border-copper-300 bg-copper-50 px-2.5 py-1.5 text-xs font-medium text-copper-700 hover:bg-copper-100 dark:border-copper-500/35 dark:bg-copper-500/10 dark:text-copper-400 dark:hover:bg-copper-500/20 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t.gateway.resetBreaker}
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <SpotlightCard className="p-4">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {t.gateway.kpi.requests}
          </div>
          <div className="mt-1.5 text-xl font-semibold text-neutral-950 dark:text-neutral-50">
            <AnimatedNumber value={stats.totalRequests} />
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {t.gateway.kpi.cacheHit}
          </div>
          <div className="mt-1.5 text-xl font-semibold text-sky-700 dark:text-sky-400">
            <AnimatedNumber value={stats.cacheHitRate * 100} decimals={1} suffix="%" />
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {t.gateway.kpi.p95}
          </div>
          <div className="mt-1.5 text-xl font-semibold text-neutral-950 dark:text-neutral-50">
            <AnimatedNumber value={stats.p95LatencyMs} suffix=" ms" />
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {t.gateway.kpi.fallbacks}
          </div>
          <div className="mt-1.5 text-xl font-semibold text-copper-700 dark:text-copper-400">
            <AnimatedNumber value={stats.fallbackRate * 100} decimals={1} suffix="%" />
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {t.gateway.kpi.piiMasked}
          </div>
          <div className="mt-1.5 text-xl font-semibold text-neutral-950 dark:text-neutral-50">
            <AnimatedNumber value={stats.piiEvents} />
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {t.gateway.kpi.circuit}
          </div>
          <div className={`mt-2 text-xs font-mono font-semibold truncate ${circuitColor}`}>
            {t.gateway.circuitStates[stats.circuitState]}
          </div>
        </SpotlightCard>
      </div>

      {/* Interactive live SSE probe */}
      <SpotlightCard className="p-4 sm:p-5">
        <form onSubmit={handleRunProbe} className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label htmlFor="gateway-probe-input" className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
              {t.gateway.runTest}
            </label>
            <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
              {config.primaryProvider} → {config.fallbackProvider} · {stats.rateLimitRemaining} RPM left
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              id="gateway-probe-input"
              type="text"
              value={probePrompt}
              onChange={(e) => setProbePrompt(e.target.value)}
              placeholder={t.gateway.testPlaceholder}
              className="flex-1 h-10 rounded-md border border-neutral-200 bg-neutral-50 px-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 dark:border-neutral-700/80 dark:bg-obsidian-850 dark:text-neutral-100 dark:placeholder:text-neutral-500"
            />
            <button
              type="submit"
              disabled={streaming || !probePrompt.trim()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-copper-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-copper-700 disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60"
            >
              <Play className="w-3.5 h-3.5" />
              {streaming ? t.helpdesk.generating : t.gateway.testSend}
            </button>
          </div>

          {(streaming || streamText) && (
            <div className="pt-3 border-t border-neutral-200/80 dark:border-neutral-800 space-y-1.5">
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                <span>{t.gateway.streamingLabel}</span>
                {streamMeta?.traceId && <span>· {streamMeta.traceId}</span>}
                {streamMeta && streamMeta.piiMasked > 0 && (
                  <span className="text-emerald-700 dark:text-emerald-400">
                    · {streamMeta.piiMasked} PII redacted
                  </span>
                )}
                {streamMeta?.fallback && (
                  <span className="inline-flex items-center gap-1 text-copper-700 dark:text-copper-400">
                    · Fallback {streamMeta.fallback}
                    <ArrowRight className="w-3 h-3" />
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap">
                {streamText}
                {streaming && <span className="stream-cursor" aria-hidden="true" />}
              </p>
            </div>
          )}
        </form>
      </SpotlightCard>

      {/* Telemetry charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SpotlightCard className="p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                {t.gateway.charts.latencyTitle}
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {t.gateway.charts.latencySub}
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-copper-500" aria-hidden="true" />
                P95
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-sky-600" aria-hidden="true" />
                P50
              </span>
            </div>
          </div>
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={telemetry} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="syP95Grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#d97706" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#d97706" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="syP50Grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} vertical={false} />
                <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Area type="monotone" dataKey="p95Ms" name="P95 ms" stroke="#d97706" strokeWidth={2} fill="url(#syP95Grad)" />
                <Area type="monotone" dataKey="p50Ms" name="P50 ms" stroke="#0284c7" strokeWidth={1.75} fill="url(#syP50Grad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                {t.gateway.charts.costTitle}
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {t.gateway.charts.costSub}
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-sky-600" aria-hidden="true" />
                Cache
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-copper-500" aria-hidden="true" />
                Fallback
              </span>
              <span className="tabular-nums text-neutral-700 dark:text-neutral-300">
                ${stats.totalCostUsd.toFixed(4)}
              </span>
            </div>
          </div>
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={telemetry} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} vertical={false} />
                <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="requests" name="Requests" fill={theme === 'dark' ? '#3f4756' : '#cbd2da'} radius={[3, 3, 0, 0]} />
                <Bar dataKey="cacheHits" name="Cache Hits" fill="#0284c7" radius={[3, 3, 0, 0]} />
                <Bar dataKey="fallbacks" name="Fallbacks" fill="#d97706" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SpotlightCard>
      </div>

      {/* Partitioned request log table */}
      <SpotlightCard className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-neutral-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-neutral-800">
          <div>
            <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
              {t.gateway.table.title}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {t.gateway.table.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5 dark:bg-obsidian-850">
              {(['all', 'ok', 'cache_hit', 'fallback', 'error'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`relative px-2.5 py-1 text-[11px] font-medium rounded-[5px] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 ${
                    statusFilter === status
                      ? 'text-neutral-950 dark:text-neutral-100'
                      : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                  }`}
                >
                  {statusFilter === status && (
                    <motion.span
                      layoutId="log-status-filter"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-[5px] bg-white shadow-xs dark:bg-obsidian-800"
                    />
                  )}
                  <span className="relative z-10">
                    {status === 'all' ? t.common.all : t.common.status[status]}
                  </span>
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.common.search}
                aria-label={t.common.search}
                className="h-8 w-44 rounded-md border border-neutral-200 bg-neutral-50 pl-8 pr-2.5 text-xs text-neutral-900 placeholder:text-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 dark:border-neutral-700/80 dark:bg-obsidian-850 dark:text-neutral-100"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-neutral-200 bg-neutral-50/70 text-[11px] font-medium text-neutral-500 dark:border-neutral-800 dark:bg-obsidian-850/60 dark:text-neutral-400">
                <th className="py-2.5 pl-5 pr-3">{t.gateway.table.trace}</th>
                <th className="py-2.5 px-3">{t.gateway.table.route}</th>
                <th className="py-2.5 px-3">{t.gateway.table.provider}</th>
                <th className="py-2.5 px-3">{t.gateway.table.status}</th>
                <th className="py-2.5 px-3 text-right">{t.gateway.table.latency}</th>
                <th className="py-2.5 px-3 text-right">{t.gateway.table.tokens}</th>
                <th className="py-2.5 px-3 text-right">{t.gateway.table.cost}</th>
                <th className="py-2.5 px-3 text-right">{t.gateway.table.pii}</th>
                <th className="py-2.5 pl-3 pr-5 text-right">{t.gateway.table.time}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80 text-xs">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-neutral-500 dark:text-neutral-400">
                    {t.gateway.table.empty}
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    onClick={() => onSelectLog(log)}
                    className={`cursor-pointer transition-colors hover:bg-neutral-50 dark:hover:bg-obsidian-850/80 ${
                      freshFallbackId === log.id ? 'fallback-row-flash' : ''
                    }`}
                  >
                    <td className="py-2.5 pl-5 pr-3 font-mono font-medium text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                      {log.traceId}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                      {log.route}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                      {log.fallbackFrom ? `${log.fallbackFrom} → ${log.provider}` : log.provider}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <StatusLabel status={log.status} label={t.common.status[log.status]} />
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                      {log.latencyMs} ms
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                      {log.tokensIn}/{log.tokensOut}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                      ${log.costUsd.toFixed(5)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                      {log.piiMasked > 0 ? log.piiMasked : '—'}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[11px] text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
                      {formatTimeAgo(log.timestamp, language)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SpotlightCard>
    </div>
  );
}
