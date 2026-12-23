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
  ok: 'bg-emerald-600/85 dark:bg-emerald-500/85',
  cache_hit: 'bg-sky-600/85 dark:bg-sky-500/85',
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
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
          />

          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
            className="relative z-10 flex h-full w-full max-w-[640px] flex-col border-l border-paper-300 bg-paper-50 shadow-2xl dark:border-obsidian-700 dark:bg-obsidian-900"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4 border-b border-paper-300 px-6 py-4 dark:border-obsidian-700/80">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-3">
                  <h2 className="font-display text-lg font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                    {t.gateway.waterfall.title}
                  </h2>
                  <StatusLabel status={log.status} label={t.common.status[log.status]} />
                </div>
                <p className="font-mono text-[13px] text-neutral-600 dark:text-neutral-400 truncate">
                  {log.traceId} · {log.route} · HTTP {log.httpCode}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t.common.close}
                className="flex h-8 w-8 items-center justify-center rounded-[2px] text-neutral-600 hover:bg-paper-200 hover:text-neutral-950 dark:text-neutral-400 dark:hover:bg-obsidian-800 dark:hover:text-neutral-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {/* Key metrics row (hairline dividers, zero nested cards) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-paper-300 dark:border-obsidian-700/80">
                <div>
                  <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    {t.gateway.waterfall.totalTime}
                  </div>
                  <div className="mt-1 font-mono text-[17px] font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
                    {log.latencyMs} ms
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    {t.gateway.waterfall.ttft}
                  </div>
                  <div className="mt-1 font-mono text-[17px] font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
                    {log.ttftMs} ms
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    {t.gateway.table.tokens}
                  </div>
                  <div className="mt-1 font-mono text-[17px] font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
                    {log.tokensIn}/{log.tokensOut}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    {t.gateway.table.cost}
                  </div>
                  <div className="mt-1 font-mono text-[17px] font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
                    ${log.costUsd.toFixed(5)}
                  </div>
                </div>
              </div>

              {/* Failover note */}
              {log.fallbackFrom && (
                <div className="flex items-center gap-2.5 text-[13px] text-copper-700 dark:text-copper-300 bg-copper-50 dark:bg-copper-500/12 rounded-md px-3.5 py-2.5">
                  <span className="font-medium">{t.gateway.waterfall.fallbackNote}:</span>
                  <span className="font-mono font-semibold">{log.fallbackFrom}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-mono font-semibold">{log.provider}</span>
                </div>
              )}

              {/* Waterfall span chart with proportional timing gridlines */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-100">
                    {t.gateway.waterfall.spansTitle}
                  </h3>
                  <span className="font-mono text-xs text-neutral-600 dark:text-neutral-400 tabular-nums">
                    0 ms — {totalMs} ms
                  </span>
                </div>

                {/* Ruler labels */}
                <div className="flex justify-between font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                  <span>0 ms</span>
                  <span>{Math.round(totalMs * 0.25)}</span>
                  <span>{Math.round(totalMs * 0.5)}</span>
                  <span>{Math.round(totalMs * 0.75)}</span>
                  <span>{totalMs} ms</span>
                </div>

                <div className="space-y-3">
                  {log.spans.map((span, idx) => {
                    const leftPct = Math.min(96, (span.startMs / totalMs) * 100);
                    const widthPct = Math.max(2.5, (span.durationMs / totalMs) * 100);
                    return (
                      <div key={span.id} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-[13px]">
                          <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                            {span.name}
                          </span>
                          <span className="font-mono text-xs tabular-nums text-neutral-600 dark:text-neutral-400 shrink-0">
                            {span.durationMs} ms
                          </span>
                        </div>
                        <div className="relative h-5 w-full rounded-[4px] bg-paper-100 dark:bg-obsidian-950 overflow-hidden">
                          {/* Proportional quarter ticks */}
                          <span aria-hidden="true" className="absolute inset-y-0 left-1/4 w-px bg-paper-300/80 dark:bg-obsidian-800" />
                          <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-px bg-paper-300/80 dark:bg-obsidian-800" />
                          <span aria-hidden="true" className="absolute inset-y-0 left-3/4 w-px bg-paper-300/80 dark:bg-obsidian-800" />

                          <motion.div
                            initial={{ scaleX: 0, opacity: 0.4 }}
                            animate={{ scaleX: 1, opacity: 1 }}
                            transition={{
                              delay: idx * 0.03,
                              duration: 0.26,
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
                        <p className="font-mono text-xs text-neutral-600 dark:text-neutral-400">
                          {span.detail}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* PII redaction comparison — borderless recessed surface contrast */}
              <section className="space-y-3 pt-5 border-t border-paper-300 dark:border-obsidian-700/80">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-neutral-950 dark:text-neutral-100">
                    <ShieldCheck className="w-4 h-4 text-copper-600 dark:text-copper-400" />
                    {t.gateway.waterfall.piiTitle}
                  </h3>
                  <span className="font-mono text-xs tabular-nums text-neutral-600 dark:text-neutral-400">
                    {log.piiMasked}
                  </span>
                </div>

                {log.piiMasked === 0 ? (
                  <p className="text-[13px] text-neutral-600 dark:text-neutral-400">
                    {t.gateway.waterfall.noPii}
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">
                        {t.gateway.waterfall.rawPrompt}
                      </div>
                      <pre className="whitespace-pre-wrap break-words rounded-md bg-paper-100 dark:bg-obsidian-950 p-3.5 font-mono text-[13px] text-neutral-800 dark:text-neutral-300">
                        {log.promptRawPreview}
                      </pre>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400 mb-1.5">
                        {t.gateway.waterfall.maskedPrompt}
                      </div>
                      <pre className="whitespace-pre-wrap break-words rounded-md bg-emerald-50 dark:bg-emerald-500/12 p-3.5 font-mono text-[13px] text-neutral-950 dark:text-neutral-100">
                        {log.promptMaskedPreview}
                      </pre>
                    </div>
                  </div>
                )}
              </section>

              {/* Response preview */}
              {log.responsePreview && (
                <section className="space-y-2 pt-5 border-t border-paper-300 dark:border-obsidian-700/80">
                  <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-100">
                    {t.gateway.waterfall.responseTitle}
                  </h3>
                  <p className="text-sm leading-relaxed text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap">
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
