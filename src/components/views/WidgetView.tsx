import React, { useEffect, useState } from 'react';
import { Check, Copy, Send, UserCheck } from 'lucide-react';
import type {
  Citation,
  GatewayLog,
  GatewayStats,
  GatewayTelemetryPoint,
  Language,
  Tenant,
  Ticket,
} from '../../lib/types';
import type { Translations } from '../../lib/i18n';
import { streamGateway } from '../../lib/stream';
import { BrandMark, SpotlightCard } from '../Primitives';

interface WidgetViewProps {
  t: Translations;
  tenant: Tenant;
  language: Language;
  simulateFailure: boolean;
  onGatewayTrace: (trace: GatewayLog, stats?: GatewayStats, telemetry?: GatewayTelemetryPoint[]) => void;
  onEscalateTicket: (payload: {
    subject: string;
    customerName: string;
    customerEmail: string;
    message: string;
    priority: 'normal';
    channel: 'widget';
  }) => Promise<Ticket | null>;
}

interface WidgetMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  citations?: Citation[];
  piiMasked?: number;
}

export function WidgetView({
  t,
  tenant,
  language,
  simulateFailure,
  onGatewayTrace,
  onEscalateTicket,
}: WidgetViewProps) {
  const [messages, setMessages] = useState<WidgetMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: tenant.widgetGreeting[language],
    },
  ]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [copied, setCopied] = useState(false);
  const [escalatedCode, setEscalatedCode] = useState<string | null>(null);

  useEffect(() => {
    setMessages([
      {
        id: 'welcome',
        role: 'assistant',
        text: tenant.widgetGreeting[language],
      },
    ]);
    setEscalatedCode(null);
  }, [tenant.id, language, tenant.widgetGreeting]);

  const embedSnippet = `<script src="https://switchyard.example/widget.js"\n  data-tenant="${tenant.slug}"\n  data-lang="${language}"\n  data-theme="auto" async></script>`;

  const handleCopy = () => {
    navigator.clipboard?.writeText(embedSnippet).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || streaming) return;

    const userMsg: WidgetMessage = { id: `u_${Date.now()}`, role: 'user', text: prompt };
    const assistantId = `a_${Date.now()}`;
    setMessages((prev) => [...prev, userMsg, { id: assistantId, role: 'assistant', text: '' }]);
    setInput('');
    setStreaming(true);

    try {
      await streamGateway(
        {
          tenantId: tenant.id,
          prompt,
          route: '/v1/widget/reply',
          role: 'public',
          language,
          simulateFailure,
        },
        {
          onMeta: (meta) => {
            if (meta.piiMasked > 0) {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, piiMasked: meta.piiMasked } : m)),
              );
            }
          },
          onCitations: (hits) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, citations: hits } : m)),
            );
          },
          onDelta: (chunk) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, text: m.text + chunk } : m)),
            );
          },
          onDone: ({ trace, stats, telemetry }) => {
            onGatewayTrace(trace, stats, telemetry);
          },
          onError: (msg) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, text: msg } : m)),
            );
          },
        },
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleEscalate = async () => {
    const userMessages = messages.filter((m) => m.role === 'user');
    const summary = userMessages[userMessages.length - 1]?.text ?? 'Widget escalation';
    const created = await onEscalateTicket({
      subject: summary.slice(0, 72),
      customerName: 'Widget Visitor',
      customerEmail: 'visitor@web.example',
      message: summary,
      priority: 'normal',
      channel: 'widget',
    });
    if (created) {
      setEscalatedCode(created.code);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1 max-w-2xl">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
          {t.widget.title}
        </h1>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {t.widget.subtitle}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Live widget preview */}
        <div className="lg:col-span-6">
          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-lg dark:border-neutral-800 dark:bg-obsidian-900 flex flex-col h-[520px]">
            <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
              <div className="flex items-center gap-2">
                <BrandMark className="w-4 h-4 text-copper-600 dark:text-copper-400" />
                <span className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                  {tenant.widgetTitle[language]}
                </span>
              </div>
              <button
                type="button"
                onClick={handleEscalate}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600 hover:text-copper-700 dark:text-neutral-400 dark:hover:text-copper-400"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {t.widget.escalate}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {messages.map((m, idx) => {
                const isLastStreaming = streaming && idx === messages.length - 1 && m.role === 'assistant';
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        m.role === 'user'
                          ? 'bg-neutral-900 text-white dark:bg-copper-600 dark:text-white'
                          : 'bg-neutral-100 text-neutral-900 dark:bg-obsidian-850 dark:text-neutral-100'
                      }`}
                    >
                      {m.text}
                      {isLastStreaming && <span className="stream-cursor" aria-hidden="true" />}
                    </div>

                    {m.piiMasked && m.piiMasked > 0 ? (
                      <span className="mt-1 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                        {m.piiMasked} PII redacted
                      </span>
                    ) : null}

                    {m.citations && m.citations.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-x-2 font-mono text-[10px] text-neutral-500">
                        <span>{t.widget.sourcesLabel}:</span>
                        {m.citations.map((c) => (
                          <span key={c.chunkId}>{c.title}</span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {escalatedCode && (
                <p className="text-center font-mono text-[11px] text-emerald-700 dark:text-emerald-400 py-1">
                  {t.widget.escalatedNotice}: {escalatedCode}
                </p>
              )}
            </div>

            <form
              onSubmit={handleSend}
              className="border-t border-neutral-200 p-3 dark:border-neutral-800 space-y-2"
            >
              <div className="flex gap-2">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={t.widget.placeholder}
                  className="flex-1 h-9 rounded-md border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 placeholder:text-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                />
                <button
                  type="submit"
                  disabled={streaming || !input.trim()}
                  aria-label={t.widget.send}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-copper-600 text-white hover:bg-copper-700 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[10px] text-neutral-500 dark:text-neutral-400">
                {t.widget.piiHint}
              </p>
            </form>
          </div>
        </div>

        {/* Embed snippet */}
        <SpotlightCard className="lg:col-span-6 p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
              {t.widget.embedTitle}
            </h2>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              {t.widget.embedDesc}
            </p>
          </div>

          <div className="relative">
            <pre className="overflow-x-auto rounded-md border border-neutral-200 bg-neutral-50 p-4 font-mono text-xs leading-relaxed text-neutral-800 dark:border-neutral-800 dark:bg-obsidian-950 dark:text-neutral-200">
              {embedSnippet}
            </pre>
            <button
              type="button"
              onClick={handleCopy}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-copper-400 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-200"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? t.common.copied : t.common.copy}
            </button>
          </div>

          <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs text-neutral-600 dark:text-neutral-400">
            <div className="flex justify-between font-mono text-[11px]">
              <span>tenant_id</span>
              <span className="text-neutral-900 dark:text-neutral-200">{tenant.id}</span>
            </div>
            <div className="flex justify-between font-mono text-[11px]">
              <span>kb_scope</span>
              <span className="text-emerald-700 dark:text-emerald-400">visibility = 'public'</span>
            </div>
            <div className="flex justify-between font-mono text-[11px]">
              <span>route</span>
              <span className="text-neutral-900 dark:text-neutral-200">POST /v1/widget/reply (SSE)</span>
            </div>
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
}
