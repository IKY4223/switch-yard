import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Plus, RefreshCw, Send, X } from 'lucide-react';
import type {
  Citation,
  GatewayLog,
  GatewayStats,
  GatewayTelemetryPoint,
  Language,
  Ticket,
  TicketPriority,
  TicketStatus,
  UserRole,
} from '../../lib/types';
import type { Translations } from '../../lib/i18n';
import { streamGateway } from '../../lib/stream';
import { ShimmerBlock } from '../Primitives';

interface HelpdeskViewProps {
  t: Translations;
  tenantId: string;
  language: Language;
  role: UserRole;
  tickets: Ticket[];
  simulateFailure: boolean;
  onCreateTicket: (payload: {
    subject: string;
    customerName: string;
    customerEmail: string;
    message: string;
    priority: TicketPriority;
  }) => Promise<Ticket | null>;
  onSendReply: (ticketId: string, body: string, citations: Citation[], aiAssisted: boolean) => Promise<void>;
  onUpdateStatus: (ticketId: string, status: TicketStatus) => Promise<void>;
  onGatewayTrace: (trace: GatewayLog, stats?: GatewayStats, telemetry?: GatewayTelemetryPoint[]) => void;
}

const STATUS_STYLE: Record<TicketStatus, string> = {
  open: 'text-copper-700 dark:text-copper-400',
  pending_review: 'text-sky-700 dark:text-sky-400',
  resolved: 'text-emerald-700 dark:text-emerald-400',
};

export function HelpdeskView({
  t,
  tenantId,
  language,
  role,
  tickets,
  simulateFailure,
  onCreateTicket,
  onSendReply,
  onUpdateStatus,
  onGatewayTrace,
}: HelpdeskViewProps) {
  const readOnly = role === 'viewer';
  const [filter, setFilter] = useState<'all' | TicketStatus>('all');
  const [selectedId, setSelectedId] = useState<string | null>(tickets[0]?.id ?? null);
  const [draft, setDraft] = useState('');
  const [citations, setCitations] = useState<Citation[]>([]);
  const [aiUsed, setAiUsed] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [piiCount, setPiiCount] = useState(0);
  const [sending, setSending] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const [newSubject, setNewSubject] = useState('');
  const [newCustomer, setNewCustomer] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPriority, setNewPriority] = useState<TicketPriority>('normal');
  const [newMessage, setNewMessage] = useState('');

  useEffect(() => {
    if (!tickets.some((tk) => tk.id === selectedId)) {
      setSelectedId(tickets[0]?.id ?? null);
      setDraft('');
      setCitations([]);
      setAiUsed(false);
      setPiiCount(0);
    }
  }, [tickets, selectedId]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen]);

  const isRu = language === 'ru';

  const filteredTickets = useMemo(() => {
    if (filter === 'all') return tickets;
    return tickets.filter((tk) => tk.status === filter);
  }, [tickets, filter]);

  const activeTicket = tickets.find((tk) => tk.id === selectedId) ?? null;

  const handleGenerateDraft = async () => {
    if (!activeTicket || generating || readOnly) return;
    const latestCustomerMsg = [...activeTicket.messages].reverse().find((m) => m.author === 'customer');
    const query = latestCustomerMsg ? `${activeTicket.subject}. ${latestCustomerMsg.body}` : activeTicket.subject;

    setGenerating(true);
    setDraft('');
    setCitations([]);
    setPiiCount(0);
    setAiUsed(true);

    try {
      await streamGateway(
        {
          tenantId,
          prompt: query,
          route: '/v1/helpdesk/draft',
          role,
          language,
          simulateFailure,
        },
        {
          onMeta: (meta) => setPiiCount(meta.piiMasked),
          onCitations: (hits) => setCitations(hits),
          onDelta: (chunk) => setDraft((prev) => prev + chunk),
          onDone: ({ trace, stats, telemetry }) => {
            onGatewayTrace(trace, stats, telemetry);
          },
          onError: (msg) => {
            setDraft(msg);
          },
        },
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleApproveSend = async () => {
    if (!activeTicket || !draft.trim() || sending || readOnly) return;
    setSending(true);
    try {
      await onSendReply(activeTicket.id, draft, citations, aiUsed);
      setDraft('');
      setCitations([]);
      setAiUsed(false);
      setPiiCount(0);
    } finally {
      setSending(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubject.trim() || !newMessage.trim()) return;
    const created = await onCreateTicket({
      subject: newSubject.trim(),
      customerName: newCustomer.trim() || 'Guest',
      customerEmail: newEmail.trim() || 'guest@example.com',
      message: newMessage.trim(),
      priority: newPriority,
    });
    if (created) {
      setSelectedId(created.id);
      setModalOpen(false);
      setNewSubject('');
      setNewCustomer('');
      setNewEmail('');
      setNewMessage('');
      setNewPriority('normal');
    }
  };

  return (
    <div className="space-y-0">
      {/* Header band */}
      <div className="flex flex-col gap-4 pb-6 border-b border-paper-300 dark:border-obsidian-700/90 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5 max-w-3xl">
          <h1 className="font-display text-[32px] sm:text-[36px] font-bold tracking-[-0.035em] leading-[1.08] text-neutral-950 dark:text-neutral-50">
            {t.helpdesk.title}
          </h1>
          <p className="text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400 text-pretty">
            {t.helpdesk.subtitle}
          </p>
        </div>

        <button
          type="button"
          disabled={readOnly}
          onClick={() => setModalOpen(true)}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[2px] bg-copper-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-copper-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          {t.helpdesk.newTicket}
        </button>
      </div>

      {/* Seamless 4/8 split inbox canvas (zero nested card shells) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-paper-300 dark:border-obsidian-700/90 lg:divide-x lg:divide-paper-300 dark:lg:divide-obsidian-700/90">
        {/* Left queue */}
        <div className="lg:col-span-4 lg:pr-0 flex flex-col">
          <div className="flex items-center gap-4 border-b border-paper-300 px-1 pt-4 pb-0 dark:border-obsidian-700/80 overflow-x-auto">
            {(['all', 'open', 'pending_review', 'resolved'] as const).map((st) => {
              const active = filter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilter(st)}
                  aria-pressed={active}
                  className={`relative pb-2.5 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-neutral-950 dark:text-white'
                      : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100'
                  }`}
                >
                  {st === 'all' ? t.common.all : t.common.ticketStatus[st]}
                  {active && (
                    <motion.span
                      layoutId="ticket-filter-underline"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                      className="absolute inset-x-0 bottom-[-1px] h-[2px] bg-copper-600 dark:bg-copper-400"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="divide-y divide-paper-300/70 dark:divide-obsidian-800 max-h-[640px] overflow-y-auto">
            {filteredTickets.length === 0 ? (
              <p className="px-4 py-12 text-center text-sm text-neutral-600 dark:text-neutral-400">
                {t.helpdesk.queueEmpty}
              </p>
            ) : (
              filteredTickets.map((ticket) => {
                const selected = ticket.id === selectedId;
                return (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(ticket.id);
                      setDraft('');
                      setCitations([]);
                      setAiUsed(false);
                      setPiiCount(0);
                    }}
                    className={`w-full text-left px-3 py-4 lg:pr-5 transition-colors ${
                      selected
                        ? 'bg-paper-200/80 dark:bg-obsidian-900'
                        : 'hover:bg-paper-200/40 dark:hover:bg-obsidian-900/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-mono text-neutral-600 dark:text-neutral-400">
                      <span className="inline-flex items-center gap-1.5">
                        {selected && <ArrowRight className="w-3.5 h-3.5 text-copper-600 dark:text-copper-400 shrink-0" />}
                        {ticket.code} · {ticket.channel}
                      </span>
                      <span className={STATUS_STYLE[ticket.status]}>
                        {t.common.ticketStatus[ticket.status]}
                      </span>
                    </div>
                    <div className="mt-1.5 font-display text-[15px] font-semibold text-neutral-950 dark:text-neutral-100 line-clamp-2">
                      {ticket.subject}
                    </div>
                    <div className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                      {ticket.customerName} · {t.common.priority[ticket.priority]}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right detail + HITL composer */}
        <div className="lg:col-span-8 lg:pl-8 pt-6 lg:pt-5 pb-6 flex flex-col min-h-[580px] border-t lg:border-t-0 border-paper-300 dark:border-obsidian-700/90">
          {!activeTicket ? (
            <div className="flex flex-1 items-center justify-center p-10 text-sm text-neutral-500">
              {t.helpdesk.selectTicket}
            </div>
          ) : (
            <>
              {/* Ticket header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-paper-300 pb-4 dark:border-obsidian-700/80">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-mono text-neutral-600 dark:text-neutral-400">
                    <span>{activeTicket.code}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{activeTicket.customerEmail}</span>
                    <span aria-hidden="true">·</span>
                    <span className={STATUS_STYLE[activeTicket.status]}>
                      {t.common.ticketStatus[activeTicket.status]}
                    </span>
                  </div>
                  <h2 className="font-display text-[22px] font-semibold tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
                    {activeTicket.subject}
                  </h2>
                </div>

                {activeTicket.status === 'resolved' && !readOnly && (
                  <button
                    type="button"
                    onClick={() => onUpdateStatus(activeTicket.id, 'open')}
                    className="rounded-[2px] border border-paper-300 bg-white px-3.5 py-2 text-[13px] font-medium text-neutral-900 hover:border-neutral-900 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
                  >
                    {t.helpdesk.markOpen}
                  </button>
                )}
              </div>

              {/* Editorial transcript thread */}
              <div className="flex-1 divide-y divide-paper-300/70 dark:divide-obsidian-800/80 overflow-y-auto py-2">
                {activeTicket.messages.map((msg) => (
                  <div key={msg.id} className="py-4 space-y-2">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-neutral-950 dark:text-neutral-50">
                          {msg.authorName}
                        </span>
                        <span className="font-mono text-xs text-neutral-600 dark:text-neutral-400">
                          {msg.author === 'operator'
                            ? isRu ? 'Оператор' : 'Operator'
                            : isRu ? 'Клиент' : 'Customer'}
                          {msg.aiAssisted ? ` · ${t.helpdesk.aiAssisted}` : ''}
                        </span>
                      </div>
                    </div>
                    <p
                      className={`text-[15px] leading-relaxed whitespace-pre-wrap max-w-[75ch] ${
                        msg.author === 'operator'
                          ? 'bg-paper-200/75 dark:bg-obsidian-900 px-4 py-3 text-neutral-950 dark:text-neutral-100'
                          : 'text-neutral-800 dark:text-neutral-200'
                      }`}
                    >
                      {msg.body}
                    </p>
                    {msg.citations && msg.citations.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-neutral-600 dark:text-neutral-400">
                        {msg.citations.map((c) => (
                          <span key={c.chunkId}>[{c.title}]</span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* HITL Draft composer */}
              <div className="pt-5 border-t border-paper-300 dark:border-obsidian-700/80 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <label htmlFor="hitl-draft-area" className="text-sm font-semibold text-neutral-950 dark:text-neutral-100">
                      {t.helpdesk.draftLabel}
                    </label>
                    {piiCount > 0 && (
                      <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
                        {piiCount} {t.helpdesk.piiNotice}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={generating || readOnly}
                    onClick={handleGenerateDraft}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[2px] border border-paper-300 bg-white px-3.5 text-[13px] font-medium text-neutral-900 transition-colors hover:border-neutral-900 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100 dark:hover:border-neutral-400 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
                    {generating
                      ? t.helpdesk.generating
                      : draft
                      ? t.helpdesk.regenerate
                      : t.helpdesk.generateDraft}
                  </button>
                </div>

                {generating && !draft ? (
                  <div className="bg-paper-200/70 dark:bg-obsidian-900 p-4">
                    <ShimmerBlock lines={3} />
                  </div>
                ) : (
                  <div className="relative">
                    <textarea
                      id="hitl-draft-area"
                      rows={5}
                      disabled={readOnly}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder={t.helpdesk.draftPlaceholder}
                      className="w-full rounded-[2px] border border-paper-300 bg-white p-3.5 text-[15px] leading-relaxed text-neutral-950 placeholder:text-neutral-500 disabled:opacity-60 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
                    />
                    {generating && (
                      <span className="stream-cursor absolute bottom-4 right-4" aria-hidden="true" />
                    )}
                  </div>
                )}

                {citations.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                      {t.helpdesk.citationsTitle}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-paper-300 dark:divide-obsidian-700/80 border-y border-paper-300 dark:border-obsidian-700/80">
                      {citations.map((c) => (
                        <div key={c.chunkId} className="py-2.5 sm:px-3 sm:first:pl-0 sm:last:pr-0 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-xs font-mono">
                            <span className="font-medium text-neutral-950 dark:text-neutral-100 truncate">
                              {c.title}
                            </span>
                            <span className="text-copper-700 dark:text-copper-400 shrink-0 tabular-nums">
                              {c.score.toFixed(2)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400 truncate">
                            {c.heading}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-neutral-600 dark:text-neutral-400">
                    {readOnly ? t.common.readOnlyHint : ''}
                  </span>
                  <button
                    type="button"
                    disabled={readOnly || sending || generating || !draft.trim()}
                    onClick={handleApproveSend}
                    className="inline-flex h-10 items-center gap-2 rounded-[2px] bg-copper-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-copper-700 disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                    {t.helpdesk.approveSend}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* New Ticket Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t.helpdesk.newModal.title}>
          <div className="fixed inset-0 bg-black/55 backdrop-blur-[1px]" onClick={() => setModalOpen(false)} />
          <motion.form
            onSubmit={handleCreateSubmit}
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-md rounded-[2px] border border-paper-300 bg-paper-50 p-6 shadow-2xl dark:border-obsidian-700 dark:bg-obsidian-900 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-paper-300 pb-3 dark:border-obsidian-700">
              <h2 className="font-display text-lg font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                {t.helpdesk.newModal.title}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={t.common.close}
                className="flex h-8 w-8 items-center justify-center rounded-[2px] text-neutral-600 hover:bg-paper-200 dark:text-neutral-400 dark:hover:bg-obsidian-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="tkt-subject" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                  {t.helpdesk.newModal.subject}
                </label>
                <input
                  id="tkt-subject"
                  required
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  className="w-full h-10 rounded-[2px] border border-paper-300 bg-white px-3 text-sm text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tkt-name" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                    {t.helpdesk.newModal.customerName}
                  </label>
                  <input
                    id="tkt-name"
                    value={newCustomer}
                    onChange={(e) => setNewCustomer(e.target.value)}
                    className="w-full h-10 rounded-[2px] border border-paper-300 bg-white px-3 text-sm text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="tkt-priority" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                    {t.helpdesk.newModal.priority}
                  </label>
                  <select
                    id="tkt-priority"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as TicketPriority)}
                    className="w-full h-10 rounded-[2px] border border-paper-300 bg-white px-2.5 text-sm text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                  >
                    <option value="low">{t.common.priority.low}</option>
                    <option value="normal">{t.common.priority.normal}</option>
                    <option value="high">{t.common.priority.high}</option>
                    <option value="urgent">{t.common.priority.urgent}</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="tkt-email" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                  {t.helpdesk.newModal.customerEmail}
                </label>
                <input
                  id="tkt-email"
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full h-10 rounded-[2px] border border-paper-300 bg-white px-3 text-sm text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="tkt-msg" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                  {t.helpdesk.newModal.message}
                </label>
                <textarea
                  id="tkt-msg"
                  required
                  rows={3}
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  className="w-full rounded-[2px] border border-paper-300 bg-white p-3 text-sm text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-9 px-4 text-[13px] font-medium rounded-[2px] border border-paper-300 bg-white text-neutral-900 hover:border-neutral-900 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                className="h-9 px-4 text-[13px] font-semibold rounded-[2px] bg-copper-600 text-white hover:bg-copper-700"
              >
                {t.helpdesk.newModal.create}
              </button>
            </div>
          </motion.form>
        </div>
      )}
    </div>
  );
}
