import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Plus, RefreshCw, Send, X } from 'lucide-react';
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
import { ShimmerBlock, SpotlightCard } from '../Primitives';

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

const STATUS_DOT: Record<TicketStatus, string> = {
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

  // New ticket form state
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
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
            {t.helpdesk.title}
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {t.helpdesk.subtitle}
          </p>
        </div>

        <button
          type="button"
          disabled={readOnly}
          onClick={() => setModalOpen(true)}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-copper-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-copper-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          {t.helpdesk.newTicket}
        </button>
      </div>

      {/* Split workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left queue */}
        <SpotlightCard className="lg:col-span-4 overflow-hidden">
          <div className="flex items-center gap-1 border-b border-neutral-200 p-2 dark:border-neutral-800 overflow-x-auto">
            {(['all', 'open', 'pending_review', 'resolved'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilter(st)}
                className={`relative px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  filter === st
                    ? 'text-neutral-950 dark:text-neutral-100'
                    : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                }`}
              >
                {filter === st && (
                  <motion.span
                    layoutId="ticket-filter-tab"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded bg-neutral-100 dark:bg-obsidian-800"
                  />
                )}
                <span className="relative z-10">
                  {st === 'all' ? t.common.all : t.common.ticketStatus[st]}
                </span>
              </button>
            ))}
          </div>

          <div className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80 max-h-[600px] overflow-y-auto">
            {filteredTickets.length === 0 ? (
              <p className="px-4 py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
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
                    className={`w-full text-left px-4 py-3.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-copper-500/60 ${
                      selected
                        ? 'bg-copper-50/70 dark:bg-copper-500/10'
                        : 'hover:bg-neutral-50 dark:hover:bg-obsidian-850/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                      <span>{ticket.code} · {ticket.channel}</span>
                      <span className={STATUS_DOT[ticket.status]}>
                        {t.common.ticketStatus[ticket.status]}
                      </span>
                    </div>
                    <div className="mt-1 text-[13px] font-medium text-neutral-900 dark:text-neutral-100 line-clamp-2">
                      {ticket.subject}
                    </div>
                    <div className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                      {ticket.customerName} · {t.common.priority[ticket.priority]}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </SpotlightCard>

        {/* Right detail + HITL draft composer */}
        <SpotlightCard className="lg:col-span-8 flex flex-col min-h-[540px]">
          {!activeTicket ? (
            <div className="flex flex-1 items-center justify-center p-10 text-sm text-neutral-500">
              {t.helpdesk.selectTicket}
            </div>
          ) : (
            <>
              {/* Ticket header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs font-mono text-neutral-500 dark:text-neutral-400">
                    <span>{activeTicket.code}</span>
                    <span>·</span>
                    <span>{activeTicket.customerEmail}</span>
                    <span>·</span>
                    <span className={STATUS_DOT[activeTicket.status]}>
                      {t.common.ticketStatus[activeTicket.status]}
                    </span>
                  </div>
                  <h2 className="text-base font-semibold text-neutral-950 dark:text-neutral-50">
                    {activeTicket.subject}
                  </h2>
                </div>

                {activeTicket.status === 'resolved' && !readOnly && (
                  <button
                    type="button"
                    onClick={() => onUpdateStatus(activeTicket.id, 'open')}
                    className="rounded-md border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-obsidian-800"
                  >
                    {t.helpdesk.markOpen}
                  </button>
                )}
              </div>

              {/* Message thread */}
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 border-b border-neutral-200 dark:border-neutral-800">
                {activeTicket.messages.map((msg) => (
                  <div key={msg.id} className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                        {msg.authorName}
                      </span>
                      <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                        {msg.author === 'operator' ? 'Operator' : 'Customer'}
                        {msg.aiAssisted ? ` · ${t.helpdesk.aiAssisted}` : ''}
                      </span>
                    </div>
                    <p
                      className={`text-sm leading-relaxed whitespace-pre-wrap rounded-md px-4 py-3 ${
                        msg.author === 'operator'
                          ? 'bg-neutral-100/90 text-neutral-900 dark:bg-obsidian-850 dark:text-neutral-100'
                          : 'bg-neutral-50 text-neutral-800 border border-neutral-200/80 dark:bg-obsidian-950/60 dark:border-neutral-800 dark:text-neutral-200'
                      }`}
                    >
                      {msg.body}
                    </p>
                    {msg.citations && msg.citations.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                        {msg.citations.map((c) => (
                          <span key={c.chunkId}>[{c.title}]</span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* HITL Draft composer */}
              <div className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <label htmlFor="hitl-draft-area" className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      {t.helpdesk.draftLabel}
                    </label>
                    {piiCount > 0 && (
                      <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                        {piiCount} {t.helpdesk.piiNotice}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={generating || readOnly}
                    onClick={handleGenerateDraft}
                    className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-xs font-medium text-neutral-800 transition-colors hover:border-copper-400 hover:text-copper-700 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-200 dark:hover:border-copper-500/60 dark:hover:text-copper-400 disabled:opacity-50"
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
                  <div className="rounded-md border border-neutral-200 dark:border-neutral-800 p-4">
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
                      className="w-full rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm leading-relaxed text-neutral-900 placeholder:text-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 disabled:opacity-60 dark:border-neutral-700/80 dark:bg-obsidian-850 dark:text-neutral-100"
                    />
                    {generating && (
                      <span className="stream-cursor absolute bottom-4 right-4" aria-hidden="true" />
                    )}
                  </div>
                )}

                {citations.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      {t.helpdesk.citationsTitle}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {citations.map((c) => (
                        <div
                          key={c.chunkId}
                          className="rounded border border-neutral-200/80 bg-neutral-50/70 px-3 py-2 dark:border-neutral-800 dark:bg-obsidian-850/60"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                              {c.title}
                            </span>
                            <span className="text-copper-700 dark:text-copper-400 shrink-0 tabular-nums">
                              {c.score.toFixed(2)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                            {c.heading}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {readOnly ? t.common.readOnlyHint : ''}
                  </span>
                  <button
                    type="button"
                    disabled={readOnly || sending || generating || !draft.trim()}
                    onClick={handleApproveSend}
                    className="inline-flex h-9 items-center gap-2 rounded-md bg-copper-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-copper-700 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {t.helpdesk.approveSend}
                  </button>
                </div>
              </div>
            </>
          )}
        </SpotlightCard>
      </div>

      {/* New Ticket Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t.helpdesk.newModal.title}>
          <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" onClick={() => setModalOpen(false)} />
          <motion.form
            onSubmit={handleCreateSubmit}
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-md rounded-lg border border-neutral-200 bg-white p-5 shadow-xl dark:border-neutral-800 dark:bg-obsidian-900 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-neutral-950 dark:text-neutral-50">
                {t.helpdesk.newModal.title}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={t.common.close}
                className="p-1 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="tkt-subject" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  {t.helpdesk.newModal.subject}
                </label>
                <input
                  id="tkt-subject"
                  required
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tkt-name" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    {t.helpdesk.newModal.customerName}
                  </label>
                  <input
                    id="tkt-name"
                    value={newCustomer}
                    onChange={(e) => setNewCustomer(e.target.value)}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="tkt-priority" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    {t.helpdesk.newModal.priority}
                  </label>
                  <select
                    id="tkt-priority"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as TicketPriority)}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                  >
                    <option value="low">{t.common.priority.low}</option>
                    <option value="normal">{t.common.priority.normal}</option>
                    <option value="high">{t.common.priority.high}</option>
                    <option value="urgent">{t.common.priority.urgent}</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="tkt-email" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  {t.helpdesk.newModal.customerEmail}
                </label>
                <input
                  id="tkt-email"
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="tkt-msg" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  {t.helpdesk.newModal.message}
                </label>
                <textarea
                  id="tkt-msg"
                  required
                  rows={3}
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  className="w-full rounded-md border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-md border border-neutral-200 text-neutral-700 dark:border-neutral-700 dark:text-neutral-300"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-md bg-copper-600 text-white hover:bg-copper-700"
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
