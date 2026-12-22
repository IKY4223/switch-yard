import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { GatewayConfig, GatewayStats } from '../lib/types';
import type { Translations } from '../lib/i18n';

interface GatewaySettingsDrawerProps {
  open: boolean;
  config: GatewayConfig;
  stats: GatewayStats;
  t: Translations;
  readOnly: boolean;
  onClose: () => void;
  onSave: (patch: Partial<GatewayConfig>) => Promise<void>;
}

export function GatewaySettingsDrawer({
  open,
  config,
  stats,
  t,
  readOnly,
  onClose,
  onSave,
}: GatewaySettingsDrawerProps) {
  const [draft, setDraft] = useState<GatewayConfig>(config);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(config);
  }, [config, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={t.gateway.settings.title}>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
          />

          <motion.form
            onSubmit={handleSubmit}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 36 }}
            className="relative z-10 flex h-full w-full max-w-[440px] flex-col border-l border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-obsidian-900"
          >
            <div className="flex items-start justify-between border-b border-neutral-200 px-6 py-4 dark:border-neutral-800">
              <div>
                <h2 className="text-base font-semibold text-neutral-950 dark:text-neutral-50">
                  {t.gateway.settings.title}
                </h2>
                <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                  {t.gateway.settings.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t.common.close}
                className="p-1.5 rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-obsidian-800 dark:hover:text-neutral-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {readOnly && (
                <p className="text-xs text-copper-700 dark:text-copper-400 bg-copper-50 dark:bg-copper-500/10 border border-copper-200 dark:border-copper-500/25 rounded-md px-3 py-2">
                  {t.common.readOnlyHint}
                </p>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  {t.gateway.settings.modeLabel}
                </label>
                <div className="grid grid-cols-2 gap-1 rounded-md bg-neutral-100 p-1 dark:bg-obsidian-850">
                  {(['mock', 'live'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      disabled={readOnly}
                      onClick={() => setDraft((prev) => ({ ...prev, mode }))}
                      className={`py-1.5 text-xs font-medium rounded transition-colors ${
                        draft.mode === mode
                          ? 'bg-white text-neutral-950 shadow-xs dark:bg-obsidian-800 dark:text-neutral-50'
                          : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400'
                      }`}
                    >
                      {mode === 'mock' ? t.sidebar.modeMock : t.sidebar.modeLive}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="primary-provider" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                    {t.gateway.settings.primaryLabel}
                  </label>
                  <select
                    id="primary-provider"
                    disabled={readOnly}
                    value={draft.primaryProvider}
                    onChange={(e) => {
                      const next = e.target.value as 'groq' | 'openrouter';
                      setDraft((prev) => ({
                        ...prev,
                        primaryProvider: next,
                        fallbackProvider: next === 'groq' ? 'openrouter' : 'groq',
                      }));
                    }}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 text-xs font-mono text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                  >
                    <option value="groq">groq</option>
                    <option value="openrouter">openrouter</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="fallback-provider" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                    {t.gateway.settings.fallbackLabel}
                  </label>
                  <input
                    id="fallback-provider"
                    type="text"
                    readOnly
                    value={draft.fallbackProvider}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-100 px-2.5 text-xs font-mono text-neutral-600 dark:border-neutral-800 dark:bg-obsidian-800 dark:text-neutral-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="threshold-input" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                    {t.gateway.settings.thresholdLabel}
                  </label>
                  <input
                    id="threshold-input"
                    type="number"
                    min={1}
                    max={10}
                    disabled={readOnly}
                    value={draft.failureThreshold}
                    onChange={(e) => setDraft((prev) => ({ ...prev, failureThreshold: Number(e.target.value) }))}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 text-xs font-mono tabular-nums text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="ttl-input" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                    {t.gateway.settings.ttlLabel}
                  </label>
                  <input
                    id="ttl-input"
                    type="number"
                    min={30}
                    max={3600}
                    disabled={readOnly}
                    value={draft.cacheTtlSec}
                    onChange={(e) => setDraft((prev) => ({ ...prev, cacheTtlSec: Number(e.target.value) }))}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 text-xs font-mono tabular-nums text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="rpm-input" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                    {t.gateway.settings.rpmLabel}
                  </label>
                  <input
                    id="rpm-input"
                    type="number"
                    min={5}
                    max={600}
                    disabled={readOnly}
                    value={draft.rateLimitRpm}
                    onChange={(e) => setDraft((prev) => ({ ...prev, rateLimitRpm: Number(e.target.value) }))}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 text-xs font-mono tabular-nums text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                  {t.gateway.settings.keysStatus}
                </div>
                <div className="space-y-1.5 font-mono text-xs">
                  <div className="flex items-center justify-between py-1">
                    <span className="text-neutral-600 dark:text-neutral-400">GROQ_API_KEY</span>
                    <span className={stats.liveKeysConfigured.groq ? 'text-emerald-700 dark:text-emerald-400' : 'text-neutral-500'}>
                      {stats.liveKeysConfigured.groq ? t.gateway.settings.configured : t.gateway.settings.missing}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-neutral-600 dark:text-neutral-400">OPENROUTER_API_KEY</span>
                    <span className={stats.liveKeysConfigured.openrouter ? 'text-emerald-700 dark:text-emerald-400' : 'text-neutral-500'}>
                      {stats.liveKeysConfigured.openrouter ? t.gateway.settings.configured : t.gateway.settings.missing}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                  {t.gateway.settings.envNote}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-neutral-200 px-6 py-4 dark:border-neutral-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium rounded-md border border-neutral-200 text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-obsidian-800"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                disabled={saving || readOnly}
                className="px-4 py-2 text-xs font-medium rounded-md bg-copper-600 text-white hover:bg-copper-700 disabled:opacity-50 transition-colors"
              >
                {t.common.save}
              </button>
            </div>
          </motion.form>
        </div>
      )}
    </AnimatePresence>
  );
}
