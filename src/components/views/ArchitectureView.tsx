import React from 'react';
import type { Language } from '../../lib/types';
import type { Translations } from '../../lib/i18n';

interface ArchitectureViewProps {
  t: Translations;
  language: Language;
}

const RLS_SQL = `-- PostgreSQL schema split + Row-Level Security (RLS)
CREATE SCHEMA control; -- Owned by PHP / Laravel
CREATE SCHEMA gateway; -- Owned by Go Data Plane

ALTER TABLE control.kb_chunks ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON control.kb_chunks
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- Partitioned request logs for fast pruning and P95 analytics
CREATE TABLE gateway.request_logs (
  id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  trace_id text NOT NULL,
  status text NOT NULL,
  latency_ms integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
) PARTITION BY RANGE (created_at);`;

export function ArchitectureView({ t, language }: ArchitectureViewProps) {
  const isRu = language === 'ru';

  const layers = [
    {
      title: t.architecture.frontendLayer,
      meta: 'Next.js · TypeScript · Tailwind · Framer Motion',
      items: isRu
        ? [
            'Рабочее место оператора с потоковой генерацией черновиков (Human-in-the-loop).',
            'Отладчик гибридного поиска RAG, прогон Evals и JSON-RPC инспектор MCP.',
            'Дашборд наблюдаемости AI Gateway с Waterfall-панелью и двумя темами.',
          ]
        : [
            'Operator workspace with streaming Human-in-the-loop draft composer.',
            'Hybrid RAG search debugger, Evals runner, and MCP JSON-RPC inspector.',
            'AI Gateway observability dashboard with Waterfall drawer and dual themes.',
          ],
    },
    {
      title: t.architecture.controlPlane,
      meta: 'Laravel · Queues · Policies · Pest/PHPUnit',
      items: isRu
        ? [
            'Multi-tenancy, роли и права (Owner, Operator, Viewer) и управление тикетами.',
            'Очередь индексации документов: queued → chunking → embedding → indexed.',
            'Регулярные прогоны Evals и контроль точности цитирования.',
          ]
        : [
            'Multi-tenancy, RBAC policies (Owner, Operator, Viewer), and ticket lifecycle.',
            'Async document ingestion queue: queued → chunking → embedding → indexed.',
            'Regression Eval runs tracking groundedness and citation accuracy.',
          ],
    },
    {
      title: t.architecture.dataPlane,
      meta: 'Go · SSE · Circuit Breaker · MCP Server',
      items: isRu
        ? [
            'OpenAI-совместимый прокси (Groq / OpenRouter / offline mock) со стримингом SSE.',
            'Token Bucket лимиты, tenant-scoped кэш и маскирование PII до отправки в LLM.',
            'Circuit Breaker с автоматическим переключением и асинхронной записью логов.',
          ]
        : [
            'OpenAI-compatible proxy (Groq / OpenRouter / offline mock) with SSE streaming.',
            'Token-bucket rate limits, tenant-scoped cache, and pre-dispatch PII redaction.',
            'Circuit Breaker failover and non-blocking partitioned log flushing.',
          ],
    },
    {
      title: t.architecture.storageLayer,
      meta: 'pgvector · tsvector · RLS · Redis Streams',
      items: isRu
        ? [
            'Разделение схем control.* и gateway.* с изоляцией тенантов на уровне БД.',
            'Гибридное ранжирование Reciprocal Rank Fusion (косинус + полнотекстовый индекс).',
            'Партиционирование логов шлюза и хранение TTL-кэша / счётчиков лимитов в Redis.',
          ]
        : [
            'Separate control.* and gateway.* schemas enforced via PostgreSQL RLS policies.',
            'Hybrid Reciprocal Rank Fusion combining vector cosine and full-text search.',
            'Range-partitioned gateway logs alongside Redis rate-limit and cache keys.',
          ],
    },
  ];

  const deployRows = [
    { component: 'Frontend', local: 'Vite / Next.js (Docker)', cloud: 'Vercel (free tier)' },
    { component: 'Control Plane (PHP)', local: 'Laravel + Horizon (WSL2)', cloud: 'Render / Koyeb container' },
    { component: 'Data Plane (Go)', local: 'Go 1.23 + MCP stdio/HTTP', cloud: 'Render / Koyeb container' },
    { component: 'Database', local: 'PostgreSQL 16 + pgvector', cloud: 'Neon (pgvector serverless)' },
    { component: 'Cache / Queues', local: 'Redis 7', cloud: 'Upstash Redis' },
    { component: 'LLM Providers', local: 'Offline Mock (default)', cloud: 'Groq / OpenRouter free tier' },
  ];

  return (
    <div className="space-y-0">
      <div className="pb-6 border-b border-paper-300 dark:border-obsidian-700/90">
        <div className="space-y-1.5 max-w-3xl">
          <h1 className="font-display text-[32px] sm:text-[36px] font-bold tracking-[-0.035em] leading-[1.08] text-neutral-950 dark:text-neutral-50">
            {t.architecture.title}
          </h1>
          <p className="text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400 text-pretty">
            {t.architecture.subtitle}
          </p>
        </div>
      </div>

      {/* Swiss 2x2 architectural blueprint grid flush on the canvas */}
      <div className="grid grid-cols-1 md:grid-cols-2 border-b border-paper-300 dark:border-obsidian-700/90 divide-y md:divide-y-0 divide-paper-300 dark:divide-obsidian-700/90">
        {layers.map((layer, idx) => (
          <div
            key={layer.title}
            className={`py-6 space-y-3.5 ${
              idx % 2 === 1 ? 'md:pl-8 md:border-l md:border-paper-300 dark:md:border-obsidian-700/90' : 'md:pr-8'
            } ${idx >= 2 ? 'md:border-t md:border-paper-300 dark:md:border-obsidian-700/90' : ''}`}
          >
            <div className="flex items-start gap-4">
              <span className="font-display text-[26px] font-bold tabular-nums leading-none text-neutral-400 dark:text-neutral-600">
                0{idx + 1}
              </span>
              <div className="space-y-1">
                <h2 className="font-display text-[17px] font-semibold text-neutral-950 dark:text-neutral-50">
                  {layer.title}
                </h2>
                <p className="font-mono text-xs text-copper-700 dark:text-copper-400">
                  {layer.meta}
                </p>
              </div>
            </div>
            <ul className="space-y-2 pl-10 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
              {layer.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* Bottom 6 / 6 architectural split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-paper-300 dark:border-obsidian-700/90 lg:divide-x lg:divide-paper-300 dark:lg:divide-obsidian-700/90">
        <div className="lg:col-span-6 py-6 lg:pr-8 flex flex-col gap-3">
          <h2 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
            {t.architecture.rlsTitle}
          </h2>
          <pre className="flex-1 overflow-x-auto bg-paper-200/70 p-4 font-mono text-xs leading-relaxed text-neutral-900 dark:bg-obsidian-900 dark:text-neutral-200">
            {RLS_SQL}
          </pre>
        </div>

        <div className="lg:col-span-6 py-6 lg:pl-8 flex flex-col gap-3 border-t lg:border-t-0 border-paper-300 dark:border-obsidian-700/90">
          <h2 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
            {t.architecture.deployTitle}
          </h2>
          <div className="overflow-x-auto border-y border-paper-300 dark:border-obsidian-700/90">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-paper-300 bg-paper-200/50 text-xs font-medium text-neutral-600 dark:border-obsidian-700/90 dark:bg-obsidian-900 dark:text-neutral-400">
                  <th className="py-3 pl-3 pr-3">{isRu ? 'Слой' : 'Layer'}</th>
                  <th className="py-3 px-3">{isRu ? 'Локально (Win/WSL2)' : 'Local (Win/WSL2)'}</th>
                  <th className="py-3 pl-3 pr-3">{isRu ? 'Демо-облако' : 'Demo Cloud'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-paper-300/70 dark:divide-obsidian-800 text-[13px]">
                {deployRows.map((row) => (
                  <tr key={row.component}>
                    <td className="py-3 pl-3 pr-3 font-medium text-neutral-950 dark:text-neutral-100 whitespace-nowrap">
                      {row.component}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-neutral-700 dark:text-neutral-300">
                      {row.local}
                    </td>
                    <td className="py-3 pl-3 pr-3 font-mono text-xs text-neutral-700 dark:text-neutral-300">
                      {row.cloud}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
