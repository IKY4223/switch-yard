import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import {
  CircuitBreaker,
  TenantRateLimiter,
  buildCacheKey,
  buildWaterfallSpans,
  estimateCostUsd,
} from './src/lib/gateway.ts';
import { maskPii } from './src/lib/pii.ts';
import { chunkDocument, hybridSearchRRF } from './src/lib/rag.ts';
import {
  DEFAULT_GATEWAY_CONFIG,
  MCP_TOOLS,
  SEED_CHUNKS,
  SEED_DOCUMENTS,
  SEED_EVAL_CASES,
  SEED_EVAL_RUNS,
  SEED_TENANTS,
  SEED_TICKETS,
  buildSeedLogs,
} from './src/lib/seed.ts';
import type {
  Citation,
  DocVisibility,
  EvalCaseResult,
  EvalRun,
  GatewayConfig,
  GatewayLog,
  GatewayStats,
  GatewayTelemetryPoint,
  KbChunk,
  KbDocument,
  Language,
  ProviderId,
  Ticket,
  TicketPriority,
  UserRole,
} from './src/lib/types.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

// In-memory store representing tenant-isolated Control Plane + Data Plane state
const tenants = [...SEED_TENANTS];
let tickets: Ticket[] = structuredClone(SEED_TICKETS);
let documents: KbDocument[] = structuredClone(SEED_DOCUMENTS);
let chunks: KbChunk[] = structuredClone(SEED_CHUNKS);
const evalCases = structuredClone(SEED_EVAL_CASES);
let evalRuns: EvalRun[] = structuredClone(SEED_EVAL_RUNS);
let logs: GatewayLog[] = buildSeedLogs();
let config: GatewayConfig = {
  ...DEFAULT_GATEWAY_CONFIG,
  mode: process.env.GATEWAY_MODE === 'live' ? 'live' : 'mock',
};

const breaker = new CircuitBreaker(config.failureThreshold, config.resetTimeoutSec * 1000);
const rateLimiter = new TenantRateLimiter();

interface CacheEntry {
  text: string;
  citations: Citation[];
  expiresAt: number;
}
const responseCache = new Map<string, CacheEntry>();

function validTenant(tenantId: string | undefined) {
  return tenants.find((t) => t.id === tenantId) ?? tenants[0];
}

function makeTelemetry(tenantLogs: GatewayLog[]): GatewayTelemetryPoint[] {
  const baseBuckets = [
    { bucket: '00:00', requests: 14, p50Ms: 142, p95Ms: 288, costUsd: 0.0021, fallbacks: 0, cacheHits: 4 },
    { bucket: '04:00', requests: 19, p50Ms: 138, p95Ms: 271, costUsd: 0.0028, fallbacks: 1, cacheHits: 6 },
    { bucket: '08:00', requests: 34, p50Ms: 155, p95Ms: 318, costUsd: 0.0049, fallbacks: 1, cacheHits: 11 },
    { bucket: '12:00', requests: 46, p50Ms: 162, p95Ms: 345, costUsd: 0.0067, fallbacks: 2, cacheHits: 16 },
    { bucket: '16:00', requests: 39, p50Ms: 148, p95Ms: 298, costUsd: 0.0054, fallbacks: 0, cacheHits: 14 },
  ];

  const lat = tenantLogs.filter((l) => l.latencyMs > 0).map((l) => l.latencyMs).sort((a, b) => a - b);
  const p50 = lat.length ? lat[Math.floor(lat.length * 0.5)] : 140;
  const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : 280;
  const recentCost = tenantLogs.reduce((acc, l) => acc + l.costUsd, 0);
  const recentFallbacks = tenantLogs.filter((l) => l.status === 'fallback').length;
  const recentCacheHits = tenantLogs.filter((l) => l.cacheHit).length;

  return [
    ...baseBuckets,
    {
      bucket: 'Now',
      requests: Math.max(12, tenantLogs.length * 3),
      p50Ms: p50,
      p95Ms: p95,
      costUsd: Number((recentCost + 0.0018).toFixed(4)),
      fallbacks: recentFallbacks,
      cacheHits: recentCacheHits,
    },
  ];
}

function computeStats(tenantId: string, tenantLogs: GatewayLog[]): GatewayStats {
  const total = tenantLogs.length;
  const cacheHits = tenantLogs.filter((l) => l.cacheHit).length;
  const fallbacks = tenantLogs.filter((l) => l.status === 'fallback').length;
  const errors = tenantLogs.filter((l) => l.status === 'error').length;
  const latencies = tenantLogs.filter((l) => l.latencyMs > 0).map((l) => l.latencyMs).sort((a, b) => a - b);
  const avgLatency = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
  const p95Latency = latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] : 0;
  const totalCostUsd = Number(tenantLogs.reduce((sum, l) => sum + l.costUsd, 0).toFixed(5));
  const piiEvents = tenantLogs.reduce((sum, l) => sum + l.piiMasked, 0);
  const snap = breaker.snapshot();
  const tenant = validTenant(tenantId);

  return {
    totalRequests: total,
    cacheHitRate: total ? Number((cacheHits / total).toFixed(3)) : 0,
    fallbackRate: total ? Number((fallbacks / total).toFixed(3)) : 0,
    errorRate: total ? Number((errors / total).toFixed(3)) : 0,
    avgLatencyMs: avgLatency,
    p95LatencyMs: p95Latency,
    totalCostUsd,
    piiEvents,
    circuitState: snap.state,
    consecutiveFailures: snap.consecutiveFailures,
    rateLimitRemaining: rateLimiter.peek(tenantId, Math.min(config.rateLimitRpm, tenant.rpmLimit)),
    liveKeysConfigured: {
      groq: Boolean(process.env.GROQ_API_KEY),
      openrouter: Boolean(process.env.OPENROUTER_API_KEY),
    },
  };
}

function synthesizeGroundedReply(prompt: string, citations: Citation[], language: Language, route: GatewayLog['route']): string {
  const isRu = language === 'ru' || /[а-яё]/i.test(prompt);
  if (citations.length === 0) {
    return isRu
      ? 'По базе знаний активного тенанта точных регламентов не найдено. Рекомендую уточнить номер заказа/запроса или передать обращение старшему специалисту.'
      : 'No matching policy was found in the active tenant knowledge base. Please request the order or trace ID, or escalate to a senior specialist.';
  }

  const top = citations[0];
  const second = citations[1];

  if (route === '/v1/helpdesk/draft') {
    if (isRu) {
      return [
        'Здравствуйте!',
        '',
        `Проверил информацию по разделу «${top.title} — ${top.heading}»:`,
        top.snippet,
        second ? `\nДополнительно из «${second.title}»:\n${second.snippet}` : '',
        '',
        'Если потребуются детали или подтверждение по вашему аккаунту, ответьте на это письмо — я оперативно помогу.',
      ].filter(Boolean).join('\n');
    }
    return [
      'Hello,',
      '',
      `Based on "${top.title} — ${top.heading}":`,
      top.snippet,
      second ? `\nAdditionally, from "${second.title}":\n${second.snippet}` : '',
      '',
      'Please reply with any relevant reference ID if you would like us to proceed right away.',
    ].filter(Boolean).join('\n');
  }

  if (isRu) {
    return `По документу «${top.title}» (${top.heading}): ${top.snippet}${second ? ` Также см. «${second.title}»: ${second.snippet}` : ''}`;
  }
  return `According to "${top.title}" (${top.heading}): ${top.snippet}${second ? ` See also "${second.title}": ${second.snippet}` : ''}`;
}

async function tryLiveOpenAiCompatible(
  provider: 'groq' | 'openrouter',
  systemPrompt: string,
  userPrompt: string,
  onDelta: (chunk: string) => void,
): Promise<{ ok: boolean; text: string; model: string; error?: string }> {
  const isGroq = provider === 'groq';
  const apiKey = isGroq ? process.env.GROQ_API_KEY : process.env.OPENROUTER_API_KEY;
  const endpoint = isGroq
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : 'https://openrouter.ai/api/v1/chat/completions';
  const model = isGroq
    ? (process.env.GROQ_MODEL || 'llama-3.3-70b-versatile')
    : (process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free');

  if (!apiKey) {
    return { ok: false, text: '', model, error: `${provider.toUpperCase()} API key not configured` };
  }

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!response.ok || !response.body) {
      return { ok: false, text: '', model, error: `HTTP ${response.status} from ${provider}` };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let collected = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const token = parsed?.choices?.[0]?.delta?.content;
          if (typeof token === 'string' && token.length > 0) {
            collected += token;
            onDelta(token);
          }
        } catch {
          // Ignore malformed stream keepalives
        }
      }
    }

    return { ok: true, text: collected, model };
  } catch (err) {
    return { ok: false, text: '', model, error: err instanceof Error ? err.message : 'Upstream request failed' };
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shortTraceId() {
  return `tr_${crypto.randomBytes(4).toString('hex')}`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'switchyard', mode: config.mode });
  });

  app.get('/api/state', (req: Request, res: Response) => {
    const tenant = validTenant(typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined);
    const tenantTickets = tickets.filter((t) => t.tenantId === tenant.id);
    const tenantDocs = documents.filter((d) => d.tenantId === tenant.id);
    const tenantLogs = logs.filter((l) => l.tenantId === tenant.id);
    const tenantEvalRuns = evalRuns.filter((r) => r.tenantId === tenant.id);
    const tenantEvalCases = evalCases.filter((c) => c.tenantId === tenant.id);

    res.json({
      tenants,
      activeTenantId: tenant.id,
      tickets: tenantTickets,
      documents: tenantDocs,
      evalRuns: tenantEvalRuns,
      evalCases: tenantEvalCases,
      logs: tenantLogs,
      stats: computeStats(tenant.id, tenantLogs),
      telemetry: makeTelemetry(tenantLogs),
      config,
    });
  });

  app.post('/api/gateway/config', (req: Request, res: Response) => {
    const body = req.body as Partial<GatewayConfig>;
    config = {
      ...config,
      mode: body.mode === 'live' ? 'live' : body.mode === 'mock' ? 'mock' : config.mode,
      primaryProvider: body.primaryProvider === 'openrouter' ? 'openrouter' : body.primaryProvider === 'groq' ? 'groq' : config.primaryProvider,
      fallbackProvider: body.fallbackProvider === 'groq' ? 'groq' : body.fallbackProvider === 'openrouter' ? 'openrouter' : config.fallbackProvider,
      simulateFailure: typeof body.simulateFailure === 'boolean' ? body.simulateFailure : config.simulateFailure,
      piiMaskingEnabled: typeof body.piiMaskingEnabled === 'boolean' ? body.piiMaskingEnabled : config.piiMaskingEnabled,
      cacheEnabled: typeof body.cacheEnabled === 'boolean' ? body.cacheEnabled : config.cacheEnabled,
      cacheTtlSec: typeof body.cacheTtlSec === 'number' ? Math.max(30, Math.min(3600, body.cacheTtlSec)) : config.cacheTtlSec,
      failureThreshold: typeof body.failureThreshold === 'number' ? Math.max(1, Math.min(10, body.failureThreshold)) : config.failureThreshold,
      rateLimitRpm: typeof body.rateLimitRpm === 'number' ? Math.max(5, Math.min(600, body.rateLimitRpm)) : config.rateLimitRpm,
    };
    breaker.configure(config.failureThreshold, config.resetTimeoutSec * 1000);
    if (!config.simulateFailure) {
      responseCache.clear();
    }
    res.json({ config, circuit: breaker.snapshot() });
  });

  app.post('/api/gateway/reset-breaker', (_req: Request, res: Response) => {
    breaker.reset();
    res.json({ circuit: breaker.snapshot() });
  });

  app.post('/api/kb/search', (req: Request, res: Response) => {
    const tenant = validTenant(req.body?.tenantId);
    const query = String(req.body?.query ?? '').trim();
    const role = (req.body?.role ?? 'operator') as UserRole | 'public';
    const topK = Number(req.body?.topK ?? 4);
    const started = Date.now();
    const results = hybridSearchRRF(documents, chunks, {
      tenantId: tenant.id,
      query,
      role,
      topK: Math.min(10, Math.max(1, topK)),
    });
    res.json({
      tenantId: tenant.id,
      role,
      query,
      latencyMs: Math.max(4, Date.now() - started),
      results,
    });
  });

  app.post('/api/kb/documents', (req: Request, res: Response) => {
    const tenant = validTenant(req.body?.tenantId);
    const title = String(req.body?.title ?? '').trim();
    const content = String(req.body?.content ?? '').trim();
    const category = String(req.body?.category ?? 'General').trim() || 'General';
    const visibilityRaw = String(req.body?.visibility ?? 'internal');
    const visibility: DocVisibility =
      visibilityRaw === 'public' || visibilityRaw === 'restricted' ? visibilityRaw : 'internal';

    if (!title || !content) {
      res.status(400).json({ error: 'Title and content are required.' });
      return;
    }

    const id = `doc_${crypto.randomBytes(4).toString('hex')}`;
    const docChunks = chunkDocument({ id, tenantId: tenant.id, title, visibility, content });
    const newDoc: KbDocument = {
      id,
      tenantId: tenant.id,
      title,
      sourcePath: `kb/${tenant.slug}/${title.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').slice(0, 28)}.md`,
      category,
      visibility,
      status: 'queued',
      updatedAt: new Date().toISOString(),
      chunkCount: Math.max(1, docChunks.length),
      content,
    };

    documents = [newDoc, ...documents];
    chunks = [...chunks, ...docChunks];

    // Simulate PHP/Laravel queue worker ingestion stages: queued -> chunking -> embedding -> indexed
    setTimeout(() => {
      const target = documents.find((d) => d.id === id);
      if (target) target.status = 'chunking';
    }, 650);
    setTimeout(() => {
      const target = documents.find((d) => d.id === id);
      if (target) target.status = 'embedding';
    }, 1450);
    setTimeout(() => {
      const target = documents.find((d) => d.id === id);
      if (target) target.status = 'indexed';
    }, 2300);

    res.status(201).json({ document: newDoc });
  });

  app.post('/api/tickets', (req: Request, res: Response) => {
    const tenant = validTenant(req.body?.tenantId);
    const subject = String(req.body?.subject ?? '').trim();
    const message = String(req.body?.message ?? '').trim();
    const customerName = String(req.body?.customerName ?? 'Guest').trim() || 'Guest';
    const customerEmail = String(req.body?.customerEmail ?? 'guest@example.com').trim() || 'guest@example.com';
    const priorityRaw = String(req.body?.priority ?? 'normal');
    const priority: TicketPriority =
      priorityRaw === 'low' || priorityRaw === 'high' || priorityRaw === 'urgent' ? priorityRaw : 'normal';
    const channelRaw = String(req.body?.channel ?? 'email');
    const channel = channelRaw === 'widget' || channelRaw === 'api' ? channelRaw : 'email';

    if (!subject || !message) {
      res.status(400).json({ error: 'Subject and message are required.' });
      return;
    }

    const prefix = tenant.slug.slice(0, 3).toUpperCase();
    const code = `${prefix}-${Math.floor(430 + Math.random() * 500)}`;
    const now = new Date().toISOString();
    const ticket: Ticket = {
      id: `tkt_${crypto.randomBytes(4).toString('hex')}`,
      tenantId: tenant.id,
      code,
      subject,
      customerName,
      customerEmail,
      channel,
      status: 'open',
      priority,
      createdAt: now,
      updatedAt: now,
      messages: [
        {
          id: `msg_${crypto.randomBytes(4).toString('hex')}`,
          author: 'customer',
          authorName: customerName,
          body: message,
          createdAt: now,
        },
      ],
    };

    tickets = [ticket, ...tickets];
    res.status(201).json({ ticket });
  });

  app.post('/api/tickets/:id/reply', (req: Request, res: Response) => {
    const tenant = validTenant(req.body?.tenantId);
    const ticket = tickets.find((t) => t.id === req.params.id && t.tenantId === tenant.id);
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const body = String(req.body?.body ?? '').trim();
    if (!body) {
      res.status(400).json({ error: 'Reply body cannot be empty.' });
      return;
    }

    const now = new Date().toISOString();
    ticket.messages.push({
      id: `msg_${crypto.randomBytes(4).toString('hex')}`,
      author: 'operator',
      authorName: String(req.body?.operatorName ?? 'Operator'),
      body,
      createdAt: now,
      citations: Array.isArray(req.body?.citations) ? req.body.citations : undefined,
      aiAssisted: Boolean(req.body?.aiAssisted),
    });
    ticket.status = 'resolved';
    ticket.draft = '';
    ticket.updatedAt = now;

    res.json({ ticket });
  });

  app.patch('/api/tickets/:id/status', (req: Request, res: Response) => {
    const tenant = validTenant(req.body?.tenantId);
    const ticket = tickets.find((t) => t.id === req.params.id && t.tenantId === tenant.id);
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const status = req.body?.status;
    if (status === 'open' || status === 'pending_review' || status === 'resolved') {
      ticket.status = status;
      ticket.updatedAt = new Date().toISOString();
    }
    res.json({ ticket });
  });

  app.post('/api/evals/run', (req: Request, res: Response) => {
    const tenant = validTenant(req.body?.tenantId);
    const cases = evalCases.filter((c) => c.tenantId === tenant.id);
    const results: EvalCaseResult[] = cases.map((c) => {
      const start = Date.now();
      const hits = hybridSearchRRF(documents, chunks, {
        tenantId: tenant.id,
        query: c.question,
        role: 'owner',
        topK: 3,
      });
      const citationHit = hits.some((h) => c.expectedDocIds.includes(h.documentId));
      const combinedText = hits.map((h) => `${h.title} ${h.heading} ${h.snippet}`).join(' ').toLowerCase();
      const matchedKeywords = c.mustContain.filter((kw) => combinedText.includes(kw.toLowerCase()));
      const keywordScore = c.mustContain.length ? matchedKeywords.length / c.mustContain.length : 1;
      const piiCheck = maskPii(combinedText, true);
      const faithfulness = Number(Math.min(0.99, 0.55 + (citationHit ? 0.25 : 0) + keywordScore * 0.19).toFixed(2));
      const passed = citationHit && keywordScore >= 0.5 && piiCheck.redactedCount === 0;
      const latencyMs = Math.max(9, Date.now() - start + Math.floor(Math.random() * 14));

      return {
        caseId: c.id,
        question: c.question,
        category: c.category,
        passed,
        citationHit,
        keywordScore: Number(keywordScore.toFixed(2)),
        faithfulness,
        piiLeaked: piiCheck.redactedCount,
        latencyMs,
        topCitations: hits.slice(0, 2).map((h) => h.title),
      };
    });

    const total = Math.max(1, results.length);
    const run: EvalRun = {
      id: `run_${crypto.randomBytes(4).toString('hex')}`,
      tenantId: tenant.id,
      executedAt: new Date().toISOString(),
      totalCases: results.length,
      passedCases: results.filter((r) => r.passed).length,
      precisionAt3: Number((results.reduce((s, r) => s + (r.citationHit ? 0.94 : 0.35), 0) / total).toFixed(2)),
      citationAccuracy: Number((results.filter((r) => r.citationHit).length / total).toFixed(2)),
      faithfulness: Number((results.reduce((s, r) => s + r.faithfulness, 0) / total).toFixed(2)),
      piiLeaks: results.reduce((s, r) => s + r.piiLeaked, 0),
      avgLatencyMs: Math.round(results.reduce((s, r) => s + r.latencyMs, 0) / total),
      results,
    };

    evalRuns = [run, ...evalRuns];
    res.json({ run });
  });

  app.post('/api/mcp/call', (req: Request, res: Response) => {
    const tenant = validTenant(req.body?.tenantId);
    const toolName = String(req.body?.name ?? '');
    const args = (req.body?.arguments ?? {}) as Record<string, unknown>;
    const role = (req.body?.role ?? 'operator') as UserRole | 'public';
    const rpcId = `rpc_${crypto.randomBytes(3).toString('hex')}`;
    const started = Date.now();

    if (toolName === 'kb.search') {
      const query = String(args.query ?? '').trim();
      const topK = Number(args.topK ?? 3);
      const hits = hybridSearchRRF(documents, chunks, { tenantId: tenant.id, query, role, topK });
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        durationMs: Math.max(4, Date.now() - started),
        tenantId: tenant.id,
        result: { count: hits.length, results: hits },
      });
      return;
    }

    if (toolName === 'kb.get_document') {
      const docId = String(args.documentId ?? '');
      const doc = documents.find((d) => d.id === docId && d.tenantId === tenant.id);
      if (!doc) {
        res.status(404).json({
          jsonrpc: '2.0',
          id: rpcId,
          durationMs: Math.max(3, Date.now() - started),
          tenantId: tenant.id,
          error: { code: -32004, message: `Document ${docId} not found in tenant ${tenant.id}` },
        });
        return;
      }
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        durationMs: Math.max(3, Date.now() - started),
        tenantId: tenant.id,
        result: doc,
      });
      return;
    }

    if (toolName === 'ticket.create') {
      const subject = String(args.subject ?? 'MCP escalated request').trim();
      const message = String(args.message ?? '').trim();
      if (!message) {
        res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          durationMs: Math.max(2, Date.now() - started),
          tenantId: tenant.id,
          error: { code: -32602, message: 'Argument "message" is required.' },
        });
        return;
      }
      const prefix = tenant.slug.slice(0, 3).toUpperCase();
      const now = new Date().toISOString();
      const created: Ticket = {
        id: `tkt_${crypto.randomBytes(4).toString('hex')}`,
        tenantId: tenant.id,
        code: `${prefix}-${Math.floor(430 + Math.random() * 500)}`,
        subject,
        customerName: 'MCP Client',
        customerEmail: String(args.customerEmail ?? 'integration@example.com'),
        channel: 'api',
        status: 'open',
        priority: 'normal',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: `msg_${crypto.randomBytes(4).toString('hex')}`,
            author: 'customer',
            authorName: 'MCP Client',
            body: message,
            createdAt: now,
          },
        ],
      };
      tickets = [created, ...tickets];
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        durationMs: Math.max(5, Date.now() - started),
        tenantId: tenant.id,
        result: { created: true, ticket: created },
      });
      return;
    }

    if (toolName === 'gateway.status') {
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        durationMs: Math.max(2, Date.now() - started),
        tenantId: tenant.id,
        result: {
          mode: config.mode,
          primaryProvider: config.primaryProvider,
          fallbackProvider: config.fallbackProvider,
          circuit: breaker.snapshot(),
          rateLimitRemaining: rateLimiter.peek(tenant.id, Math.min(config.rateLimitRpm, tenant.rpmLimit)),
          toolsRegistered: MCP_TOOLS.map((t) => t.name),
        },
      });
      return;
    }

    res.status(400).json({
      jsonrpc: '2.0',
      id: rpcId,
      durationMs: Math.max(2, Date.now() - started),
      tenantId: tenant.id,
      error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
    });
  });

  // Real SSE streaming AI Gateway endpoint
  app.post('/api/gateway/stream', async (req: Request, res: Response) => {
    const tenant = validTenant(req.body?.tenantId);
    const prompt = String(req.body?.prompt ?? '').trim();
    const routeRaw = String(req.body?.route ?? '/v1/chat/completions');
    const route: GatewayLog['route'] =
      routeRaw === '/v1/helpdesk/draft' || routeRaw === '/v1/widget/reply' || routeRaw === '/v1/rag/answer'
        ? routeRaw
        : '/v1/chat/completions';
    const role = (req.body?.role ?? 'operator') as UserRole | 'public';
    const language: Language = req.body?.language === 'en' ? 'en' : 'ru';
    const forceFailure = Boolean(req.body?.simulateFailure ?? config.simulateFailure);

    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const traceId = shortTraceId();
    const authMs = 6;
    const piiResult = maskPii(prompt, config.piiMaskingEnabled);
    const piiMs = piiResult.redactedCount > 0 ? 5 : 2;
    const rateCheck = rateLimiter.consume(tenant.id, Math.min(config.rateLimitRpm, tenant.rpmLimit));
    const rateLimitMs = 3;

    if (!rateCheck.allowed) {
      const wf = buildWaterfallSpans({
        authMs,
        piiMs,
        piiCount: piiResult.redactedCount,
        rateLimitMs,
        rateLimitBlocked: true,
        cacheMs: 0,
        cacheHit: false,
        ragMs: 0,
        citationsCount: 0,
        primaryProvider: config.primaryProvider,
        primaryMs: 0,
        primaryFailed: false,
        streamMs: 0,
        logWriteMs: 4,
      });

      const logEntry: GatewayLog = {
        id: `log_${crypto.randomBytes(4).toString('hex')}`,
        tenantId: tenant.id,
        traceId,
        timestamp: new Date().toISOString(),
        route,
        provider: config.primaryProvider,
        model: 'rate-limiter',
        status: 'error',
        httpCode: 429,
        ttftMs: 0,
        latencyMs: wf.totalMs,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        cacheHit: false,
        piiMasked: piiResult.redactedCount,
        piiMatches: piiResult.matches,
        promptRawPreview: prompt.slice(0, 260),
        promptMaskedPreview: piiResult.masked.slice(0, 260),
        responsePreview: '',
        citationsCount: 0,
        errorMessage: '429 Too Many Requests (tenant RPM bucket depleted)',
        isNew: true,
        spans: wf.spans,
      };
      logs = [logEntry, ...logs].slice(0, 80);
      sendEvent({ type: 'error', message: '429 Too Many Requests', trace: logEntry });
      res.end();
      return;
    }

    sendEvent({
      type: 'meta',
      traceId,
      piiMasked: piiResult.redactedCount,
      piiMatches: piiResult.matches,
    });

    const cacheKey = buildCacheKey(tenant.id, route, piiResult.masked);
    const cached = config.cacheEnabled ? responseCache.get(cacheKey) : undefined;
    const isCacheHit = Boolean(cached && cached.expiresAt > Date.now() && !forceFailure);

    if (isCacheHit && cached) {
      sendEvent({ type: 'citations', citations: cached.citations });
      const words = cached.text.split(/(\s+)/);
      for (const word of words) {
        sendEvent({ type: 'delta', text: word });
        await sleep(10);
      }

      const wf = buildWaterfallSpans({
        authMs,
        piiMs,
        piiCount: piiResult.redactedCount,
        rateLimitMs,
        cacheMs: 6,
        cacheHit: true,
        ragMs: 0,
        citationsCount: cached.citations.length,
        primaryProvider: config.primaryProvider,
        primaryMs: 0,
        primaryFailed: false,
        streamMs: 28,
        logWriteMs: 4,
      });

      const tokensIn = Math.max(24, Math.round(piiResult.masked.length / 3.5));
      const tokensOut = Math.max(16, Math.round(cached.text.length / 3.5));

      const logEntry: GatewayLog = {
        id: `log_${crypto.randomBytes(4).toString('hex')}`,
        tenantId: tenant.id,
        traceId,
        timestamp: new Date().toISOString(),
        route,
        provider: config.primaryProvider,
        model: config.primaryProvider === 'groq' ? 'llama-3.3-70b-versatile' : 'llama-3.3-70b-instruct:free',
        status: 'cache_hit',
        httpCode: 200,
        ttftMs: 20,
        latencyMs: wf.totalMs,
        tokensIn,
        tokensOut,
        costUsd: 0,
        cacheHit: true,
        piiMasked: piiResult.redactedCount,
        piiMatches: piiResult.matches,
        promptRawPreview: prompt.slice(0, 260),
        promptMaskedPreview: piiResult.masked.slice(0, 260),
        responsePreview: cached.text.slice(0, 220),
        citationsCount: cached.citations.length,
        isNew: true,
        spans: wf.spans,
      };
      logs = [logEntry, ...logs].slice(0, 80);
      sendEvent({ type: 'done', trace: logEntry, stats: computeStats(tenant.id, logs.filter((l) => l.tenantId === tenant.id)) });
      res.end();
      return;
    }

    // Hybrid RAG search scoped strictly by tenant & role visibility
    const ragStarted = Date.now();
    const citations = hybridSearchRRF(documents, chunks, {
      tenantId: tenant.id,
      query: piiResult.masked,
      role: route === '/v1/widget/reply' ? 'public' : role,
      topK: 3,
    });
    const ragMs = Math.max(14, Date.now() - ragStarted + 12);
    sendEvent({ type: 'citations', citations });

    const systemPrompt = `You are a concise, accurate B2B support assistant for ${tenant.name}. Answer strictly using the provided context chunks.\n\nContext:\n${citations.map((c) => `[${c.title} — ${c.heading}]: ${c.snippet}`).join('\n')}`;

    let primaryFailed = false;
    let primaryError: string | undefined;
    let activeProvider: ProviderId = config.primaryProvider;
    let activeModel = config.primaryProvider === 'groq' ? 'llama-3.3-70b-versatile' : 'llama-3.3-70b-instruct:free';
    let fullText = '';
    const primaryMsStart = Date.now();
    let primaryMs = 148;
    let fallbackMs: number | undefined;
    const streamStart = Date.now();

    const breakerAllowed = breaker.canAttempt();
    const wantLive = config.mode === 'live' && !forceFailure;

    if (!breakerAllowed || forceFailure) {
      primaryFailed = true;
      primaryError = !breakerAllowed
        ? 'Circuit breaker OPEN — skipped primary provider'
        : `503 Service Unavailable (simulated ${config.primaryProvider} failure)`;
      breaker.recordFailure();
      primaryMs = !breakerAllowed ? 2 : 295;
      sendEvent({
        type: 'fallback',
        from: config.primaryProvider,
        to: config.fallbackProvider,
        reason: primaryError,
      });
      await sleep(160);
      activeProvider = config.fallbackProvider;
      activeModel = config.fallbackProvider === 'openrouter' ? 'llama-3.3-70b-instruct:free' : 'llama-3.3-70b-versatile';
    } else if (wantLive) {
      const livePrimary = await tryLiveOpenAiCompatible(
        config.primaryProvider,
        systemPrompt,
        piiResult.masked,
        (tok) => sendEvent({ type: 'delta', text: tok }),
      );
      primaryMs = Date.now() - primaryMsStart;
      if (livePrimary.ok) {
        breaker.recordSuccess();
        fullText = livePrimary.text;
        activeModel = livePrimary.model;
      } else {
        primaryFailed = true;
        primaryError = livePrimary.error;
        breaker.recordFailure();
        activeProvider = config.fallbackProvider;
        sendEvent({
          type: 'fallback',
          from: config.primaryProvider,
          to: config.fallbackProvider,
          reason: primaryError,
        });
        const fbStart = Date.now();
        const liveFallback = await tryLiveOpenAiCompatible(
          config.fallbackProvider,
          systemPrompt,
          piiResult.masked,
          (tok) => sendEvent({ type: 'delta', text: tok }),
        );
        fallbackMs = Date.now() - fbStart;
        if (liveFallback.ok) {
          fullText = liveFallback.text;
          activeModel = liveFallback.model;
        }
      }
    }

    if (!fullText) {
      const generated = synthesizeGroundedReply(piiResult.masked, citations, language, route);
      fullText = generated;
      if (primaryFailed) {
        fallbackMs = fallbackMs ?? 215;
      } else {
        breaker.recordSuccess();
      }
      const chunksOut = generated.split(/(\s+)/);
      for (const piece of chunksOut) {
        sendEvent({ type: 'delta', text: piece });
        await sleep(18);
      }
    }

    const streamMs = Math.max(85, Date.now() - streamStart);

    if (config.cacheEnabled && !forceFailure) {
      responseCache.set(cacheKey, {
        text: fullText,
        citations,
        expiresAt: Date.now() + config.cacheTtlSec * 1000,
      });
    }

    const wf = buildWaterfallSpans({
      authMs,
      piiMs,
      piiCount: piiResult.redactedCount,
      rateLimitMs,
      cacheMs: 4,
      cacheHit: false,
      ragMs,
      citationsCount: citations.length,
      primaryProvider: config.primaryProvider,
      primaryMs,
      primaryFailed,
      primaryError,
      fallbackProvider: primaryFailed ? config.fallbackProvider : undefined,
      fallbackMs,
      streamMs,
      logWriteMs: 4,
    });

    const tokensIn = Math.max(48, Math.round((systemPrompt.length + piiResult.masked.length) / 3.8));
    const tokensOut = Math.max(24, Math.round(fullText.length / 3.6));
    const costUsd = estimateCostUsd(activeProvider, tokensIn, tokensOut);

    const logEntry: GatewayLog = {
      id: `log_${crypto.randomBytes(4).toString('hex')}`,
      tenantId: tenant.id,
      traceId,
      timestamp: new Date().toISOString(),
      route,
      provider: activeProvider,
      fallbackFrom: primaryFailed ? config.primaryProvider : undefined,
      model: activeModel,
      status: wf.status,
      httpCode: 200,
      ttftMs: primaryFailed ? primaryMs + 65 : 94,
      latencyMs: wf.totalMs,
      tokensIn,
      tokensOut,
      costUsd,
      cacheHit: false,
      piiMasked: piiResult.redactedCount,
      piiMatches: piiResult.matches,
      promptRawPreview: prompt.slice(0, 260),
      promptMaskedPreview: piiResult.masked.slice(0, 260),
      responsePreview: fullText.slice(0, 240),
      citationsCount: citations.length,
      errorMessage: primaryError,
      isNew: true,
      spans: wf.spans,
    };

    logs = [logEntry, ...logs].slice(0, 80);

    sendEvent({
      type: 'done',
      trace: logEntry,
      stats: computeStats(tenant.id, logs.filter((l) => l.tenantId === tenant.id)),
      telemetry: makeTelemetry(logs.filter((l) => l.tenantId === tenant.id)),
    });
    res.end();
  });

  if (!isProduction) {
    // HMR is disabled in this environment; intercept /@vite/client before Vite
    // middleware so Vite 8 does not open a failing ws://localhost:24678 socket.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const idx = url.indexOf('?');
  const hashIdx = url.indexOf('#');
  const clean = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  return (idx >= 0 ? clean + '&' : clean + '?') + queryToInject + hash;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Switchyard listening on http://localhost:${PORT} (mode: ${config.mode})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Switchyard server:', err);
  process.exit(1);
});
