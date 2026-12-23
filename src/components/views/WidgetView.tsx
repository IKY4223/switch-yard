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
import { BrandMark } from '../Primitives';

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

  const isRu = language === 'ru';

  return (
    <div className="space-y-0">
      <div className="pb-6 border-b border-paper-300 dark:border-obsidian-700/90">
        <div className="space-y-1.5 max-w-3xl">
          <h1 className="font-display text-[32px] sm:text-[36px] font-bold tracking-[-0.035em] leading-[1.08] text-neutral-950 dark:text-neutral-50">
            {t.widget.title}
          </h1>
          <p className="text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400 text-pretty">
            {t.widget.subtitle}
          </p>
        </div>
      </div>

      {/* 7 / 5 Asymmetric Context Preview & Integration Spec */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-paper-300 dark:border-obsidian-700/90 lg:divide-x lg:divide-paper-300 dark:lg:divide-obsidian-700/90">
        {/* Left 7 cols: Customer Portal Context Frame + Embedded Live Widget */}
        <div className="lg:col-span-7 py-6 lg:pr-8">
          <div className="border border-paper-300 bg-paper-200/40 dark:border-obsidian-700/90 dark:bg-obsidian-900/50 flex flex-col">
            {/* Simulated host browser top bar */}
            <div className="flex items-center justify-between border-b border-paper-300 bg-paper-100 px-4 py-2.5 dark:border-obsidian-700/90 dark:bg-obsidian-950">
              <div className="font-mono text-xs text-neutral-600 dark:text-neutral-400 truncate">
                https://{tenant.slug}.example/support
              </div>
              <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
                {isRu ? 'Сайт клиента' : 'Host site'}
              </span>
            </div>

            {/* Host page context + docked interactive widget */}
            <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-5 items-end">
              {/* Quiet host context column */}
              <div className="hidden md:block md:col-span-5 self-start space-y-4 pt-2">
                <div className="space-y-1.5">
                  <div className="font-display text-base font-semibold text-neutral-900 dark:text-neutral-100">
                    {tenant.name}
                  </div>
                  <p className="text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-400">
                    {isRu
                      ? 'Встроенный скрипт изолирует ответы только по публичным документам базы знаний тенанта.'
                      : 'Embedded script isolates responses strictly to this tenant’s public knowledge base.'}
                  </p>
                </div>
                <div className="space-y-2 border-t border-paper-300 pt-3 dark:border-obsidian-700/80 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                  <div>{isRu ? 'Режим' : 'Scope'}: public</div>
                  <div>{isRu ? 'Регион' : 'Region'}: {tenant.region}</div>
                </div>
              </div>

              {/* Live docked widget frame */}
              <div className="md:col-span-7 border border-paper-300 bg-white dark:border-obsidian-700 dark:bg-obsidian-950 flex flex-col h-[460px] shadow-lg">
                <div className="flex items-center justify-between border-b border-paper-300 px-4 py-3 dark:border-obsidian-700/90">
                  <div className="flex items-center gap-2 min-w-0">
                    <BrandMark className="w-4 h-4 text-copper-600 dark:text-copper-400 shrink-0" />
                    <span className="font-display text-sm font-semibold text-neutral-950 dark:text-neutral-50 truncate">
                      {tenant.widgetTitle[language]}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleEscalate}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-copper-700 dark:text-neutral-400 dark:hover:text-copper-400 whitespace-nowrap shrink-0"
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
                          className={`max-w-[88%] rounded-[2px] px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap ${
                            m.role === 'user'
                              ? 'bg-neutral-900 text-white dark:bg-copper-600 dark:text-white'
                              : 'bg-paper-200/80 text-neutral-900 dark:bg-obsidian-900 dark:text-neutral-100'
                          }`}
                        >
                          {m.text}
                          {isLastStreaming && <span className="stream-cursor" aria-hidden="true" />}
                        </div>

                        {m.piiMasked && m.piiMasked > 0 ? (
                          <span className="mt-1 font-mono text-xs text-emerald-700 dark:text-emerald-400">
                            {m.piiMasked} {isRu ? 'PII скрыто' : 'PII redacted'}
                          </span>
                        ) : null}

                        {m.citations && m.citations.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-x-2 font-mono text-xs text-neutral-600 dark:text-neutral-400">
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
                    <p className="text-center font-mono text-xs text-emerald-700 dark:text-emerald-400 py-1">
                      {t.widget.escalatedNotice}: {escalatedCode}
                    </p>
                  )}
                </div>

                <form
                  onSubmit={handleSend}
                  className="border-t border-paper-300 p-3 dark:border-obsidian-700/90 space-y-2"
                >
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      placeholder={t.widget.placeholder}
                      className="flex-1 h-10 rounded-[2px] border border-paper-300 bg-paper-50 px-3 text-[13px] text-neutral-950 placeholder:text-neutral-500 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
                    />
                    <button
                      type="submit"
                      disabled={streaming || !input.trim()}
                      aria-label={t.widget.send}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-[2px] bg-copper-600 text-white hover:bg-copper-700 disabled:opacity-50 shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    {t.widget.piiHint}
                  </p>
                </form>
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 cols: Unboxed Integration Spec */}
        <div className="lg:col-span-5 py-6 lg:pl-8 flex flex-col justify-between gap-6 border-t lg:border-t-0 border-paper-300 dark:border-obsidian-700/90">
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
                {t.widget.embedTitle}
              </h2>
              <p className="text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-400">
                {t.widget.embedDesc}
              </p>
            </div>

            <div className="space-y-3">
              <pre className="overflow-x-auto bg-paper-200/75 p-4 font-mono text-[13px] leading-relaxed text-neutral-900 dark:bg-obsidian-900 dark:text-neutral-200">
                {embedSnippet}
              </pre>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex h-9 items-center gap-1.5 rounded-[2px] border border-paper-300 bg-white px-3.5 text-[13px] font-medium text-neutral-900 hover:border-neutral-900 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? t.common.copied : t.common.copy}
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-paper-300 dark:border-obsidian-700/80 divide-y divide-paper-300/70 dark:divide-obsidian-800 text-xs">
            <div className="flex justify-between py-2.5 font-mono text-xs">
              <span className="text-neutral-600 dark:text-neutral-400">tenant_id</span>
              <span className="text-neutral-950 dark:text-neutral-100">{tenant.id}</span>
            </div>
            <div className="flex justify-between py-2.5 font-mono text-xs">
              <span className="text-neutral-600 dark:text-neutral-400">kb_scope</span>
              <span className="text-emerald-700 dark:text-emerald-400">visibility = 'public'</span>
            </div>
            <div className="flex justify-between py-2.5 font-mono text-xs">
              <span className="text-neutral-600 dark:text-neutral-400">route</span>
              <span className="text-neutral-950 dark:text-neutral-100">POST /v1/widget/reply (SSE)</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
