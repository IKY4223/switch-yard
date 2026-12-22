import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Play, Plus, Search, Terminal, X } from 'lucide-react';
import { readJsonResponse } from '../../lib/stream';
import type {
  DocVisibility,
  EvalRun,
  KbDocument,
  KnowledgeTab,
  Language,
  McpCallResponse,
  UserRole,
} from '../../lib/types';
import type { Translations } from '../../lib/i18n';
import type { HybridSearchResult } from '../../lib/rag';
import { MCP_TOOLS } from '../../lib/seed';
import { AnimatedNumber, ShimmerBlock, SpotlightCard } from '../Primitives';

interface KnowledgeViewProps {
  t: Translations;
  tenantId: string;
  language: Language;
  role: UserRole;
  documents: KbDocument[];
  evalRuns: EvalRun[];
  onRefreshState: () => Promise<void>;
  onAddDocument: (payload: {
    title: string;
    category: string;
    visibility: DocVisibility;
    content: string;
  }) => Promise<void>;
  onRunEval: () => Promise<EvalRun | null>;
}

const VISIBILITY_COLOR: Record<DocVisibility, string> = {
  public: 'text-emerald-700 dark:text-emerald-400',
  internal: 'text-sky-700 dark:text-sky-400',
  restricted: 'text-copper-700 dark:text-copper-400',
};

export function KnowledgeView({
  t,
  tenantId,
  language,
  role,
  documents,
  evalRuns,
  onRefreshState,
  onAddDocument,
  onRunEval,
}: KnowledgeViewProps) {
  const readOnly = role === 'viewer';
  const [tab, setTab] = useState<KnowledgeTab>('documents');

  // Hybrid search state
  const [query, setQuery] = useState(
    tenantId === 'tnt_acme'
      ? 'компенсация за задержку и документы'
      : tenantId === 'tnt_nordic'
      ? 'refund fee void webhooks'
      : 'pgvector backups PITR',
  );
  const [searchResults, setSearchResults] = useState<HybridSearchResult[]>([]);
  const [searchLatency, setSearchLatency] = useState<number | null>(null);
  const [searching, setSearching] = useState(false);

  // Add document modal
  const [docModalOpen, setDocModalOpen] = useState(false);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState('Operations');
  const [docVisibility, setDocVisibility] = useState<DocVisibility>('internal');
  const [docContent, setDocContent] = useState('');

  // Evals state
  const [runningEval, setRunningEval] = useState(false);
  const latestRun = evalRuns[0] ?? null;

  // MCP state
  const [selectedTool, setSelectedTool] = useState(MCP_TOOLS[0].name);
  const [toolArgs, setToolArgs] = useState(
    JSON.stringify({ query: tenantId === 'tnt_acme' ? 'таможня инвойс' : 'webhooks', topK: 3 }, null, 2),
  );
  const [mcpResponse, setMcpResponse] = useState<McpCallResponse | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);

  // Poll briefly if any doc is still in queued/chunking/embedding state
  useEffect(() => {
    const hasPending = documents.some((d) => d.status !== 'indexed');
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      onRefreshState();
    }, 900);
    return () => window.clearInterval(timer);
  }, [documents, onRefreshState]);

  useEffect(() => {
    setSearchResults([]);
    setSearchLatency(null);
    setMcpResponse(null);
    setQuery(
      tenantId === 'tnt_acme'
        ? 'компенсация за задержку и документы'
        : tenantId === 'tnt_nordic'
        ? 'refund fee void webhooks'
        : 'pgvector backups PITR',
    );
  }, [tenantId]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      const res = await fetch('/api/kb/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, query, role, topK: 4 }),
      });
      if (res.ok) {
        const data = await readJsonResponse<{ results?: HybridSearchResult[]; latencyMs?: number }>(
          res,
          '/api/kb/search',
        );
        setSearchResults(data.results ?? []);
        setSearchLatency(data.latencyMs ?? null);
      }
    } catch {
      setSearchResults([]);
      setSearchLatency(null);
    } finally {
      setSearching(false);
    }
  };

  const handleDocSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || !docContent.trim()) return;
    await onAddDocument({
      title: docTitle.trim(),
      category: docCategory.trim() || 'General',
      visibility: docVisibility,
      content: docContent.trim(),
    });
    setDocModalOpen(false);
    setDocTitle('');
    setDocContent('');
  };

  const handleRunEvalClick = async () => {
    if (runningEval || readOnly) return;
    setRunningEval(true);
    try {
      await onRunEval();
    } finally {
      setRunningEval(false);
    }
  };

  const handleSelectMcpTool = (name: string) => {
    setSelectedTool(name);
    if (name === 'kb.search') {
      setToolArgs(JSON.stringify({ query: tenantId === 'tnt_acme' ? 'SLA доставка' : 'refund', topK: 2 }, null, 2));
    } else if (name === 'kb.get_document') {
      setToolArgs(JSON.stringify({ documentId: documents[0]?.id ?? '' }, null, 2));
    } else if (name === 'ticket.create') {
      setToolArgs(
        JSON.stringify(
          {
            subject: 'API latency question',
            customerEmail: 'ops@client.example',
            message: 'Checking webhook retry schedule from MCP agent.',
            priority: 'normal',
          },
          null,
          2,
        ),
      );
    } else {
      setToolArgs('{}');
    }
  };

  const handleInvokeMcp = async () => {
    setMcpLoading(true);
    try {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(toolArgs || '{}');
      } catch {
        setMcpResponse({
          jsonrpc: '2.0',
          id: 'client_err',
          durationMs: 0,
          tenantId,
          error: { code: -32700, message: 'Invalid JSON arguments' },
        });
        return;
      }
      const res = await fetch('/api/mcp/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, name: selectedTool, arguments: parsed, role }),
      });
      const data = await readJsonResponse<McpCallResponse>(res, '/api/mcp/call');
      setMcpResponse(data);
      if (selectedTool === 'ticket.create' && res.ok) {
        onRefreshState();
      }
    } catch (err) {
      setMcpResponse({
        jsonrpc: '2.0',
        id: 'client_err',
        durationMs: 0,
        tenantId,
        error: { code: -32603, message: err instanceof Error ? err.message : 'Request failed' },
      });
    } finally {
      setMcpLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1 max-w-2xl">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
            {t.knowledge.title}
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {t.knowledge.subtitle}
          </p>
        </div>

        {/* Sub-view tabs */}
        <div className="flex items-center gap-1 rounded-md bg-neutral-100 p-1 dark:bg-obsidian-850 self-start sm:self-auto">
          {(['documents', 'evals', 'mcp'] as KnowledgeTab[]).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`relative px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 ${
                tab === id
                  ? 'text-neutral-950 dark:text-neutral-50'
                  : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
              }`}
            >
              {tab === id && (
                <motion.span
                  layoutId="kb-subtab"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute inset-0 rounded bg-white shadow-xs dark:bg-obsidian-800"
                />
              )}
              <span className="relative z-10">{t.knowledge.tabs[id]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: Documents & Hybrid Search */}
      {tab === 'documents' && (
        <div className="space-y-5">
          <SpotlightCard className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                {t.knowledge.searchTitle}
              </h2>
              <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                {t.knowledge.roleScope}: {t.sidebar.roles[role]}
                {searchLatency !== null ? ` · ${searchLatency} ms` : ''}
              </span>
            </div>

            <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t.knowledge.searchPlaceholder}
                  className="w-full h-10 rounded-md border border-neutral-200 bg-neutral-50 pl-9 pr-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 dark:border-neutral-700/80 dark:bg-obsidian-850 dark:text-neutral-100"
                />
              </div>
              <button
                type="submit"
                disabled={searching || !query.trim()}
                className="inline-flex h-10 items-center justify-center rounded-md bg-copper-600 px-4 text-xs font-semibold text-white hover:bg-copper-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {t.knowledge.searchBtn}
              </button>
            </form>

            {searching && <ShimmerBlock lines={3} />}

            {!searching && searchResults.length > 0 && (
              <div className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80 pt-1">
                {searchResults.map((hit, idx) => (
                  <div key={hit.chunkId} className="py-3 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="text-xs font-semibold text-neutral-950 dark:text-neutral-100">
                        <span className="font-mono text-neutral-400 mr-2">#{idx + 1}</span>
                        {hit.title}
                        <span className="font-normal text-neutral-500"> · {hit.heading}</span>
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400 space-x-2">
                        <span>{t.knowledge.scoreLexical} {hit.lexicalScore}</span>
                        <span>{t.knowledge.scoreVector} {hit.vectorScore}</span>
                        <span className="text-copper-700 dark:text-copper-400 font-semibold">
                          {t.knowledge.scoreRrf} {hit.rrfScore.toFixed(4)}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {hit.snippet}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </SpotlightCard>

          {/* Documents list */}
          <SpotlightCard className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-neutral-200 px-5 py-3.5 dark:border-neutral-800">
              <div className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
                {documents.length} docs · {documents.reduce((acc, d) => acc + d.chunkCount, 0)} {t.knowledge.chunksLabel}
              </div>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => setDocModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:border-copper-400 hover:text-copper-700 disabled:opacity-50 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-200 dark:hover:border-copper-500/60"
              >
                <Plus className="w-3.5 h-3.5" />
                {t.knowledge.addDoc}
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[660px]">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50/70 text-[11px] font-medium text-neutral-500 dark:border-neutral-800 dark:bg-obsidian-850/60 dark:text-neutral-400">
                    <th className="py-2.5 pl-5 pr-3">Document</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Visibility</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 pl-3 pr-5 text-right">Chunks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80 text-xs">
                  {documents.map((doc) => (
                    <tr key={doc.id} className="hover:bg-neutral-50 dark:hover:bg-obsidian-850/70">
                      <td className="py-3 pl-5 pr-3">
                        <div className="font-medium text-neutral-900 dark:text-neutral-100">{doc.title}</div>
                        <div className="font-mono text-[11px] text-neutral-500">{doc.sourcePath}</div>
                      </td>
                      <td className="py-3 px-3 text-neutral-600 dark:text-neutral-300">{doc.category}</td>
                      <td className={`py-3 px-3 font-mono font-medium ${VISIBILITY_COLOR[doc.visibility]}`}>
                        {t.common.visibility[doc.visibility]}
                      </td>
                      <td className="py-3 px-3 font-mono text-neutral-600 dark:text-neutral-300">
                        {doc.status === 'indexed' ? 'indexed' : `${doc.status}…`}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right font-mono tabular-nums text-neutral-700 dark:text-neutral-300">
                        {doc.chunkCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SpotlightCard>
        </div>
      )}

      {/* TAB 2: Evals */}
      {tab === 'evals' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
              {latestRun
                ? `Run ${latestRun.id} · ${latestRun.passedCases}/${latestRun.totalCases} passed`
                : 'No eval runs yet'}
            </div>
            <button
              type="button"
              disabled={runningEval || readOnly}
              onClick={handleRunEvalClick}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-copper-600 px-4 text-xs font-semibold text-white hover:bg-copper-700 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {runningEval ? t.knowledge.evals.running : t.knowledge.evals.runBtn}
            </button>
          </div>

          {latestRun ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <SpotlightCard className="p-4">
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{t.knowledge.evals.precision}</div>
                  <div className="mt-1.5 text-xl font-semibold text-neutral-950 dark:text-neutral-50">
                    <AnimatedNumber value={latestRun.precisionAt3 * 100} decimals={0} suffix="%" />
                  </div>
                </SpotlightCard>
                <SpotlightCard className="p-4">
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{t.knowledge.evals.citationAcc}</div>
                  <div className="mt-1.5 text-xl font-semibold text-emerald-700 dark:text-emerald-400">
                    <AnimatedNumber value={latestRun.citationAccuracy * 100} decimals={0} suffix="%" />
                  </div>
                </SpotlightCard>
                <SpotlightCard className="p-4">
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{t.knowledge.evals.faithfulness}</div>
                  <div className="mt-1.5 text-xl font-semibold text-sky-700 dark:text-sky-400">
                    <AnimatedNumber value={latestRun.faithfulness * 100} decimals={0} suffix="%" />
                  </div>
                </SpotlightCard>
                <SpotlightCard className="p-4">
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{t.knowledge.evals.piiLeaks}</div>
                  <div className="mt-1.5 text-xl font-semibold text-neutral-950 dark:text-neutral-50">
                    <AnimatedNumber value={latestRun.piiLeaks} />
                  </div>
                </SpotlightCard>
              </div>

              <SpotlightCard className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[680px]">
                    <thead>
                      <tr className="border-b border-neutral-200 bg-neutral-50/70 text-[11px] font-medium text-neutral-500 dark:border-neutral-800 dark:bg-obsidian-850/60 dark:text-neutral-400">
                        <th className="py-2.5 pl-5 pr-3">{t.knowledge.evals.caseQuestion}</th>
                        <th className="py-2.5 px-3">{t.knowledge.evals.caseCategory}</th>
                        <th className="py-2.5 px-3">{t.knowledge.evals.caseResult}</th>
                        <th className="py-2.5 px-3 text-right">Faithfulness</th>
                        <th className="py-2.5 pl-3 pr-5 text-right">{t.knowledge.evals.caseLatency}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80 text-xs">
                      {latestRun.results.map((r) => (
                        <tr key={r.caseId}>
                          <td className="py-3 pl-5 pr-3">
                            <div className="text-neutral-900 dark:text-neutral-100">{r.question}</div>
                            <div className="mt-0.5 font-mono text-[11px] text-neutral-500">
                              {r.topCitations.join(' · ')}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono text-neutral-600 dark:text-neutral-400">{r.category}</td>
                          <td className={`py-3 px-3 font-mono font-medium ${r.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                            {r.passed ? t.knowledge.evals.passed : t.knowledge.evals.failed}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-neutral-700 dark:text-neutral-300">
                            {(r.faithfulness * 100).toFixed(0)}%
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
                            {r.latencyMs} ms
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SpotlightCard>
            </>
          ) : (
            <SpotlightCard className="p-8 text-center text-sm text-neutral-500 dark:text-neutral-400">
              {t.knowledge.evals.runBtn}
            </SpotlightCard>
          )}
        </div>
      )}

      {/* TAB 3: MCP Server */}
      {tab === 'mcp' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <SpotlightCard className="lg:col-span-4 overflow-hidden">
            <div className="border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
              <h2 className="text-xs font-semibold text-neutral-950 dark:text-neutral-50">
                {t.knowledge.mcp.toolsList}
              </h2>
              <p className="mt-0.5 font-mono text-[11px] text-neutral-500">
                {t.knowledge.mcp.endpointHint}
              </p>
            </div>
            <div className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80">
              {MCP_TOOLS.map((tool) => {
                const active = selectedTool === tool.name;
                return (
                  <button
                    key={tool.name}
                    type="button"
                    onClick={() => handleSelectMcpTool(tool.name)}
                    className={`w-full text-left px-4 py-3 transition-colors ${
                      active
                        ? 'bg-copper-50/70 dark:bg-copper-500/10'
                        : 'hover:bg-neutral-50 dark:hover:bg-obsidian-850/70'
                    }`}
                  >
                    <div className="font-mono text-xs font-semibold text-neutral-950 dark:text-neutral-100">
                      {tool.name}
                    </div>
                    <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                      {tool.description[language]}
                    </p>
                  </button>
                );
              })}
            </div>
          </SpotlightCard>

          <SpotlightCard className="lg:col-span-8 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono text-xs font-semibold text-neutral-950 dark:text-neutral-100">
                <Terminal className="w-4 h-4 text-copper-600 dark:text-copper-400" />
                {selectedTool}
              </div>
              <button
                type="button"
                disabled={mcpLoading}
                onClick={handleInvokeMcp}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-copper-600 px-3.5 text-xs font-semibold text-white hover:bg-copper-700 disabled:opacity-50"
              >
                <Play className="w-3 h-3" />
                {t.knowledge.mcp.invokeBtn}
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="mcp-args" className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                {t.knowledge.mcp.paramsLabel}
              </label>
              <textarea
                id="mcp-args"
                rows={5}
                value={toolArgs}
                onChange={(e) => setToolArgs(e.target.value)}
                className="w-full rounded-md border border-neutral-200 bg-neutral-50 p-3 font-mono text-xs text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                <span>{t.knowledge.mcp.responseLabel}</span>
                {mcpResponse && (
                  <span className="font-mono tabular-nums">{mcpResponse.durationMs} ms</span>
                )}
              </div>
              <pre className="max-h-[300px] overflow-auto rounded-md border border-neutral-200 bg-neutral-50 p-3 font-mono text-[11px] leading-relaxed text-neutral-800 dark:border-neutral-800 dark:bg-obsidian-950 dark:text-neutral-200">
                {mcpResponse
                  ? JSON.stringify(mcpResponse, null, 2)
                  : '// Click "Invoke tool" to execute JSON-RPC 2.0 call'}
              </pre>
            </div>
          </SpotlightCard>
        </div>
      )}

      {/* Add Document Modal */}
      {docModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t.knowledge.docModal.title}>
          <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" onClick={() => setDocModalOpen(false)} />
          <motion.form
            onSubmit={handleDocSubmit}
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="relative z-10 w-full max-w-lg rounded-lg border border-neutral-200 bg-white p-5 shadow-xl dark:border-neutral-800 dark:bg-obsidian-900 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-neutral-950 dark:text-neutral-50">
                {t.knowledge.docModal.title}
              </h2>
              <button type="button" onClick={() => setDocModalOpen(false)} aria-label={t.common.close}>
                <X className="w-4 h-4 text-neutral-500" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="doc-title" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  {t.knowledge.docModal.docTitle}
                </label>
                <input
                  id="doc-title"
                  required
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="doc-cat" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    {t.knowledge.docModal.category}
                  </label>
                  <input
                    id="doc-cat"
                    value={docCategory}
                    onChange={(e) => setDocCategory(e.target.value)}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="doc-vis" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    {t.knowledge.docModal.visibility}
                  </label>
                  <select
                    id="doc-vis"
                    value={docVisibility}
                    onChange={(e) => setDocVisibility(e.target.value as DocVisibility)}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                  >
                    <option value="public">{t.common.visibility.public}</option>
                    <option value="internal">{t.common.visibility.internal}</option>
                    <option value="restricted">{t.common.visibility.restricted}</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="doc-content" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  {t.knowledge.docModal.content}
                </label>
                <textarea
                  id="doc-content"
                  required
                  rows={5}
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  placeholder={'## SLA\nResponse time is 2 hours...\n\n## Escalation\nContact on-call lead...'}
                  className="w-full rounded-md border border-neutral-200 bg-neutral-50 p-3 font-mono text-xs text-neutral-900 dark:border-neutral-700 dark:bg-obsidian-850 dark:text-neutral-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDocModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-md border border-neutral-200 text-neutral-700 dark:border-neutral-700 dark:text-neutral-300"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-md bg-copper-600 text-white hover:bg-copper-700"
              >
                {t.knowledge.docModal.upload}
              </button>
            </div>
          </motion.form>
        </div>
      )}
    </div>
  );
}
