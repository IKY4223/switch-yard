import test from 'node:test';
import assert from 'node:assert/strict';
import { maskPii } from './pii';
import { chunkDocument, hybridSearchRRF } from './rag';
import {
  CircuitBreaker,
  TenantRateLimiter,
  buildCacheKey,
  buildWaterfallSpans,
  estimateCostUsd,
} from './gateway';
import { SEED_CHUNKS, SEED_DOCUMENTS } from './seed';

test('maskPii redacts emails, phones, api keys, tax IDs and Luhn-valid cards', () => {
  const sample = 'Write to a.user@example.uz or call +998 90 123 45 67, INN: 305412899, key gsk_AbCdEf1234567890, card 4111 1111 1111 1111.';
  const res = maskPii(sample, true);
  assert.equal(res.redactedCount, 5);
  assert.ok(!res.masked.includes('a.user@example.uz'));
  assert.ok(!res.masked.includes('gsk_AbCdEf1234567890'));
  assert.ok(!res.masked.includes('305412899'));
  assert.ok(!res.masked.includes('4111 1111 1111 1111'));
  assert.ok(res.masked.includes('[EMAIL_1]'));
  assert.ok(res.masked.includes('[API_KEY_1]'));
  assert.ok(res.masked.includes('[TAX_ID_1]'));

  const ruTax = maskPii('ИНН получателя: 305412899 и ИНН 301122334, тел +998 90 455 12 34.', true);
  assert.equal(ruTax.redactedCount, 3);
  assert.ok(ruTax.masked.includes('[TAX_ID_1]'));
  assert.ok(ruTax.masked.includes('[TAX_ID_2]'));
  assert.ok(ruTax.masked.includes('[PHONE_1]'));
  assert.ok(!ruTax.masked.includes('305412899'));
});

test('maskPii leaves clean text untouched and obeys enabled=false', () => {
  const clean = 'Order AWB-88412 shipping timeline is 3 days.';
  assert.equal(maskPii(clean, true).redactedCount, 0);
  assert.equal(maskPii('a@b.com', false).masked, 'a@b.com');
});

test('hybridSearchRRF enforces tenant isolation and role visibility', () => {
  const acmePublic = hybridSearchRRF(SEED_DOCUMENTS, SEED_CHUNKS, {
    tenantId: 'tnt_acme',
    query: 'скидка 40 тонн ключевых аккаунтов',
    role: 'public',
    topK: 5,
  });
  assert.ok(acmePublic.every((r) => r.visibility === 'public'));

  const acmeOwner = hybridSearchRRF(SEED_DOCUMENTS, SEED_CHUNKS, {
    tenantId: 'tnt_acme',
    query: 'скидка 40 тонн ключевых аккаунтов',
    role: 'owner',
    topK: 5,
  });
  assert.ok(acmeOwner.some((r) => r.documentId === 'doc_acme_tariff'));

  // Cross-tenant query must never return Nordic Pay docs for Acme
  const cross = hybridSearchRRF(SEED_DOCUMENTS, SEED_CHUNKS, {
    tenantId: 'tnt_acme',
    query: 'SEPA chargeback refund X-Nordic-Signature',
    role: 'owner',
    topK: 5,
  });
  assert.ok(cross.every((r) => r.documentId.startsWith('doc_acme_')));
});

test('chunkDocument splits markdown by ## headings cleanly', () => {
  const chunks = chunkDocument({
    id: 'doc_test',
    tenantId: 'tnt_acme',
    title: 'Test Doc',
    visibility: 'public',
    content: '## First section\nAlpha body\n\n## Second section\nBeta body',
  });
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].heading, 'First section');
  assert.equal(chunks[1].heading, 'Second section');
});

test('CircuitBreaker opens after threshold, transitions half_open, and recovers', () => {
  const cb = new CircuitBreaker(2, 5000);
  assert.equal(cb.snapshot().state, 'closed');
  cb.recordFailure(1000);
  assert.equal(cb.snapshot().state, 'closed');
  cb.recordFailure(2000);
  assert.equal(cb.snapshot().state, 'open');
  assert.equal(cb.canAttempt(4000), false);
  assert.equal(cb.canAttempt(7500), true);
  assert.equal(cb.snapshot().state, 'half_open');
  cb.recordSuccess();
  assert.equal(cb.snapshot().state, 'closed');
  assert.equal(cb.snapshot().consecutiveFailures, 0);
});

test('TenantRateLimiter enforces per-tenant quotas independently', () => {
  const limiter = new TenantRateLimiter();
  assert.equal(limiter.consume('tnt_a', 2, 1000).allowed, true);
  assert.equal(limiter.consume('tnt_a', 2, 1000).allowed, true);
  assert.equal(limiter.consume('tnt_a', 2, 1000).allowed, false);
  // Different tenant stays unaffected
  assert.equal(limiter.consume('tnt_b', 2, 1000).allowed, true);
});

test('buildCacheKey scopes cache keys by tenant and normalizes whitespace', () => {
  const k1 = buildCacheKey('tnt_acme', '/v1/rag/answer', '  Hello   World ');
  const k2 = buildCacheKey('tnt_acme', '/v1/rag/answer', 'hello world');
  const k3 = buildCacheKey('tnt_nordic', '/v1/rag/answer', 'hello world');
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test('buildWaterfallSpans builds fallback spans and calculates cost', () => {
  const wf = buildWaterfallSpans({
    authMs: 6,
    piiMs: 4,
    piiCount: 2,
    rateLimitMs: 3,
    cacheMs: 4,
    cacheHit: false,
    ragMs: 18,
    citationsCount: 2,
    primaryProvider: 'groq',
    primaryMs: 290,
    primaryFailed: true,
    fallbackProvider: 'openrouter',
    fallbackMs: 210,
    streamMs: 110,
    logWriteMs: 4,
  });
  assert.equal(wf.status, 'fallback');
  assert.ok(wf.spans.some((s) => s.id === 'cb' && s.status === 'fallback'));
  assert.ok(wf.totalMs > 600);
  assert.ok(estimateCostUsd('groq', 1000, 1000) > 0);
});
