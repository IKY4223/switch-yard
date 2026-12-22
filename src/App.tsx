import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Menu } from 'lucide-react';
import { translations } from './lib/i18n';
import { readJsonResponse } from './lib/stream';
import type {
  Citation,
  DocVisibility,
  EvalRun,
  GatewayConfig,
  GatewayLog,
  GatewayStats,
  GatewayTelemetryPoint,
  Language,
  NavSection,
  TenantStatePayload,
  Theme,
  Ticket,
  TicketPriority,
  TicketStatus,
  UserRole,
} from './lib/types';
import { Sidebar } from './components/Sidebar';
import { WaterfallDrawer } from './components/WaterfallDrawer';
import { GatewaySettingsDrawer } from './components/GatewaySettingsDrawer';
import { BrandMark, ShimmerBlock } from './components/Primitives';
import { GatewayView } from './components/views/GatewayView';
import { HelpdeskView } from './components/views/HelpdeskView';
import { KnowledgeView } from './components/views/KnowledgeView';
import { WidgetView } from './components/views/WidgetView';
import { ArchitectureView } from './components/views/ArchitectureView';

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem('switchyard-theme');
    return saved === 'light' || saved === 'dark' ? saved : 'dark';
  } catch {
    return 'dark';
  }
}

function getInitialLanguage(): Language {
  try {
    const saved = localStorage.getItem('switchyard-lang');
    return saved === 'en' || saved === 'ru' ? saved : 'ru';
  } catch {
    return 'ru';
  }
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [language, setLanguage] = useState<Language>(getInitialLanguage);
  const [activeNav, setActiveNav] = useState<NavSection>('gateway');
  const [activeTenantId, setActiveTenantId] = useState<string>('tnt_acme');
  const [role, setRole] = useState<UserRole>('owner');
  const [state, setState] = useState<TenantStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedLog, setSelectedLog] = useState<GatewayLog | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const t = translations[language];

  // Apply theme class to <html> with zero flicker
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(theme);
    root.style.colorScheme = theme;
    try {
      localStorage.setItem('switchyard-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language;
    try {
      localStorage.setItem('switchyard-lang', language);
    } catch {
      // ignore storage errors
    }
  }, [language]);

  const fetchState = useCallback(async (tenantId: string, silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/state?tenantId=${encodeURIComponent(tenantId)}`);
      const data = await readJsonResponse<TenantStatePayload>(res, '/api/state');
      setState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace state');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchState(activeTenantId);
  }, [activeTenantId, fetchState]);

  const handleUpdateConfig = async (patch: Partial<GatewayConfig>) => {
    const res = await fetch('/api/gateway/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = await readJsonResponse<{
        config: GatewayConfig;
        circuit?: { state: GatewayStats['circuitState']; consecutiveFailures: number };
      }>(res, '/api/gateway/config');
      setState((prev) =>
        prev
          ? {
              ...prev,
              config: data.config,
              stats: {
                ...prev.stats,
                circuitState: data.circuit?.state ?? prev.stats.circuitState,
                consecutiveFailures: data.circuit?.consecutiveFailures ?? prev.stats.consecutiveFailures,
              },
            }
          : prev,
      );
    }
  };

  const handleResetBreaker = async () => {
    const res = await fetch('/api/gateway/reset-breaker', { method: 'POST' });
    if (res.ok) {
      setState((prev) =>
        prev
          ? {
              ...prev,
              stats: {
                ...prev.stats,
                circuitState: 'closed',
                consecutiveFailures: 0,
              },
            }
          : prev,
      );
    }
  };

  const handleStreamComplete = (
    trace: GatewayLog,
    nextStats?: GatewayStats,
    nextTelemetry?: GatewayTelemetryPoint[],
  ) => {
    setState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        logs: [trace, ...prev.logs.filter((l) => l.id !== trace.id)],
        stats: nextStats ?? prev.stats,
        telemetry: nextTelemetry ?? prev.telemetry,
      };
    });
  };

  const handleCreateTicket = async (payload: {
    subject: string;
    customerName: string;
    customerEmail: string;
    message: string;
    priority: TicketPriority;
    channel?: 'email' | 'widget' | 'api';
  }): Promise<Ticket | null> => {
    const res = await fetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, tenantId: activeTenantId }),
    });
    if (!res.ok) return null;
    const data = await readJsonResponse<{ ticket: Ticket }>(res, '/api/tickets');
    const created = data.ticket;
    setState((prev) => (prev ? { ...prev, tickets: [created, ...prev.tickets] } : prev));
    return created;
  };

  const handleSendReply = async (
    ticketId: string,
    body: string,
    citations: Citation[],
    aiAssisted: boolean,
  ) => {
    const res = await fetch(`/api/tickets/${encodeURIComponent(ticketId)}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantId: activeTenantId,
        body,
        citations,
        aiAssisted,
        operatorName: t.sidebar.roles[role],
      }),
    });
    if (res.ok) {
      const data = await readJsonResponse<{ ticket: Ticket }>(res, '/api/tickets/reply');
      const updated = data.ticket;
      setState((prev) =>
        prev
          ? {
              ...prev,
              tickets: prev.tickets.map((tk) => (tk.id === updated.id ? updated : tk)),
            }
          : prev,
      );
    }
  };

  const handleUpdateTicketStatus = async (ticketId: string, status: TicketStatus) => {
    const res = await fetch(`/api/tickets/${encodeURIComponent(ticketId)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: activeTenantId, status }),
    });
    if (res.ok) {
      const data = await readJsonResponse<{ ticket: Ticket }>(res, '/api/tickets/status');
      const updated = data.ticket;
      setState((prev) =>
        prev
          ? {
              ...prev,
              tickets: prev.tickets.map((tk) => (tk.id === updated.id ? updated : tk)),
            }
          : prev,
      );
    }
  };

  const handleAddDocument = async (payload: {
    title: string;
    category: string;
    visibility: DocVisibility;
    content: string;
  }) => {
    const res = await fetch('/api/kb/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, tenantId: activeTenantId }),
    });
    if (res.ok) {
      const data = await readJsonResponse<{ document: TenantStatePayload['documents'][number] }>(
        res,
        '/api/kb/documents',
      );
      setState((prev) => (prev ? { ...prev, documents: [data.document, ...prev.documents] } : prev));
    }
  };

  const handleRunEval = async (): Promise<EvalRun | null> => {
    const res = await fetch('/api/evals/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: activeTenantId }),
    });
    if (!res.ok) return null;
    const data = await readJsonResponse<{ run: EvalRun }>(res, '/api/evals/run');
    const run = data.run;
    setState((prev) => (prev ? { ...prev, evalRuns: [run, ...prev.evalRuns] } : prev));
    return run;
  };

  const activeTenant = state?.tenants.find((item) => item.id === activeTenantId) ?? state?.tenants[0];
  const openTicketCount = state?.tickets.filter((tk) => tk.status !== 'resolved').length ?? 0;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex bg-[#f6f7f8] text-neutral-950 dark:bg-obsidian-950 dark:text-neutral-100">
        {state && (
          <Sidebar
            t={t}
            activeNav={activeNav}
            onSelectNav={setActiveNav}
            tenants={state.tenants}
            activeTenantId={activeTenantId}
            onSelectTenant={setActiveTenantId}
            role={role}
            onSelectRole={setRole}
            language={language}
            onSelectLanguage={setLanguage}
            theme={theme}
            onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            config={state.config}
            onOpenSettings={() => setSettingsOpen(true)}
            openTicketCount={openTicketCount}
            mobileOpen={mobileMenuOpen}
            onCloseMobile={() => setMobileMenuOpen(false)}
          />
        )}

        <div className="flex-1 min-w-0 flex flex-col">
          {/* Mobile top header */}
          <header className="lg:hidden sticky top-0 z-30 flex h-13 items-center justify-between gap-3 border-b border-neutral-200 bg-white/95 px-4 backdrop-blur-sm dark:border-neutral-800 dark:bg-obsidian-900/95">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation"
                className="p-1.5 rounded-md text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-obsidian-800"
              >
                <Menu className="w-4 h-4" />
              </button>
              <BrandMark className="w-4 h-4 text-copper-600 dark:text-copper-400" />
              <span className="text-sm font-semibold">Switchyard</span>
            </div>
            <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400 truncate">
              {t.nav[activeNav]}
            </span>
          </header>

          {/* Main content viewport */}
          <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {loading && !state ? (
              <div className="space-y-6 pt-4">
                <ShimmerBlock lines={2} />
                <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-obsidian-900">
                      <ShimmerBlock lines={2} />
                    </div>
                  ))}
                </div>
                <div className="rounded-lg border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-obsidian-900">
                  <ShimmerBlock lines={5} />
                </div>
              </div>
            ) : error ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 space-y-3">
                <p>{error}</p>
                <button
                  type="button"
                  onClick={() => fetchState(activeTenantId)}
                  className="rounded-md bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                >
                  {language === 'ru' ? 'Повторить' : 'Retry'}
                </button>
              </div>
            ) : state && activeTenant ? (
              <AnimatePresence mode="wait">
                <motion.div
                  key={`${activeNav}-${activeTenantId}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                >
                  {activeNav === 'gateway' && (
                    <GatewayView
                      t={t}
                      tenantId={activeTenantId}
                      language={language}
                      role={role}
                      theme={theme}
                      logs={state.logs}
                      stats={state.stats}
                      telemetry={state.telemetry}
                      config={state.config}
                      onUpdateConfig={handleUpdateConfig}
                      onResetBreaker={handleResetBreaker}
                      onSelectLog={setSelectedLog}
                      onStreamComplete={handleStreamComplete}
                    />
                  )}

                  {activeNav === 'helpdesk' && (
                    <HelpdeskView
                      t={t}
                      tenantId={activeTenantId}
                      language={language}
                      role={role}
                      tickets={state.tickets}
                      simulateFailure={state.config.simulateFailure}
                      onCreateTicket={handleCreateTicket}
                      onSendReply={handleSendReply}
                      onUpdateStatus={handleUpdateTicketStatus}
                      onGatewayTrace={handleStreamComplete}
                    />
                  )}

                  {activeNav === 'knowledge' && (
                    <KnowledgeView
                      t={t}
                      tenantId={activeTenantId}
                      language={language}
                      role={role}
                      documents={state.documents}
                      evalRuns={state.evalRuns}
                      onRefreshState={() => fetchState(activeTenantId, true)}
                      onAddDocument={handleAddDocument}
                      onRunEval={handleRunEval}
                    />
                  )}

                  {activeNav === 'widget' && (
                    <WidgetView
                      t={t}
                      tenant={activeTenant}
                      language={language}
                      simulateFailure={state.config.simulateFailure}
                      onGatewayTrace={handleStreamComplete}
                      onEscalateTicket={handleCreateTicket}
                    />
                  )}

                  {activeNav === 'architecture' && (
                    <ArchitectureView t={t} language={language} />
                  )}
                </motion.div>
              </AnimatePresence>
            ) : null}
          </main>
        </div>

        {/* Waterfall Inspector Drawer */}
        <WaterfallDrawer
          log={selectedLog}
          t={t}
          onClose={() => setSelectedLog(null)}
        />

        {/* Gateway Settings Drawer */}
        {state && (
          <GatewaySettingsDrawer
            open={settingsOpen}
            config={state.config}
            stats={state.stats}
            t={t}
            readOnly={role === 'viewer'}
            onClose={() => setSettingsOpen(false)}
            onSave={handleUpdateConfig}
          />
        )}
      </div>
    </MotionConfig>
  );
}
