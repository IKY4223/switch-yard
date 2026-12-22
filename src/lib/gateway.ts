import type { CircuitState, GatewayStatus, ProviderId, WaterfallSpan } from './types';

export interface CircuitBreakerSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  lastFailureAt: number | null;
  openedAt: number | null;
}

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private lastFailureAt: number | null = null;
  private openedAt: number | null = null;

  constructor(
    private failureThreshold = 2,
    private resetTimeoutMs = 20_000,
  ) {}

  configure(failureThreshold: number, resetTimeoutMs: number): void {
    this.failureThreshold = Math.max(1, failureThreshold);
    this.resetTimeoutMs = Math.max(1000, resetTimeoutMs);
  }

  canAttempt(now = Date.now()): boolean {
    if (this.state === 'closed' || this.state === 'half_open') {
      return true;
    }
    if (this.openedAt !== null && now - this.openedAt >= this.resetTimeoutMs) {
      this.state = 'half_open';
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.state = 'closed';
    this.openedAt = null;
  }

  recordFailure(now = Date.now()): void {
    this.consecutiveFailures += 1;
    this.lastFailureAt = now;
    if (this.state === 'half_open' || this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = now;
    }
  }

  reset(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.lastFailureAt = null;
    this.openedAt = null;
  }

  snapshot(): CircuitBreakerSnapshot {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      lastFailureAt: this.lastFailureAt,
      openedAt: this.openedAt,
    };
  }
}

interface BucketState {
  tokens: number;
  lastRefillAt: number;
}

export class TenantRateLimiter {
  private buckets = new Map<string, BucketState>();

  consume(tenantId: string, rpmLimit: number, now = Date.now()): { allowed: boolean; remaining: number } {
    const capacity = Math.max(1, rpmLimit);
    const refillRatePerMs = capacity / 60_000;
    const prev = this.buckets.get(tenantId) ?? { tokens: capacity, lastRefillAt: now };
    const elapsed = Math.max(0, now - prev.lastRefillAt);
    const refilled = Math.min(capacity, prev.tokens + elapsed * refillRatePerMs);

    if (refilled < 1) {
      this.buckets.set(tenantId, { tokens: refilled, lastRefillAt: now });
      return { allowed: false, remaining: 0 };
    }

    const remaining = refilled - 1;
    this.buckets.set(tenantId, { tokens: remaining, lastRefillAt: now });
    return { allowed: true, remaining: Math.floor(remaining) };
  }

  peek(tenantId: string, rpmLimit: number, now = Date.now()): number {
    const capacity = Math.max(1, rpmLimit);
    const prev = this.buckets.get(tenantId);
    if (!prev) return capacity;
    const elapsed = Math.max(0, now - prev.lastRefillAt);
    return Math.floor(Math.min(capacity, prev.tokens + elapsed * (capacity / 60_000)));
  }
}

/** Normalize prompt + tenant scope into a deterministic cache key to prevent cross-tenant leakage. */
export function buildCacheKey(tenantId: string, route: string, maskedPrompt: string): string {
  const normalized = maskedPrompt.trim().toLowerCase().replace(/\s+/g, ' ');
  return `${tenantId}::${route}::${normalized}`;
}

export function estimateCostUsd(provider: ProviderId, tokensIn: number, tokensOut: number): number {
  const rates: Record<ProviderId, { inPer1k: number; outPer1k: number }> = {
    groq: { inPer1k: 0.00059, outPer1k: 0.00079 },
    openrouter: { inPer1k: 0.00045, outPer1k: 0.00065 },
    'mock-primary': { inPer1k: 0.00018, outPer1k: 0.00032 },
    'mock-fallback': { inPer1k: 0.00024, outPer1k: 0.00041 },
  };
  const rate = rates[provider];
  return Number(((tokensIn / 1000) * rate.inPer1k + (tokensOut / 1000) * rate.outPer1k).toFixed(6));
}

export interface BuildWaterfallInput {
  authMs: number;
  piiMs: number;
  piiCount: number;
  rateLimitMs: number;
  rateLimitBlocked?: boolean;
  cacheMs: number;
  cacheHit: boolean;
  ragMs: number;
  citationsCount: number;
  primaryProvider: string;
  primaryMs: number;
  primaryFailed: boolean;
  primaryError?: string;
  fallbackProvider?: string;
  fallbackMs?: number;
  streamMs: number;
  logWriteMs: number;
}

export function buildWaterfallSpans(input: BuildWaterfallInput): { spans: WaterfallSpan[]; totalMs: number; status: GatewayStatus } {
  const spans: WaterfallSpan[] = [];
  let cursor = 0;

  const push = (
    id: string,
    name: string,
    layer: WaterfallSpan['layer'],
    durationMs: number,
    status: WaterfallSpan['status'],
    detail: string,
  ) => {
    const startMs = cursor;
    spans.push({ id, name, layer, startMs, durationMs, status, detail });
    cursor += durationMs;
  };

  push('auth', 'RLS & Tenant Auth', 'control', input.authMs, 'ok', 'SET LOCAL app.tenant_id verified');
  push(
    'pii',
    'PII Masking Filter',
    'gateway',
    input.piiMs,
    'ok',
    input.piiCount > 0 ? `${input.piiCount} sensitive entity(s) redacted` : 'No PII detected',
  );
  push(
    'ratelimit',
    'Token Bucket Limiter',
    'gateway',
    input.rateLimitMs,
    input.rateLimitBlocked ? 'error' : 'ok',
    input.rateLimitBlocked ? '429 rate limit exceeded' : 'Quota check passed',
  );

  if (input.rateLimitBlocked) {
    push('log', 'Async Log Flush', 'storage', input.logWriteMs, 'ok', 'Partitioned audit entry queued');
    return { spans, totalMs: cursor, status: 'error' };
  }

  push(
    'cache',
    'Redis Semantic Cache',
    'gateway',
    input.cacheMs,
    input.cacheHit ? 'cache_hit' : 'ok',
    input.cacheHit ? 'Cache hit (tenant-scoped key)' : 'Cache miss, proceeding to RAG + LLM',
  );

  if (input.cacheHit) {
    push('stream', 'SSE Replay Stream', 'gateway', input.streamMs, 'cache_hit', 'Replayed cached completion');
    push('log', 'Async Log Flush', 'storage', input.logWriteMs, 'ok', 'Partitioned log persisted');
    return { spans, totalMs: cursor, status: 'cache_hit' };
  }

  if (input.ragMs > 0) {
    push('rag', 'Hybrid Search (RRF)', 'rag', input.ragMs, 'ok', `pgvector + tsvector → ${input.citationsCount} chunks`);
  }

  if (input.primaryFailed) {
    push(
      'primary',
      `Primary: ${input.primaryProvider}`,
      'provider',
      input.primaryMs,
      'error',
      input.primaryError ?? '503 upstream timeout',
    );
    push(
      'cb',
      'Circuit Breaker',
      'gateway',
      4,
      'fallback',
      `Failover triggered → ${input.fallbackProvider ?? 'openrouter'}`,
    );
    push(
      'fallback',
      `Fallback: ${input.fallbackProvider ?? 'openrouter'}`,
      'provider',
      input.fallbackMs ?? 240,
      'fallback',
      'Stream recovered on backup provider',
    );
    push('stream', 'SSE Chunk Relay', 'gateway', input.streamMs, 'fallback', 'Tokens streamed to client');
    push('log', 'Async Log Flush', 'storage', input.logWriteMs, 'ok', 'Fallback trace persisted');
    return { spans, totalMs: cursor, status: 'fallback' };
  }

  push('primary', `Primary: ${input.primaryProvider}`, 'provider', input.primaryMs, 'ok', 'Upstream 200 OK');
  push('stream', 'SSE Chunk Relay', 'gateway', input.streamMs, 'ok', 'Tokens streamed to client');
  push('log', 'Async Log Flush', 'storage', input.logWriteMs, 'ok', 'Partitioned trace persisted');
  return { spans, totalMs: cursor, status: 'ok' };
}
