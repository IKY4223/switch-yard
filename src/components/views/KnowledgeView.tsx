import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Play, Plus, Search, Terminal, X } from 'lucide-react';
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
import { AnimatedNumber, ShimmerBlock } from '../Primitives';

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

  const [docModalOpen, setDocModalOpen] = useState(false);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState('Operations');
  const [docVisibility, setDocVisibility] = useState<DocVisibility>('internal');
  const [docContent, setDocContent] = useState('');

  const [runningEval, setRunningEval] = useState(false);
  const latestRun = evalRuns[0] ?? null;

  const [selectedTool, setSelectedTool] = useState(MCP_TOOLS[0].name);
  const [toolArgs, setToolArgs] = useState(
    JSON.stringify({ query: tenantId === 'tnt_acme' ? 'таможня инвойс' : 'webhooks', topK: 3 }, null, 2),
  );
  const [mcpResponse, setMcpResponse] = useState<McpCallResponse | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);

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

  useEffect(() => {
    if (!docModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDocModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docModalOpen]);

  const isRu = language === 'ru';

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

  const maxRrf = Math.max(0.001, ...searchResults.map((r) => r.rrfScore));

  return (
    <div className="space-y-0">
      {/* Header + typographic underline tabs */}
      <div className="flex flex-col gap-4 pb-0 border-b border-paper-300 dark:border-obsidian-700/90 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5 max-w-3xl pb-5">
          <h1 className="font-display text-[32px] sm:text-[36px] font-bold tracking-[-0.035em] leading-[1.08] text-neutral-950 dark:text-neutral-50">
            {t.knowledge.title}
          </h1>
          <p className="text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400 text-pretty">
            {t.knowledge.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-6 self-start sm:self-end shrink-0">
          {(['documents', 'evals', 'mcp'] as KnowledgeTab[]).map((id) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-pressed={active}
                className={`relative pb-3 text-[13px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'text-neutral-950 dark:text-white'
                    : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100'
                }`}
              >
                {t.knowledge.tabs[id]}
                {active && (
                  <motion.span
                    layoutId="kb-subtab-underline"
                    transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                    className="absolute inset-x-0 bottom-[-1px] h-[2px] bg-copper-600 dark:bg-copper-400"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: Documents & Hybrid Search */}
      {tab === 'documents' && (
        <div className="divide-y divide-paper-300 dark:divide-obsidian-700/90">
          {/* Hybrid search console */}
          <section className="py-6 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
                {t.knowledge.searchTitle}
              </h2>
              <span className="font-mono text-xs text-neutral-600 dark:text-neutral-400">
                {t.knowledge.roleScope}: {t.sidebar.roles[role]}
                {searchLatency !== null ? ` · ${searchLatency} ms` : ''}
              </span>
            </div>

            <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2">
              <div className="relative w-full sm:flex-1">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t.knowledge.searchPlaceholder}
                  className="w-full h-11 rounded-[2px] border border-paper-300 bg-white pl-9.5 pr-3.5 text-[15px] text-neutral-950 placeholder:text-neutral-500 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
                />
              </div>
              <button
                type="submit"
                disabled={searching || !query.trim()}
                className="inline-flex h-11 items-center justify-center rounded-[2px] bg-copper-600 px-5 text-sm font-semibold text-white hover:bg-copper-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {t.knowledge.searchBtn}
              </button>
            </form>

            {searching && <ShimmerBlock lines={3} />}

            {!searching && searchResults.length > 0 && (
              <div className="divide-y divide-paper-300/70 dark:divide-obsidian-800 border-t border-paper-300 dark:border-obsidian-700/80">
                {searchResults.map((hit, idx) => {
                  const pct = Math.min(100, Math.round((hit.rrfScore / maxRrf) * 100));
                  return (
                    <div key={hit.chunkId} className="py-3.5 grid grid-cols-1 lg:grid-cols-12 gap-3 items-baseline">
                      <div className="lg:col-span-8 space-y-1">
                        <div className="text-sm font-semibold text-neutral-950 dark:text-neutral-100">
                          <span className="font-mono text-neutral-500 dark:text-neutral-400 mr-2">0{idx + 1}.</span>
                          {hit.title}
                          <span className="font-normal text-neutral-600 dark:text-neutral-400"> · {hit.heading}</span>
                        </div>
                        <p className="text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
                          {hit.snippet}
                        </p>
                      </div>
                      <div className="lg:col-span-4 space-y-1.5">
                        <div className="flex items-center justify-between font-mono text-xs tabular-nums text-neutral-600 dark:text-neutral-400">
                          <span>{t.knowledge.scoreLexical} {hit.lexicalScore} · {t.knowledge.scoreVector} {hit.vectorScore}</span>
                          <span className="text-copper-700 dark:text-copper-400 font-semibold">
                            {t.knowledge.scoreRrf} {hit.rrfScore.toFixed(4)}
                          </span>
                        </div>
                        <div className="h-1 w-full bg-paper-200 dark:bg-obsidian-800">
                          <div className="h-full bg-copper-600 dark:bg-copper-400" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Documents corpus ledger */}
          <section className="py-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="font-mono text-[13px] tabular-nums text-neutral-600 dark:text-neutral-400">
                {documents.length} {isRu ? 'док.' : 'docs'} · {documents.reduce((acc, d) => acc + d.chunkCount, 0)} {t.knowledge.chunksLabel}
              </div>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => setDocModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[2px] border border-paper-300 bg-white px-3.5 text-[13px] font-medium text-neutral-900 hover:border-neutral-900 disabled:opacity-50 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
              >
                <Plus className="w-3.5 h-3.5" />
                {t.knowledge.addDoc}
              </button>
            </div>

            <div className="overflow-x-auto border-y border-paper-300 dark:border-obsidian-700/90">
              <table className="w-full text-left border-collapse min-w-[660px]">
                <thead>
                  <tr className="border-b border-paper-300 bg-paper-200/50 text-xs font-medium text-neutral-600 dark:border-obsidian-700/90 dark:bg-obsidian-900 dark:text-neutral-400">
                    <th className="py-3 pl-3 pr-3">{isRu ? 'Документ' : 'Document'}</th>
                    <th className="py-3 px-3">{isRu ? 'Категория' : 'Category'}</th>
                    <th className="py-3 px-3">{isRu ? 'Видимость' : 'Visibility'}</th>
                    <th className="py-3 px-3">{isRu ? 'Статус' : 'Status'}</th>
                    <th className="py-3 pl-3 pr-3 text-right">{isRu ? 'Чанки' : 'Chunks'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-paper-300/70 dark:divide-obsidian-800 text-[13px]">
                  {documents.map((doc) => (
                    <tr key={doc.id} className="hover:bg-paper-200/50 dark:hover:bg-obsidian-900 transition-colors">
                      <td className="py-3 pl-3 pr-3">
                        <div className="font-medium text-neutral-950 dark:text-neutral-100">{doc.title}</div>
                        <div className="font-mono text-xs text-neutral-600 dark:text-neutral-400">{doc.sourcePath}</div>
                      </td>
                      <td className="py-3 px-3 text-neutral-700 dark:text-neutral-300">{doc.category}</td>
                      <td className={`py-3 px-3 font-mono font-medium ${VISIBILITY_COLOR[doc.visibility]}`}>
                        {t.common.visibility[doc.visibility]}
                      </td>
                      <td className="py-3 px-3 font-mono text-neutral-700 dark:text-neutral-300">
                        {doc.status === 'indexed' ? (isRu ? 'проиндексирован' : 'indexed') : `${doc.status}…`}
                      </td>
                      <td className="py-3 pl-3 pr-3 text-right font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                        {doc.chunkCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Evals */}
      {tab === 'evals' && (
        <div className="py-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="font-mono text-[13px] tabular-nums text-neutral-600 dark:text-neutral-400">
              {latestRun
                ? isRu
                  ? `Прогон ${latestRun.id} · ${latestRun.passedCases}/${latestRun.totalCases} пройдено`
                  : `Run ${latestRun.id} · ${latestRun.passedCases}/${latestRun.totalCases} passed`
                : isRu
                ? 'Запусков Evals пока нет'
                : 'No eval runs yet'}
            </div>
            <button
              type="button"
              disabled={runningEval || readOnly}
              onClick={handleRunEvalClick}
              className="inline-flex h-10 items-center gap-2 rounded-[2px] bg-copper-600 px-4 text-sm font-semibold text-white hover:bg-copper-700 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {runningEval ? t.knowledge.evals.running : t.knowledge.evals.runBtn}
            </button>
          </div>

          {latestRun ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-paper-300 divide-y lg:divide-y-0 lg:divide-x divide-paper-300 dark:border-obsidian-700/90 dark:divide-obsidian-700/90">
                <div className="py-5 lg:pr-6">
                  <div className="text-[13px] font-medium text-neutral-600 dark:text-neutral-400">{t.knowledge.evals.precision}</div>
                  <div className="mt-2 font-display text-[34px] leading-none font-bold tracking-tight text-neutral-950 dark:text-neutral-50">
                    <AnimatedNumber value={latestRun.precisionAt3 * 100} decimals={0} suffix="%" />
                  </div>
                </div>
                <div className="py-5 lg:px-6">
                  <div className="text-[13px] font-medium text-neutral-600 dark:text-neutral-400">{t.knowledge.evals.citationAcc}</div>
                  <div className="mt-2 font-display text-[34px] leading-none font-bold tracking-tight text-emerald-700 dark:text-emerald-400">
                    <AnimatedNumber value={latestRun.citationAccuracy * 100} decimals={0} suffix="%" />
                  </div>
                </div>
                <div className="py-5 lg:px-6">
                  <div className="text-[13px] font-medium text-neutral-600 dark:text-neutral-400">{t.knowledge.evals.faithfulness}</div>
                  <div className="mt-2 font-display text-[34px] leading-none font-bold tracking-tight text-sky-700 dark:text-sky-400">
                    <AnimatedNumber value={latestRun.faithfulness * 100} decimals={0} suffix="%" />
                  </div>
                </div>
                <div className="py-5 lg:pl-6">
                  <div className="text-[13px] font-medium text-neutral-600 dark:text-neutral-400">{t.knowledge.evals.piiLeaks}</div>
                  <div className="mt-2 font-display text-[34px] leading-none font-bold tracking-tight text-neutral-950 dark:text-neutral-50">
                    <AnimatedNumber value={latestRun.piiLeaks} />
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border-b border-paper-300 dark:border-obsidian-700/90">
                <table className="w-full text-left border-collapse min-w-[680px]">
                  <thead>
                    <tr className="border-b border-paper-300 bg-paper-200/50 text-xs font-medium text-neutral-600 dark:border-obsidian-700/90 dark:bg-obsidian-900 dark:text-neutral-400">
                      <th className="py-3 pl-3 pr-3">{t.knowledge.evals.caseQuestion}</th>
                      <th className="py-3 px-3">{t.knowledge.evals.caseCategory}</th>
                      <th className="py-3 px-3">{t.knowledge.evals.caseResult}</th>
                      <th className="py-3 px-3 text-right">{isRu ? 'Достоверность' : 'Faithfulness'}</th>
                      <th className="py-3 pl-3 pr-3 text-right">{t.knowledge.evals.caseLatency}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-paper-300/70 dark:divide-obsidian-800 text-[13px]">
                    {latestRun.results.map((r) => (
                      <tr key={r.caseId}>
                        <td className="py-3 pl-3 pr-3">
                          <div className="text-neutral-950 dark:text-neutral-100">{r.question}</div>
                          <div className="mt-0.5 font-mono text-xs text-neutral-600 dark:text-neutral-400">
                            {r.topCitations.join(' · ')}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-neutral-600 dark:text-neutral-400">{r.category}</td>
                        <td className={`py-3 px-3 font-mono font-medium ${r.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                          {r.passed ? t.knowledge.evals.passed : t.knowledge.evals.failed}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-neutral-800 dark:text-neutral-200">
                          {(r.faithfulness * 100).toFixed(0)}%
                        </td>
                        <td className="py-3 pl-3 pr-3 text-right font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
                          {r.latencyMs} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="py-10 text-center text-sm text-neutral-600 dark:text-neutral-400 border-y border-paper-300 dark:border-obsidian-700/80">
              {t.knowledge.evals.runBtn}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MCP Server */}
      {tab === 'mcp' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-paper-300 dark:border-obsidian-700/90 lg:divide-x lg:divide-paper-300 dark:lg:divide-obsidian-700/90">
          <div className="lg:col-span-4 py-5 lg:pr-6 space-y-3">
            <div className="pb-2 border-b border-paper-300 dark:border-obsidian-700/80">
              <h2 className="font-display text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                {t.knowledge.mcp.toolsList}
              </h2>
              <p className="mt-0.5 font-mono text-xs text-neutral-600 dark:text-neutral-400">
                {t.knowledge.mcp.endpointHint}
              </p>
            </div>
            <div className="divide-y divide-paper-300/70 dark:divide-obsidian-800">
              {MCP_TOOLS.map((tool) => {
                const active = selectedTool === tool.name;
                return (
                  <button
                    key={tool.name}
                    type="button"
                    onClick={() => handleSelectMcpTool(tool.name)}
                    className={`w-full text-left px-3 py-3 transition-colors ${
                      active
                        ? 'bg-paper-200/80 dark:bg-obsidian-900'
                        : 'hover:bg-paper-200/40 dark:hover:bg-obsidian-900/50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-mono text-[13px] font-semibold text-neutral-950 dark:text-neutral-100">
                      {active && <ArrowRight className="w-3.5 h-3.5 text-copper-600 dark:text-copper-400 shrink-0" />}
                      {tool.name}
                    </div>
                    <p className="mt-1 text-[13px] text-neutral-600 dark:text-neutral-400">
                      {tool.description[language]}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-8 py-5 lg:pl-8 space-y-4 border-t lg:border-t-0 border-paper-300 dark:border-obsidian-700/90">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono text-sm font-semibold text-neutral-950 dark:text-neutral-100">
                <Terminal className="w-4 h-4 text-copper-600 dark:text-copper-400" />
                {selectedTool}
              </div>
              <button
                type="button"
                disabled={mcpLoading}
                onClick={handleInvokeMcp}
                className="inline-flex h-9 items-center gap-1.5 rounded-[2px] bg-copper-600 px-4 text-[13px] font-semibold text-white hover:bg-copper-700 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {t.knowledge.mcp.invokeBtn}
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="mcp-args" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
                {t.knowledge.mcp.paramsLabel}
              </label>
              <textarea
                id="mcp-args"
                rows={5}
                value={toolArgs}
                onChange={(e) => setToolArgs(e.target.value)}
                className="w-full rounded-[2px] border border-paper-300 bg-white p-3 font-mono text-[13px] text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium text-neutral-600 dark:text-neutral-400">
                <span>{t.knowledge.mcp.responseLabel}</span>
                {mcpResponse && (
                  <span className="font-mono tabular-nums">{mcpResponse.durationMs} ms</span>
                )}
              </div>
              <pre className="max-h-[300px] overflow-auto bg-paper-200/70 p-4 font-mono text-xs leading-relaxed text-neutral-900 dark:bg-obsidian-900 dark:text-neutral-200">
                {mcpResponse
                  ? JSON.stringify(mcpResponse, null, 2)
                  : isRu
                  ? 'Нажмите «Вызвать инструмент», чтобы выполнить JSON-RPC 2.0 запрос.'
                  : 'Click "Invoke tool" to inspect the JSON-RPC 2.0 response.'}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Add Document Modal */}
      {docModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t.knowledge.docModal.title}>
          <div className="fixed inset-0 bg-black/55 backdrop-blur-[1px]" onClick={() => setDocModalOpen(false)} />
          <motion.form
            onSubmit={handleDocSubmit}
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-lg rounded-[2px] border border-paper-300 bg-paper-50 p-6 shadow-2xl dark:border-obsidian-700 dark:bg-obsidian-900 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-paper-300 pb-3 dark:border-obsidian-700">
              <h2 className="font-display text-lg font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                {t.knowledge.docModal.title}
              </h2>
              <button
                type="button"
                onClick={() => setDocModalOpen(false)}
                aria-label={t.common.close}
                className="flex h-8 w-8 items-center justify-center rounded-[2px] text-neutral-600 hover:bg-paper-200 dark:text-neutral-400 dark:hover:bg-obsidian-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="doc-title" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                  {t.knowledge.docModal.docTitle}
                </label>
                <input
                  id="doc-title"
                  required
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  className="w-full h-10 rounded-[2px] border border-paper-300 bg-white px-3 text-sm text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="doc-cat" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                    {t.knowledge.docModal.category}
                  </label>
                  <input
                    id="doc-cat"
                    value={docCategory}
                    onChange={(e) => setDocCategory(e.target.value)}
                    className="w-full h-10 rounded-[2px] border border-paper-300 bg-white px-3 text-sm text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="doc-vis" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                    {t.knowledge.docModal.visibility}
                  </label>
                  <select
                    id="doc-vis"
                    value={docVisibility}
                    onChange={(e) => setDocVisibility(e.target.value as DocVisibility)}
                    className="w-full h-10 rounded-[2px] border border-paper-300 bg-white px-2.5 text-sm text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                  >
                    <option value="public">{t.common.visibility.public}</option>
                    <option value="internal">{t.common.visibility.internal}</option>
                    <option value="restricted">{t.common.visibility.restricted}</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="doc-content" className="block text-[13px] font-medium text-neutral-800 dark:text-neutral-200 mb-1">
                  {t.knowledge.docModal.content}
                </label>
                <textarea
                  id="doc-content"
                  required
                  rows={5}
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  placeholder={'## SLA\nResponse time is 2 hours...\n\n## Escalation\nContact on-call lead...'}
                  className="w-full rounded-[2px] border border-paper-300 bg-white p-3 font-mono text-[13px] text-neutral-950 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDocModalOpen(false)}
                className="h-9 px-4 text-[13px] font-medium rounded-[2px] border border-paper-300 bg-white text-neutral-900 hover:border-neutral-900 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                className="h-9 px-4 text-[13px] font-semibold rounded-[2px] bg-copper-600 text-white hover:bg-copper-700"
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
