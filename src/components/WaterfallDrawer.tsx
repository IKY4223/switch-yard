import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, ShieldCheck, X } from 'lucide-react';
import type { GatewayLog, WaterfallSpan } from '../lib/types';
import type { Translations } from '../lib/i18n';
import { StatusLabel } from './Primitives';

interface WaterfallDrawerProps {
  log: GatewayLog | null;
  t: Translations;
  onClose: () => void;
}

const SPAN_BAR_COLORS: Record<WaterfallSpan['status'], string> = {
  ok: 'bg-emerald-600/85 dark:bg-emerald-500/80',
  cache_hit: 'bg-sky-600/85 dark:bg-sky-500/80',
  fallback: 'bg-copper-600 dark:bg-copper-500',
  error: 'bg-rose-600 dark:bg-rose-500',
  skipped: 'bg-neutral-400/50',
};

export function WaterfallDrawer({ log, t, onClose }: WaterfallDrawerProps) {
  useEffect(() => {
    if (!log) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [log, onClose]);

  const totalMs = Math.max(log?.latencyMs ?? 1, 1);

  return (
    <AnimatePresence>
      {log && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={t.gateway.waterfall.title}>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
          />

          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 36 }}
            className="relative z-10 flex h-full w-full max-w-[620px] flex-col border-l border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-obsidian-900"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4 border-b border-neutral-200 px-6 py-4 dark:border-neutral-800">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-3">
                  <h2 className="text-base font-semibold text-neutral-950 dark:text-neutral-50">
                    {t.gateway.waterfall.title}
                  </h2>
                  <StatusLabel status={log.status} label={t.common.status[log.status]} />
                </div>
                <p className="font-mono text-xs text-neutral-500 dark:text-neutral-400 truncate">
                  {log.traceId} · {log.route} · HTTP {log.httpCode}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t.common.close}
                className="p-1.5 rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-obsidian-800 dark:hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {/* Key metrics row (hairline dividers, zero nested cards) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-neutral-200 dark:border-neutral-800">
                <div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.gateway.waterfall.totalTime}
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
                    {log.latencyMs} ms
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.gateway.waterfall.ttft}
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
                    {log.ttftMs} ms
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.gateway.table.tokens}
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
                    {log.tokensIn}/{log.tokensOut}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.gateway.table.cost}
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
                    ${log.costUsd.toFixed(5)}
                  </div>
                </div>
              </div>

              {/* Failover banner if applicable */}
              {log.fallbackFrom && (
                <div className="flex items-center gap-2.5 text-xs text-copper-700 dark:text-copper-400 bg-copper-50/70 dark:bg-copper-500/10 border border-copper-200/80 dark:border-copper-500/25 rounded-md px-3.5 py-2.5">
                  <span className="font-medium">{t.gateway.waterfall.fallbackNote}:</span>
                  <span className="font-mono font-semibold">{log.fallbackFrom}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-mono font-semibold">{log.provider}</span>
                </div>
              )}

              {/* Waterfall span chart */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {t.gateway.waterfall.spansTitle}
                  </h3>
                  <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                    0 ms — {totalMs} ms
                  </span>
                </div>

                <div className="space-y-2.5">
                  {log.spans.map((span, idx) => {
                    const leftPct = Math.min(96, (span.startMs / totalMs) * 100);
                    const widthPct = Math.max(2.5, (span.durationMs / totalMs) * 100);
                    return (
                      <div key={span.id} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-medium text-neutral-800 dark:text-neutral-200 truncate">
                            {span.name}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400 shrink-0">
                            {span.durationMs} ms
                          </span>
                        </div>
                        <div className="relative h-5 w-full rounded bg-neutral-100 dark:bg-obsidian-850 overflow-hidden">
                          <motion.div
                            initial={{ scaleX: 0, opacity: 0.4 }}
                            animate={{ scaleX: 1, opacity: 1 }}
                            transition={{
                              delay: idx * 0.035,
                              duration: 0.3,
                              ease: [0.16, 1, 0.3, 1],
                            }}
                            style={{
                              left: `${leftPct}%`,
                              width: `${Math.min(100 - leftPct, widthPct)}%`,
                              transformOrigin: 'left center',
                            }}
                            className={`absolute top-1 bottom-1 rounded-[3px] ${SPAN_BAR_COLORS[span.status]}`}
                          />
                        </div>
                        <p className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                          {span.detail}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* PII redaction comparison */}
              <section className="space-y-3 pt-5 border-t border-neutral-200 dark:border-neutral-800">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    <ShieldCheck className="w-4 h-4 text-copper-600 dark:text-copper-400" />
                    {t.gateway.waterfall.piiTitle}
                  </h3>
                  <span className="font-mono text-[11px] tabular-nums text-neutral-500">
                    {log.piiMasked > 0 ? `${log.piiMasked} redacted` : '0 redacted'}
                  </span>
                </div>

                {log.piiMasked === 0 ? (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    {t.gateway.waterfall.noPii}
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                        {t.gateway.waterfall.rawPrompt}
                      </div>
                      <pre className="whitespace-pre-wrap break-words rounded-md bg-neutral-100 dark:bg-obsidian-850 p-3 font-mono text-xs text-neutral-700 dark:text-neutral-300">
                        {log.promptRawPreview}
                      </pre>
                    </div>
                    <div>
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mb-1">
                        {t.gateway.waterfall.maskedPrompt}
                      </div>
                      <pre className="whitespace-pre-wrap break-words rounded-md bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/20 p-3 font-mono text-xs text-neutral-900 dark:text-neutral-100">
                        {log.promptMaskedPreview}
                      </pre>
                    </div>
                  </div>
                )}
              </section>

              {/* Response preview */}
              {log.responsePreview && (
                <section className="space-y-2 pt-5 border-t border-neutral-200 dark:border-neutral-800">
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {t.gateway.waterfall.responseTitle}
                  </h3>
                  <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap">
                    {log.responsePreview}
                  </p>
                </section>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
