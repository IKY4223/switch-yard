import React from 'react';
import type { Language } from '../../lib/types';
import type { Translations } from '../../lib/i18n';
import { SpotlightCard } from '../Primitives';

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
    <div className="space-y-6">
      <div className="space-y-1 max-w-2xl">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
          {t.architecture.title}
        </h1>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {t.architecture.subtitle}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {layers.map((layer) => (
          <SpotlightCard key={layer.title} className="p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                {layer.title}
              </h2>
              <p className="mt-0.5 font-mono text-[11px] text-copper-700 dark:text-copper-400">
                {layer.meta}
              </p>
            </div>
            <ul className="space-y-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
              {layer.items.map((item) => (
                <li key={item}>— {item}</li>
              ))}
            </ul>
          </SpotlightCard>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <SpotlightCard className="lg:col-span-6 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
            {t.architecture.rlsTitle}
          </h2>
          <pre className="overflow-x-auto rounded-md border border-neutral-200 bg-neutral-50 p-3.5 font-mono text-[11px] leading-relaxed text-neutral-800 dark:border-neutral-800 dark:bg-obsidian-950 dark:text-neutral-200">
            {RLS_SQL}
          </pre>
        </SpotlightCard>

        <SpotlightCard className="lg:col-span-6 overflow-hidden">
          <div className="border-b border-neutral-200 px-5 py-3.5 dark:border-neutral-800">
            <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
              {t.architecture.deployTitle}
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50/70 text-[11px] font-medium text-neutral-500 dark:border-neutral-800 dark:bg-obsidian-850/60 dark:text-neutral-400">
                  <th className="py-2.5 pl-5 pr-3">Layer</th>
                  <th className="py-2.5 px-3">Local (Win/WSL2)</th>
                  <th className="py-2.5 pl-3 pr-5">Demo Cloud</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80 text-xs">
                {deployRows.map((row) => (
                  <tr key={row.component}>
                    <td className="py-2.5 pl-5 pr-3 font-medium text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                      {row.component}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                      {row.local}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                      {row.cloud}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
}
