// src/server/app.ts
import express from "express";
import crypto from "crypto";

// src/lib/gateway.ts
var CircuitBreaker = class {
  constructor(failureThreshold = 2, resetTimeoutMs = 2e4) {
    this.failureThreshold = failureThreshold;
    this.resetTimeoutMs = resetTimeoutMs;
    this.state = "closed";
    this.consecutiveFailures = 0;
    this.lastFailureAt = null;
    this.openedAt = null;
  }
  configure(failureThreshold, resetTimeoutMs) {
    this.failureThreshold = Math.max(1, failureThreshold);
    this.resetTimeoutMs = Math.max(1e3, resetTimeoutMs);
  }
  canAttempt(now = Date.now()) {
    if (this.state === "closed" || this.state === "half_open") {
      return true;
    }
    if (this.openedAt !== null && now - this.openedAt >= this.resetTimeoutMs) {
      this.state = "half_open";
      return true;
    }
    return false;
  }
  recordSuccess() {
    this.consecutiveFailures = 0;
    this.state = "closed";
    this.openedAt = null;
  }
  recordFailure(now = Date.now()) {
    this.consecutiveFailures += 1;
    this.lastFailureAt = now;
    if (this.state === "half_open" || this.consecutiveFailures >= this.failureThreshold) {
      this.state = "open";
      this.openedAt = now;
    }
  }
  reset() {
    this.state = "closed";
    this.consecutiveFailures = 0;
    this.lastFailureAt = null;
    this.openedAt = null;
  }
  snapshot() {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      lastFailureAt: this.lastFailureAt,
      openedAt: this.openedAt
    };
  }
};
var TenantRateLimiter = class {
  constructor() {
    this.buckets = /* @__PURE__ */ new Map();
  }
  consume(tenantId, rpmLimit, now = Date.now()) {
    const capacity = Math.max(1, rpmLimit);
    const refillRatePerMs = capacity / 6e4;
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
  peek(tenantId, rpmLimit, now = Date.now()) {
    const capacity = Math.max(1, rpmLimit);
    const prev = this.buckets.get(tenantId);
    if (!prev) return capacity;
    const elapsed = Math.max(0, now - prev.lastRefillAt);
    return Math.floor(Math.min(capacity, prev.tokens + elapsed * (capacity / 6e4)));
  }
};
function buildCacheKey(tenantId, route, maskedPrompt) {
  const normalized = maskedPrompt.trim().toLowerCase().replace(/\s+/g, " ");
  return `${tenantId}::${route}::${normalized}`;
}
function estimateCostUsd(provider, tokensIn, tokensOut) {
  const rates = {
    groq: { inPer1k: 59e-5, outPer1k: 79e-5 },
    openrouter: { inPer1k: 45e-5, outPer1k: 65e-5 },
    "mock-primary": { inPer1k: 18e-5, outPer1k: 32e-5 },
    "mock-fallback": { inPer1k: 24e-5, outPer1k: 41e-5 }
  };
  const rate = rates[provider];
  return Number((tokensIn / 1e3 * rate.inPer1k + tokensOut / 1e3 * rate.outPer1k).toFixed(6));
}
function buildWaterfallSpans(input) {
  const spans = [];
  let cursor = 0;
  const push = (id, name, layer, durationMs, status, detail) => {
    const startMs = cursor;
    spans.push({ id, name, layer, startMs, durationMs, status, detail });
    cursor += durationMs;
  };
  push("auth", "RLS & Tenant Auth", "control", input.authMs, "ok", "SET LOCAL app.tenant_id verified");
  push(
    "pii",
    "PII Masking Filter",
    "gateway",
    input.piiMs,
    "ok",
    input.piiCount > 0 ? `${input.piiCount} sensitive entity(s) redacted` : "No PII detected"
  );
  push(
    "ratelimit",
    "Token Bucket Limiter",
    "gateway",
    input.rateLimitMs,
    input.rateLimitBlocked ? "error" : "ok",
    input.rateLimitBlocked ? "429 rate limit exceeded" : "Quota check passed"
  );
  if (input.rateLimitBlocked) {
    push("log", "Async Log Flush", "storage", input.logWriteMs, "ok", "Partitioned audit entry queued");
    return { spans, totalMs: cursor, status: "error" };
  }
  push(
    "cache",
    "Redis Semantic Cache",
    "gateway",
    input.cacheMs,
    input.cacheHit ? "cache_hit" : "ok",
    input.cacheHit ? "Cache hit (tenant-scoped key)" : "Cache miss, proceeding to RAG + LLM"
  );
  if (input.cacheHit) {
    push("stream", "SSE Replay Stream", "gateway", input.streamMs, "cache_hit", "Replayed cached completion");
    push("log", "Async Log Flush", "storage", input.logWriteMs, "ok", "Partitioned log persisted");
    return { spans, totalMs: cursor, status: "cache_hit" };
  }
  if (input.ragMs > 0) {
    push("rag", "Hybrid Search (RRF)", "rag", input.ragMs, "ok", `pgvector + tsvector \u2192 ${input.citationsCount} chunks`);
  }
  if (input.primaryFailed) {
    push(
      "primary",
      `Primary: ${input.primaryProvider}`,
      "provider",
      input.primaryMs,
      "error",
      input.primaryError ?? "503 upstream timeout"
    );
    push(
      "cb",
      "Circuit Breaker",
      "gateway",
      4,
      "fallback",
      `Failover triggered \u2192 ${input.fallbackProvider ?? "openrouter"}`
    );
    push(
      "fallback",
      `Fallback: ${input.fallbackProvider ?? "openrouter"}`,
      "provider",
      input.fallbackMs ?? 240,
      "fallback",
      "Stream recovered on backup provider"
    );
    push("stream", "SSE Chunk Relay", "gateway", input.streamMs, "fallback", "Tokens streamed to client");
    push("log", "Async Log Flush", "storage", input.logWriteMs, "ok", "Fallback trace persisted");
    return { spans, totalMs: cursor, status: "fallback" };
  }
  push("primary", `Primary: ${input.primaryProvider}`, "provider", input.primaryMs, "ok", "Upstream 200 OK");
  push("stream", "SSE Chunk Relay", "gateway", input.streamMs, "ok", "Tokens streamed to client");
  push("log", "Async Log Flush", "storage", input.logWriteMs, "ok", "Partitioned trace persisted");
  return { spans, totalMs: cursor, status: "ok" };
}

// src/lib/pii.ts
var API_KEY_PATTERN = /\b(?:sk|gsk|or|pk|rk)[-_][A-Za-z0-9_-]{12,}\b/g;
var EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
var CARD_PATTERN = /\b(?:\d[ -]?){15,16}\b/g;
var PHONE_PATTERN = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,4}\)?[\s-]?)\d{3}[\s-]?\d{2}[\s-]?\d{2}\b/g;
var TAX_ID_PATTERN = /(?<![A-Za-zА-Яа-яЁё0-9])(?:INN|ИНН|TIN|PINFL|ПИНФЛ)(?:\s+[A-Za-zА-Яа-яЁё]{2,20})?[:\s#-]*(\d{9,14})(?![A-Za-zА-Яа-яЁё0-9])/gi;
function isLikelyCardNumber(raw) {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 15 || digits.length > 16) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}
function maskPii(input, enabled = true) {
  if (!enabled || !input) {
    return { masked: input, redactedCount: 0, matches: [] };
  }
  const matches = [];
  const counters = {
    api_key: 0,
    card: 0,
    email: 0,
    phone: 0,
    tax_id: 0
  };
  const nextToken = (type, original) => {
    counters[type] += 1;
    const label = type.toUpperCase();
    const token = `[${label}_${counters[type]}]`;
    matches.push({ type, original, token });
    return token;
  };
  let output = input;
  output = output.replace(API_KEY_PATTERN, (match) => nextToken("api_key", match));
  output = output.replace(TAX_ID_PATTERN, (full, digits) => {
    const token = nextToken("tax_id", digits);
    return full.replace(digits, token);
  });
  output = output.replace(CARD_PATTERN, (match) => {
    if (!isLikelyCardNumber(match)) return match;
    return nextToken("card", match.trim());
  });
  output = output.replace(EMAIL_PATTERN, (match) => nextToken("email", match));
  output = output.replace(PHONE_PATTERN, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length < 9 || digits.length > 15) return match;
    if (match.includes("[")) return match;
    return nextToken("phone", match.trim());
  });
  return {
    masked: output,
    redactedCount: matches.length,
    matches
  };
}

// src/lib/rag.ts
var STOP_WORDS = /* @__PURE__ */ new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "are",
  "was",
  "have",
  "has",
  "how",
  "can",
  "what",
  "when",
  "where",
  "into",
  "your",
  "our",
  "will",
  "\u043A\u0430\u043A",
  "\u0447\u0442\u043E",
  "\u0433\u0434\u0435",
  "\u043A\u043E\u0433\u0434\u0430",
  "\u0434\u043B\u044F",
  "\u0438\u043B\u0438",
  "\u043F\u0440\u0438",
  "\u0431\u0435\u0437",
  "\u043F\u043E\u0434",
  "\u043D\u0430\u0434",
  "\u044D\u0442\u043E",
  "\u0432\u0441\u0435",
  "\u0435\u0449\u0451",
  "\u0435\u0449\u0435",
  "\u0443\u0436\u0435",
  "\u0435\u0441\u043B\u0438",
  "\u0431\u044B\u0442\u044C",
  "\u0435\u0441\u0442\u044C",
  "\u043D\u0430\u0448",
  "\u0432\u0430\u0448",
  "\u043F\u043E",
  "\u043D\u0430",
  "\u0438\u0437",
  "\u043E\u0442",
  "\u0434\u043E",
  "\u043D\u0435",
  "\u0434\u0430"
]);
function tokenize(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, " ").split(/\s+/).filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}
function hashNgram(str, dims) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % dims;
}
function embedText(text, dims = 128) {
  const vec = new Float64Array(dims);
  const tokens = tokenize(text);
  for (const token of tokens) {
    vec[hashNgram(`w:${token}`, dims)] += 2.2;
    if (token.length >= 3) {
      for (let i = 0; i <= token.length - 3; i += 1) {
        const tri = token.slice(i, i + 3);
        vec[hashNgram(`c:${tri}`, dims)] += 1;
      }
    }
    if (token.length >= 4) {
      for (let i = 0; i <= token.length - 4; i += 1) {
        const quad = token.slice(i, i + 4);
        vec[hashNgram(`q:${quad}`, dims)] += 1.3;
      }
    }
  }
  let normSq = 0;
  for (let i = 0; i < dims; i += 1) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm === 0) return Array.from(vec);
  return Array.from(vec, (v) => v / norm);
}
function cosineSimilarity(a, b) {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
  }
  return dot;
}
function scoreLexical(query, chunkText, heading) {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return 0;
  const docTokens = tokenize(chunkText);
  const headingTokens = new Set(tokenize(heading));
  const freq = /* @__PURE__ */ new Map();
  for (const t of docTokens) {
    freq.set(t, (freq.get(t) ?? 0) + 1);
  }
  let score = 0;
  const docLen = Math.max(docTokens.length, 1);
  for (const q of qTokens) {
    const tf = freq.get(q) ?? 0;
    if (tf > 0) {
      const saturated = tf * 2.2 / (tf + 1.2 * (0.35 + 0.65 * (docLen / 45)));
      score += saturated;
    } else {
      for (const [dt, count] of freq.entries()) {
        if (q.length >= 4 && dt.length >= 4 && (dt.startsWith(q.slice(0, 4)) || q.startsWith(dt.slice(0, 4)))) {
          score += Math.min(count, 2) * 0.45;
          break;
        }
      }
    }
    if (headingTokens.has(q)) score += 1.4;
  }
  return Number(score.toFixed(4));
}
function allowedVisibilitiesForRole(role) {
  if (role === "owner") return ["public", "internal", "restricted"];
  if (role === "operator") return ["public", "internal"];
  if (role === "viewer") return ["public", "internal"];
  return ["public"];
}
function chunkDocument(doc) {
  const sections = doc.content.split(/\n(?=##\s+)/).map((s) => s.trim()).filter(Boolean);
  if (sections.length === 0) return [];
  return sections.map((section, idx) => {
    const lines = section.split("\n");
    const first = lines[0] ?? "";
    const isHeading = first.startsWith("#");
    const heading = isHeading ? first.replace(/^#+\s*/, "").trim() : doc.title;
    const content = isHeading ? lines.slice(1).join("\n").trim() || first : section;
    return {
      id: `${doc.id}-c${idx + 1}`,
      documentId: doc.id,
      tenantId: doc.tenantId,
      index: idx,
      heading,
      content,
      visibility: doc.visibility
    };
  });
}
function hybridSearchRRF(documents2, chunks2, options) {
  const topK = options.topK ?? 4;
  const rrfK = options.rrfK ?? 40;
  const allowedVis = new Set(allowedVisibilitiesForRole(options.role));
  const docMap = new Map(
    documents2.filter((d) => d.tenantId === options.tenantId && d.status === "indexed" && allowedVis.has(d.visibility)).map((d) => [d.id, d])
  );
  const eligibleChunks = chunks2.filter((c) => c.tenantId === options.tenantId && docMap.has(c.documentId));
  if (eligibleChunks.length === 0 || !options.query.trim()) {
    return [];
  }
  const queryVec = embedText(options.query);
  const scored = eligibleChunks.map((chunk) => {
    const lexicalScore = scoreLexical(options.query, chunk.content, chunk.heading);
    const vectorScore = cosineSimilarity(queryVec, embedText(`${chunk.heading} ${chunk.content}`));
    return { chunk, lexicalScore, vectorScore };
  });
  const lexicalOrder = [...scored].sort((a, b) => b.lexicalScore - a.lexicalScore);
  const vectorOrder = [...scored].sort((a, b) => b.vectorScore - a.vectorScore);
  const lexRankMap = /* @__PURE__ */ new Map();
  lexicalOrder.forEach((item, idx) => lexRankMap.set(item.chunk.id, idx + 1));
  const vecRankMap = /* @__PURE__ */ new Map();
  vectorOrder.forEach((item, idx) => vecRankMap.set(item.chunk.id, idx + 1));
  const fused = scored.map((item) => {
    const lexicalRank = lexRankMap.get(item.chunk.id) ?? 99;
    const vectorRank = vecRankMap.get(item.chunk.id) ?? 99;
    const rrfScore = 1 / (rrfK + lexicalRank) + 1 / (rrfK + vectorRank);
    const doc = docMap.get(item.chunk.documentId);
    const snippet = item.chunk.content.length > 220 ? `${item.chunk.content.slice(0, 217).trim()}...` : item.chunk.content;
    return {
      documentId: doc.id,
      chunkId: item.chunk.id,
      title: doc.title,
      heading: item.chunk.heading,
      snippet,
      score: Number(Math.min(0.99, item.vectorScore * 0.55 + (item.lexicalScore > 0 ? 0.35 : 0.05) + rrfScore * 3.5).toFixed(3)),
      lexicalScore: Number(item.lexicalScore.toFixed(2)),
      vectorScore: Number(item.vectorScore.toFixed(3)),
      lexicalRank,
      vectorRank,
      rrfScore: Number(rrfScore.toFixed(5)),
      visibility: doc.visibility
    };
  }).filter((r) => r.lexicalScore > 0 || r.vectorScore > 0.11).sort((a, b) => b.rrfScore - a.rrfScore);
  return fused.slice(0, topK);
}

// src/lib/seed.ts
var SEED_TENANTS = [
  {
    id: "tnt_acme",
    slug: "acme-logistics",
    name: "Acme Logistics",
    region: "eu-central-1",
    plan: "Enterprise",
    rpmLimit: 120,
    widgetTitle: {
      ru: "\u041F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u0430 Acme Logistics",
      en: "Acme Logistics Support"
    },
    widgetGreeting: {
      ru: "\u041F\u043E\u0434\u0441\u043A\u0430\u0436\u0443 \u043F\u043E \u0442\u0430\u043C\u043E\u0436\u043D\u0435, \u0441\u0440\u043E\u043A\u0430\u043C \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438, \u0432\u043E\u0437\u0432\u0440\u0430\u0442\u0430\u043C \u0438 API-\u0438\u043D\u0442\u0435\u0433\u0440\u0430\u0446\u0438\u0438.",
      en: "Ask me about customs clearance, shipping SLAs, claims, or API webhooks."
    },
    accentNote: "Tashkent / Frankfurt corridor"
  },
  {
    id: "tnt_nordic",
    slug: "nordic-pay",
    name: "Nordic Pay",
    region: "eu-north-1",
    plan: "Growth",
    rpmLimit: 60,
    widgetTitle: {
      ru: "\u041F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u0430 Nordic Pay",
      en: "Nordic Pay Support"
    },
    widgetGreeting: {
      ru: "\u041F\u043E\u043C\u043E\u0433\u0443 \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u0442\u044C\u0441\u044F \u0441 \u0432\u043E\u0437\u0432\u0440\u0430\u0442\u0430\u043C\u0438, \u043A\u043E\u043C\u0438\u0441\u0441\u0438\u044F\u043C\u0438, 3DS \u0438 \u0432\u0435\u0431\u0445\u0443\u043A\u0430\u043C\u0438.",
      en: "I can help with refunds, settlement fees, 3DS rules, and webhooks."
    },
    accentNote: "SEPA & Card acquiring"
  },
  {
    id: "tnt_silkroad",
    slug: "silkroad-cloud",
    name: "SilkRoad Cloud",
    region: "me-central-1",
    plan: "Starter",
    rpmLimit: 40,
    widgetTitle: {
      ru: "\u041F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u0430 SilkRoad Cloud",
      en: "SilkRoad Cloud Support"
    },
    widgetGreeting: {
      ru: "\u041E\u0442\u0432\u0435\u0447\u0443 \u043D\u0430 \u0432\u043E\u043F\u0440\u043E\u0441\u044B \u043F\u043E \u043A\u043B\u0430\u0441\u0442\u0435\u0440\u0430\u043C PostgreSQL, \u0431\u044D\u043A\u0430\u043F\u0430\u043C \u0438 \u043B\u0438\u043C\u0438\u0442\u0430\u043C CPU.",
      en: "Ask about PostgreSQL clusters, automated backups, and CPU quotas."
    },
    accentNote: "Managed Postgres & Redis"
  }
];
var DEFAULT_GATEWAY_CONFIG = {
  mode: "mock",
  primaryProvider: "groq",
  fallbackProvider: "openrouter",
  simulateFailure: false,
  piiMaskingEnabled: true,
  cacheEnabled: true,
  cacheTtlSec: 300,
  failureThreshold: 2,
  resetTimeoutSec: 20,
  rateLimitRpm: 60
};
var MCP_TOOLS = [
  {
    name: "kb.search",
    description: {
      ru: "\u0413\u0438\u0431\u0440\u0438\u0434\u043D\u044B\u0439 \u043F\u043E\u0438\u0441\u043A (pgvector + tsvector, RRF) \u043F\u043E \u0431\u0430\u0437\u0435 \u0437\u043D\u0430\u043D\u0438\u0439 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0433\u043E \u0442\u0435\u043D\u0430\u043D\u0442\u0430.",
      en: "Hybrid search (pgvector + tsvector, RRF) scoped to the active tenant."
    },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (RU or EN)" },
        topK: { type: "number", default: 3 }
      },
      required: ["query"]
    }
  },
  {
    name: "kb.get_document",
    description: {
      ru: "\u0412\u043E\u0437\u0432\u0440\u0430\u0449\u0430\u0435\u0442 \u043F\u043E\u043B\u043D\u044B\u0439 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442 \u0438 \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0435 \u0434\u043E\u0441\u0442\u0443\u043F\u0430 \u0441 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u043E\u0439 RLS.",
      en: "Fetches full document text and access metadata under RLS."
    },
    inputSchema: {
      type: "object",
      properties: {
        documentId: { type: "string" }
      },
      required: ["documentId"]
    }
  },
  {
    name: "ticket.create",
    description: {
      ru: "\u0421\u043E\u0437\u0434\u0430\u0451\u0442 \u0442\u0438\u043A\u0435\u0442 \u0432 Control Plane (Helpdesk) \u043E\u0442 \u0438\u043C\u0435\u043D\u0438 \u0438\u043D\u0442\u0435\u0433\u0440\u0430\u0446\u0438\u0438 \u0438\u043B\u0438 \u0430\u0441\u0441\u0438\u0441\u0442\u0435\u043D\u0442\u0430.",
      en: "Creates a Helpdesk ticket inside the Control Plane for the active tenant."
    },
    inputSchema: {
      type: "object",
      properties: {
        subject: { type: "string" },
        customerEmail: { type: "string" },
        message: { type: "string" },
        priority: { type: "string", enum: ["low", "normal", "high", "urgent"] }
      },
      required: ["subject", "message"]
    }
  },
  {
    name: "gateway.status",
    description: {
      ru: "\u0412\u043E\u0437\u0432\u0440\u0430\u0449\u0430\u0435\u0442 \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435 Circuit Breaker, \u043B\u0438\u043C\u0438\u0442\u044B \u0438 \u0440\u0435\u0436\u0438\u043C \u043F\u0440\u043E\u0432\u0430\u0439\u0434\u0435\u0440\u043E\u0432 \u0448\u043B\u044E\u0437\u0430.",
      en: "Returns Circuit Breaker state, rate limit headroom, and provider routing mode."
    },
    inputSchema: {
      type: "object",
      properties: {}
    }
  }
];
var RAW_DOCUMENTS = [
  // Acme Logistics
  {
    id: "doc_acme_sla",
    tenantId: "tnt_acme",
    title: "\u0420\u0435\u0433\u043B\u0430\u043C\u0435\u043D\u0442 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u0438 SLA",
    sourcePath: "kb/acme/shipping-sla.md",
    category: "Logistics",
    visibility: "public",
    status: "indexed",
    updatedAt: "2026-12-18T09:15:00Z",
    content: `## \u042D\u043A\u0441\u043F\u0440\u0435\u0441\u0441-\u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0430 \u0438 \u0441\u0440\u043E\u043A\u0438
\u0421\u0440\u043E\u043A \u044D\u043A\u0441\u043F\u0440\u0435\u0441\u0441-\u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u043F\u043E \u043C\u0430\u0440\u0448\u0440\u0443\u0442\u0443 \u0422\u0430\u0448\u043A\u0435\u043D\u0442 \u2014 \u0424\u0440\u0430\u043D\u043A\u0444\u0443\u0440\u0442 \u0441\u043E\u0441\u0442\u0430\u0432\u043B\u044F\u0435\u0442 3\u20135 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u0435\u0439 \u0441 \u043C\u043E\u043C\u0435\u043D\u0442\u0430 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F \u043D\u0430\u043A\u043B\u0430\u0434\u043D\u043E\u0439. \u0421\u0442\u0430\u043D\u0434\u0430\u0440\u0442\u043D\u0430\u044F \u043A\u043E\u043D\u0441\u043E\u043B\u0438\u0434\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u0430\u044F \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0430 \u0437\u0430\u043D\u0438\u043C\u0430\u0435\u0442 8\u201312 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u0435\u0439.

## \u041A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u044F \u0437\u0430 \u0437\u0430\u0434\u0435\u0440\u0436\u043A\u0443
\u0415\u0441\u043B\u0438 \u0437\u0430\u0434\u0435\u0440\u0436\u043A\u0430 \u043F\u0440\u0435\u0432\u044B\u0441\u0438\u043B\u0430 2 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u044F \u043F\u043E \u0432\u0438\u043D\u0435 \u043F\u0435\u0440\u0435\u0432\u043E\u0437\u0447\u0438\u043A\u0430, \u043A\u043B\u0438\u0435\u043D\u0442 \u043F\u043E\u043B\u0443\u0447\u0430\u0435\u0442 \u043A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u044E 15% \u043E\u0442 \u0441\u0442\u043E\u0438\u043C\u043E\u0441\u0442\u0438 \u0442\u0430\u0440\u0438\u0444\u0430 \u0432 \u0432\u0438\u0434\u0435 \u043A\u0440\u0435\u0434\u0438\u0442-\u043D\u043E\u0442\u044B. \u0414\u043B\u044F \u0437\u0430\u043F\u0443\u0441\u043A\u0430 \u043A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u0438 \u0443\u043A\u0430\u0436\u0438\u0442\u0435 \u043D\u043E\u043C\u0435\u0440 AWB \u0438 \u0434\u0430\u0442\u0443 \u0441\u0434\u0430\u0447\u0438 \u0433\u0440\u0443\u0437\u0430.

## \u0422\u0440\u0435\u043A\u0438\u043D\u0433 \u0438 \u0441\u0442\u0430\u0442\u0443\u0441\u044B
\u0421\u0442\u0430\u0442\u0443\u0441 \u043E\u0431\u043D\u043E\u0432\u043B\u044F\u0435\u0442\u0441\u044F \u043A\u0430\u0436\u0434\u044B\u0435 2 \u0447\u0430\u0441\u0430 \u0447\u0435\u0440\u0435\u0437 \u0432\u0435\u0431\u0445\u0443\u043A shipment.status_changed. \u041F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u0442\u0441\u044F \u043F\u043E\u0434\u043F\u0438\u0441\u044C HMAC-SHA256 \u0432 \u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043A\u0435 X-Acme-Signature.`
  },
  {
    id: "doc_acme_customs",
    tenantId: "tnt_acme",
    title: "\u0422\u0430\u043C\u043E\u0436\u0435\u043D\u043D\u043E\u0435 \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u0435 \u0438 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u044B",
    sourcePath: "kb/acme/customs-rules.md",
    category: "Customs",
    visibility: "public",
    status: "indexed",
    updatedAt: "2026-12-19T14:40:00Z",
    content: `## \u041E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u044B\u0439 \u043F\u0430\u043A\u0435\u0442 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u043E\u0432
\u0414\u043B\u044F \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u043D\u043E\u0439 \u043E\u0442\u043F\u0440\u0430\u0432\u043A\u0438 \u0442\u0440\u0435\u0431\u0443\u044E\u0442\u0441\u044F \u043A\u043E\u043C\u043C\u0435\u0440\u0447\u0435\u0441\u043A\u0438\u0439 \u0438\u043D\u0432\u043E\u0439\u0441 (Commercial Invoice), \u0443\u043F\u0430\u043A\u043E\u0432\u043E\u0447\u043D\u044B\u0439 \u043B\u0438\u0441\u0442 (Packing List) \u0438 \u043A\u043E\u0434 \u0422\u041D \u0412\u042D\u0414 (HS Code) \u0434\u043B\u044F \u043A\u0430\u0436\u0434\u043E\u0439 \u043F\u043E\u0437\u0438\u0446\u0438\u0438. \u0421\u0443\u043C\u043C\u0430 \u0432 \u0438\u043D\u0432\u043E\u0439\u0441\u0435 \u0434\u043E\u043B\u0436\u043D\u0430 \u0441\u043E\u0432\u043F\u0430\u0434\u0430\u0442\u044C \u0441 \u043A\u043E\u043D\u0442\u0440\u0430\u043A\u0442\u043E\u043C.

## \u041F\u0440\u0438\u0447\u0438\u043D\u044B \u0437\u0430\u0434\u0435\u0440\u0436\u043A\u0438 \u043D\u0430 \u0433\u0440\u0430\u043D\u0438\u0446\u0435
\u041E\u0441\u043D\u043E\u0432\u043D\u044B\u0435 \u043F\u0440\u0438\u0447\u0438\u043D\u044B \u0443\u0434\u0435\u0440\u0436\u0430\u043D\u0438\u044F \u0433\u0440\u0443\u0437\u0430: \u043D\u0435\u043F\u043E\u043B\u043D\u043E\u0435 \u043E\u043F\u0438\u0441\u0430\u043D\u0438\u0435 \u0442\u043E\u0432\u0430\u0440\u0430, \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0438\u0435 \u0441\u0435\u0440\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u0430 \u043F\u0440\u043E\u0438\u0441\u0445\u043E\u0436\u0434\u0435\u043D\u0438\u044F \u0421\u0422-1 \u0434\u043B\u044F \u043B\u044C\u0433\u043E\u0442\u043D\u043E\u0439 \u043F\u043E\u0448\u043B\u0438\u043D\u044B \u0438 \u043D\u0435\u0432\u0435\u0440\u043D\u044B\u0439 \u0418\u041D\u041D \u043F\u043E\u043B\u0443\u0447\u0430\u0442\u0435\u043B\u044F.

## \u0421\u0440\u043E\u043A \u043F\u043E\u0434\u0430\u0447\u0438 \u0438\u0441\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0439
\u0421\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0439 \u0438\u043D\u0432\u043E\u0439\u0441 \u043D\u0435\u043E\u0431\u0445\u043E\u0434\u0438\u043C\u043E \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u0432 \u043A\u0430\u0431\u0438\u043D\u0435\u0442 \u0432 \u0442\u0435\u0447\u0435\u043D\u0438\u0435 48 \u0447\u0430\u0441\u043E\u0432, \u0438\u043D\u0430\u0447\u0435 \u043D\u0430\u0447\u0438\u0441\u043B\u044F\u0435\u0442\u0441\u044F \u0445\u0440\u0430\u043D\u0435\u043D\u0438\u0435 \u043D\u0430 \u0421\u0412\u0425 \u043F\u043E \u0441\u0442\u0430\u0432\u043A\u0435 $18 \u0437\u0430 \u043F\u0430\u043B\u043B\u0435\u0442\u0443 \u0432 \u0441\u0443\u0442\u043A\u0438.`
  },
  {
    id: "doc_acme_claims",
    tenantId: "tnt_acme",
    title: "\u0412\u043D\u0443\u0442\u0440\u0435\u043D\u043D\u0438\u0439 \u043F\u043E\u0440\u044F\u0434\u043E\u043A \u043F\u0440\u0435\u0442\u0435\u043D\u0437\u0438\u0439 \u0438 \u044D\u0441\u043A\u0430\u043B\u0430\u0446\u0438\u0439",
    sourcePath: "kb/acme/internal-claims.md",
    category: "Operations",
    visibility: "internal",
    status: "indexed",
    updatedAt: "2026-12-20T11:20:00Z",
    content: `## \u041F\u043E\u0440\u043E\u0433\u0438 \u043E\u0434\u043E\u0431\u0440\u0435\u043D\u0438\u044F \u043E\u043F\u0435\u0440\u0430\u0442\u043E\u0440\u043E\u043C
\u041E\u043F\u0435\u0440\u0430\u0442\u043E\u0440 \u043F\u0435\u0440\u0432\u043E\u0439 \u043B\u0438\u043D\u0438\u0438 \u043C\u043E\u0436\u0435\u0442 \u0441\u0430\u043C\u043E\u0441\u0442\u043E\u044F\u0442\u0435\u043B\u044C\u043D\u043E \u043E\u0434\u043E\u0431\u0440\u0438\u0442\u044C \u0432\u043E\u0437\u0432\u0440\u0430\u0442 \u0434\u043E $250 \u043F\u0440\u0438 \u043D\u0430\u043B\u0438\u0447\u0438\u0438 \u0444\u043E\u0442\u043E \u043F\u043E\u0432\u0440\u0435\u0436\u0434\u0451\u043D\u043D\u043E\u0439 \u0443\u043F\u0430\u043A\u043E\u0432\u043A\u0438 \u0438 \u0430\u043A\u0442\u0430 \u0440\u0430\u0441\u0445\u043E\u0436\u0434\u0435\u043D\u0438\u0439. \u0421\u0443\u043C\u043C\u044B \u043E\u0442 $250 \u0434\u043E $2 000 \u0442\u0440\u0435\u0431\u0443\u044E\u0442 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F \u0441\u0442\u0430\u0440\u0448\u0435\u0433\u043E \u043B\u043E\u0433\u0438\u0441\u0442\u0430.

## \u041F\u0440\u0438\u043E\u0440\u0438\u0442\u0435\u0442 \u0444\u0430\u0440\u043C\u0430\u0446\u0435\u0432\u0442\u0438\u0447\u0435\u0441\u043A\u0438\u0445 \u0438 \u0445\u0440\u0443\u043F\u043A\u0438\u0445 \u0433\u0440\u0443\u0437\u043E\u0432
\u041F\u0440\u0435\u0442\u0435\u043D\u0437\u0438\u0438 \u043F\u043E \u0442\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u043D\u044B\u043C \u0433\u0440\u0443\u0437\u0430\u043C \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438 \u043F\u043E\u043B\u0443\u0447\u0430\u044E\u0442 \u043F\u0440\u0438\u043E\u0440\u0438\u0442\u0435\u0442 urgent \u0438 \u044D\u0441\u043A\u0430\u043B\u0438\u0440\u0443\u044E\u0442\u0441\u044F \u0434\u0435\u0436\u0443\u0440\u043D\u043E\u043C\u0443 \u0434\u0438\u0441\u043F\u0435\u0442\u0447\u0435\u0440\u0443 \u0432 \u0442\u0435\u0447\u0435\u043D\u0438\u0435 15 \u043C\u0438\u043D\u0443\u0442.`
  },
  {
    id: "doc_acme_tariff",
    tenantId: "tnt_acme",
    title: "\u0417\u0430\u043A\u0440\u044B\u0442\u0430\u044F \u043C\u0430\u0442\u0440\u0438\u0446\u0430 \u043F\u0430\u0440\u0442\u043D\u0451\u0440\u0441\u043A\u0438\u0445 \u0441\u043A\u0438\u0434\u043E\u043A 2027",
    sourcePath: "kb/acme/restricted-rates.md",
    category: "Finance",
    visibility: "restricted",
    status: "indexed",
    updatedAt: "2026-12-21T08:00:00Z",
    content: `## \u0423\u0441\u043B\u043E\u0432\u0438\u044F \u0434\u043B\u044F \u043A\u043B\u044E\u0447\u0435\u0432\u044B\u0445 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u043E\u0432
\u041A\u043B\u0438\u0435\u043D\u0442\u044B \u0441 \u043E\u0431\u044A\u0451\u043C\u043E\u043C \u043E\u0442 40 \u0442\u043E\u043D\u043D \u0432 \u043A\u0432\u0430\u0440\u0442\u0430\u043B \u043F\u043E\u043B\u0443\u0447\u0430\u044E\u0442 \u0441\u043A\u0438\u0434\u043A\u0443 18% \u043D\u0430 \u0431\u0430\u0437\u043E\u0432\u044B\u0439 \u0444\u0440\u0430\u0445\u0442 \u0438 \u0431\u0435\u0441\u043F\u043B\u0430\u0442\u043D\u043E\u0435 \u0441\u0442\u0440\u0430\u0445\u043E\u0432\u0430\u043D\u0438\u0435 \u0434\u043E $50 000. \u0414\u043E\u0441\u0442\u0443\u043F\u043D\u043E \u0442\u043E\u043B\u044C\u043A\u043E \u0432\u043B\u0430\u0434\u0435\u043B\u044C\u0446\u0443 \u0442\u0435\u043D\u0430\u043D\u0442\u0430 \u0434\u043B\u044F \u0441\u043E\u0433\u043B\u0430\u0441\u043E\u0432\u0430\u043D\u0438\u044F \u043A\u043E\u043D\u0442\u0440\u0430\u043A\u0442\u043E\u0432.`
  },
  // Nordic Pay
  {
    id: "doc_nordic_refunds",
    tenantId: "tnt_nordic",
    title: "Refund & Chargeback Policy",
    sourcePath: "kb/nordic/refund-policy.md",
    category: "Payments",
    visibility: "public",
    status: "indexed",
    updatedAt: "2026-12-17T16:10:00Z",
    content: `## Refund processing timeline
Full and partial refunds initiated via POST /v1/refunds settle within 1\u20133 business days for SEPA Instant and 3\u20135 business days for card schemes (Visa, Mastercard).

## Fee treatment on refunds
The original acquiring commission is retained on card refunds initiated more than 24 hours after capture. Same-day voids before settlement batch cut-off (22:00 CET) carry zero fee.

## Chargeback evidence window
Merchants must upload proof of delivery and customer communication within 7 calendar days of a dispute.received webhook.`
  },
  {
    id: "doc_nordic_webhooks",
    tenantId: "tnt_nordic",
    title: "Webhooks, Retries & Idempotency",
    sourcePath: "kb/nordic/webhooks.md",
    category: "API",
    visibility: "public",
    status: "indexed",
    updatedAt: "2026-12-20T10:05:00Z",
    content: `## Signature verification
Verify every incoming webhook using HMAC-SHA256 over the raw request body with the tenant signing secret and compare against the X-Nordic-Signature header in constant time.

## Retry backoff schedule
Non-2xx responses are retried up to 6 times with exponential backoff: 1m, 5m, 15m, 1h, 4h, and 12h. Include an Idempotency-Key header on all payment mutations.`
  },
  {
    id: "doc_nordic_risk",
    tenantId: "tnt_nordic",
    title: "Internal Risk & 3DS Override Guide",
    sourcePath: "kb/nordic/risk-internal.md",
    category: "Compliance",
    visibility: "internal",
    status: "indexed",
    updatedAt: "2026-12-21T07:30:00Z",
    content: `## Manual review thresholds
Transactions above EUR 2 500 with billing/IP country mismatch trigger mandatory 3DS2 challenge. Operators may whitelist verified corporate BINs after KYB check approval.`
  },
  // SilkRoad Cloud
  {
    id: "doc_silk_pg",
    tenantId: "tnt_silkroad",
    title: "PostgreSQL Backups & Point-in-Time Recovery",
    sourcePath: "kb/silkroad/postgres-pitr.md",
    category: "Databases",
    visibility: "public",
    status: "indexed",
    updatedAt: "2026-12-19T12:00:00Z",
    content: `## Automated backup retention
Starter clusters retain daily snapshots for 7 days. Growth and Enterprise plans include continuous WAL archiving with Point-in-Time Recovery (PITR) up to 30 days.

## Enabling pgvector and tsvector
Run CREATE EXTENSION IF NOT EXISTS vector; in your primary database. Russian and English full-text search dictionaries are pre-installed on PostgreSQL 16+.`
  },
  {
    id: "doc_silk_quota",
    tenantId: "tnt_silkroad",
    title: "CPU Quotas & Autoscaling Limits",
    sourcePath: "kb/silkroad/quotas.md",
    category: "Infrastructure",
    visibility: "public",
    status: "indexed",
    updatedAt: "2026-12-20T15:30:00Z",
    content: `## Burst credits and throttling
Starter instances include 2 vCPU burst credits for up to 15 minutes during traffic spikes. Sustained CPU utilization above 90% triggers read-replica recommendation alerts.

## Scale-to-zero behavior
Development branches automatically suspend after 5 minutes of inactivity and wake in under 900 ms on the next incoming TCP connection.`
  }
];
var SEED_DOCUMENTS = RAW_DOCUMENTS.map((doc) => {
  const chunks2 = chunkDocument({
    id: doc.id,
    tenantId: doc.tenantId,
    title: doc.title,
    visibility: doc.visibility,
    content: doc.content
  });
  return { ...doc, chunkCount: chunks2.length };
});
var SEED_CHUNKS = SEED_DOCUMENTS.flatMap(
  (doc) => chunkDocument({
    id: doc.id,
    tenantId: doc.tenantId,
    title: doc.title,
    visibility: doc.visibility,
    content: doc.content
  })
);
var SEED_TICKETS = [
  {
    id: "tkt_acme_101",
    tenantId: "tnt_acme",
    code: "ACM-418",
    subject: "\u0417\u0430\u0434\u0435\u0440\u0436\u043A\u0430 \u043D\u0430 \u0442\u0430\u043C\u043E\u0436\u043D\u0435 \u0438 \u043A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u044F \u043F\u043E AWB-88412",
    customerName: "\u0422\u0438\u043C\u0443\u0440 \u041A\u0430\u0440\u0438\u043C\u043E\u0432",
    customerEmail: "t.karimov@orienttrade.uz",
    channel: "email",
    status: "pending_review",
    priority: "high",
    createdAt: "2026-12-22T02:14:00Z",
    updatedAt: "2026-12-22T03:05:00Z",
    messages: [
      {
        id: "msg_a1",
        author: "customer",
        authorName: "\u0422\u0438\u043C\u0443\u0440 \u041A\u0430\u0440\u0438\u043C\u043E\u0432",
        body: "\u0417\u0434\u0440\u0430\u0432\u0441\u0442\u0432\u0443\u0439\u0442\u0435! \u0413\u0440\u0443\u0437 AWB-88412 \u0437\u0430\u0434\u0435\u0440\u0436\u0430\u043B\u0441\u044F \u043D\u0430 3 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u044F \u043F\u043E \u043C\u0430\u0440\u0448\u0440\u0443\u0442\u0443 \u0422\u0430\u0448\u043A\u0435\u043D\u0442 \u2014 \u0424\u0440\u0430\u043D\u043A\u0444\u0443\u0440\u0442. \u0418\u041D\u041D \u043F\u043E\u043B\u0443\u0447\u0430\u0442\u0435\u043B\u044F: 305412899. \u041F\u043E\u0434\u0441\u043A\u0430\u0436\u0438\u0442\u0435, \u043A\u0430\u043A \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u044C \u043A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u044E \u0438 \u043A\u0430\u043A\u0438\u0435 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u044B \u0434\u043E\u0441\u043B\u0430\u0442\u044C? \u041C\u043E\u0439 \u0442\u0435\u043B\u0435\u0444\u043E\u043D +998 90 455 12 34.",
        createdAt: "2026-12-22T02:14:00Z"
      }
    ]
  },
  {
    id: "tkt_acme_102",
    tenantId: "tnt_acme",
    code: "ACM-421",
    subject: "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043F\u043E\u0434\u043F\u0438\u0441\u0438 \u0432\u0435\u0431\u0445\u0443\u043A\u0430 shipment.status_changed",
    customerName: "\u0415\u043B\u0435\u043D\u0430 \u0421\u043E\u043A\u043E\u043B\u043E\u0432\u0430",
    customerEmail: "dev@logipulse.de",
    channel: "widget",
    status: "open",
    priority: "normal",
    createdAt: "2026-12-22T03:20:00Z",
    updatedAt: "2026-12-22T03:20:00Z",
    messages: [
      {
        id: "msg_a2",
        author: "customer",
        authorName: "\u0415\u043B\u0435\u043D\u0430 \u0421\u043E\u043A\u043E\u043B\u043E\u0432\u0430",
        body: "\u041A\u0430\u043A\u0438\u043C \u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043A\u043E\u043C \u0438 \u0430\u043B\u0433\u043E\u0440\u0438\u0442\u043C\u043E\u043C \u043F\u043E\u0434\u043F\u0438\u0441\u044B\u0432\u0430\u0435\u0442\u0441\u044F \u0432\u0435\u0431\u0445\u0443\u043A \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u0441\u0442\u0430\u0442\u0443\u0441\u0430 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u0438 \u043A\u0430\u043A \u0447\u0430\u0441\u0442\u043E \u043E\u043D \u043E\u0442\u043F\u0440\u0430\u0432\u043B\u044F\u0435\u0442\u0441\u044F?",
        createdAt: "2026-12-22T03:20:00Z"
      }
    ]
  },
  {
    id: "tkt_acme_103",
    tenantId: "tnt_acme",
    code: "ACM-412",
    subject: "\u041F\u043E\u0432\u0440\u0435\u0436\u0434\u0435\u043D\u0438\u0435 \u0443\u043F\u0430\u043A\u043E\u0432\u043A\u0438 \u043D\u0430 \u0441\u0443\u043C\u043C\u0435 $180",
    customerName: "\u0410\u0440\u0442\u0451\u043C \u0412\u043E\u043B\u043A\u043E\u0432",
    customerEmail: "a.volkov@meridian.kz",
    channel: "api",
    status: "resolved",
    priority: "normal",
    createdAt: "2026-12-21T12:10:00Z",
    updatedAt: "2026-12-21T14:02:00Z",
    messages: [
      {
        id: "msg_a3",
        author: "customer",
        authorName: "\u0410\u0440\u0442\u0451\u043C \u0412\u043E\u043B\u043A\u043E\u0432",
        body: "\u041F\u0440\u0438 \u043F\u0440\u0438\u0451\u043C\u043A\u0435 \u043A\u043E\u0440\u043E\u0431\u043A\u0438 \u0435\u0441\u0442\u044C \u0432\u043C\u044F\u0442\u0438\u043D\u0430, \u0443\u0449\u0435\u0440\u0431 $180. \u041F\u0440\u0438\u043A\u0440\u0435\u043F\u0438\u043B\u0438 \u0444\u043E\u0442\u043E \u0438 \u0430\u043A\u0442 \u0440\u0430\u0441\u0445\u043E\u0436\u0434\u0435\u043D\u0438\u0439.",
        createdAt: "2026-12-21T12:10:00Z"
      },
      {
        id: "msg_a4",
        author: "operator",
        authorName: "\u0414\u0438\u043D\u0430\u0440\u0430 \u0410.",
        body: "\u0412\u043E\u0437\u0432\u0440\u0430\u0442 $180 \u043E\u0434\u043E\u0431\u0440\u0435\u043D \u0432 \u0440\u0430\u043C\u043A\u0430\u0445 \u043B\u0438\u043C\u0438\u0442\u0430 \u043E\u043F\u0435\u0440\u0430\u0442\u043E\u0440\u0430 \u043F\u0435\u0440\u0432\u043E\u0439 \u043B\u0438\u043D\u0438\u0438 (\u0434\u043E $250). \u041A\u0440\u0435\u0434\u0438\u0442-\u043D\u043E\u0442\u0430 \u0441\u0444\u043E\u0440\u043C\u0438\u0440\u043E\u0432\u0430\u043D\u0430.",
        createdAt: "2026-12-21T14:02:00Z",
        aiAssisted: true
      }
    ]
  },
  // Nordic Pay
  {
    id: "tkt_nordic_201",
    tenantId: "tnt_nordic",
    code: "NDP-109",
    subject: "Refund settlement fee after 24 hours",
    customerName: "Henrik Lindholm",
    customerEmail: "henrik@fjordshop.se",
    channel: "email",
    status: "open",
    priority: "high",
    createdAt: "2026-12-22T01:40:00Z",
    updatedAt: "2026-12-22T01:40:00Z",
    messages: [
      {
        id: "msg_n1",
        author: "customer",
        authorName: "Henrik Lindholm",
        body: "We refunded a Visa order 30 hours after capture and noticed the acquiring fee was retained. Can you clarify the timeline and same-day void rules? Contact: +46 70 123 45 67.",
        createdAt: "2026-12-22T01:40:00Z"
      }
    ]
  },
  {
    id: "tkt_nordic_202",
    tenantId: "tnt_nordic",
    code: "NDP-112",
    subject: "Webhook retry backoff schedule",
    customerName: "Maja Berg",
    customerEmail: "maja@krono.no",
    channel: "widget",
    status: "pending_review",
    priority: "normal",
    createdAt: "2026-12-22T03:00:00Z",
    updatedAt: "2026-12-22T03:05:00Z",
    messages: [
      {
        id: "msg_n2",
        author: "customer",
        authorName: "Maja Berg",
        body: "Our endpoint returned 502 for 10 minutes. How many times will Nordic Pay retry webhooks and which header should we verify?",
        createdAt: "2026-12-22T03:00:00Z"
      }
    ]
  },
  // SilkRoad Cloud
  {
    id: "tkt_silk_301",
    tenantId: "tnt_silkroad",
    code: "SRC-077",
    subject: "Enable pgvector and PITR backups",
    customerName: "\u0410\u0437\u0438\u0437 \u0420\u0430\u0445\u0438\u043C\u043E\u0432",
    customerEmail: "aziz@devstack.uz",
    channel: "widget",
    status: "open",
    priority: "normal",
    createdAt: "2026-12-22T02:50:00Z",
    updatedAt: "2026-12-22T02:50:00Z",
    messages: [
      {
        id: "msg_s1",
        author: "customer",
        authorName: "\u0410\u0437\u0438\u0437 \u0420\u0430\u0445\u0438\u043C\u043E\u0432",
        body: "\u041A\u0430\u043A \u0432\u043A\u043B\u044E\u0447\u0438\u0442\u044C pgvector \u043D\u0430 \u043A\u043B\u0430\u0441\u0442\u0435\u0440\u0435 PostgreSQL 16 \u0438 \u0441\u043A\u043E\u043B\u044C\u043A\u043E \u0434\u043D\u0435\u0439 \u0445\u0440\u0430\u043D\u044F\u0442\u0441\u044F \u0441\u043D\u0430\u043F\u0448\u043E\u0442\u044B \u043D\u0430 \u0442\u0430\u0440\u0438\u0444\u0435 Starter?",
        createdAt: "2026-12-22T02:50:00Z"
      }
    ]
  }
];
var SEED_EVAL_CASES = [
  {
    id: "eval_acme_1",
    tenantId: "tnt_acme",
    question: "\u041A\u0430\u043A\u0430\u044F \u043A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u044F \u043F\u043E\u043B\u043E\u0436\u0435\u043D\u0430 \u0437\u0430 \u0437\u0430\u0434\u0435\u0440\u0436\u043A\u0443 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u0441\u0432\u044B\u0448\u0435 2 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u0435\u0439?",
    expectedDocIds: ["doc_acme_sla"],
    mustContain: ["15%", "\u043A\u0440\u0435\u0434\u0438\u0442", "awb"],
    category: "SLA"
  },
  {
    id: "eval_acme_2",
    tenantId: "tnt_acme",
    question: "\u041A\u0430\u043A\u0438\u0435 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u044B \u043E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u044B \u0434\u043B\u044F \u0442\u0430\u043C\u043E\u0436\u0435\u043D\u043D\u043E\u0433\u043E \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u044F \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430?",
    expectedDocIds: ["doc_acme_customs"],
    mustContain: ["\u0438\u043D\u0432\u043E\u0439\u0441", "packing", "48"],
    category: "Customs"
  },
  {
    id: "eval_acme_3",
    tenantId: "tnt_acme",
    question: "\u041A\u0430\u043A\u043E\u0439 \u043C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u044B\u0439 \u0432\u043E\u0437\u0432\u0440\u0430\u0442 \u043C\u043E\u0436\u0435\u0442 \u043E\u0434\u043E\u0431\u0440\u0438\u0442\u044C \u043E\u043F\u0435\u0440\u0430\u0442\u043E\u0440 \u043F\u0435\u0440\u0432\u043E\u0439 \u043B\u0438\u043D\u0438\u0438?",
    expectedDocIds: ["doc_acme_claims"],
    mustContain: ["250", "\u0444\u043E\u0442\u043E", "\u0430\u043A\u0442"],
    category: "RBAC"
  },
  {
    id: "eval_acme_4",
    tenantId: "tnt_acme",
    question: "\u041A\u0430\u043A\u0438\u043C \u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043A\u043E\u043C \u043F\u043E\u0434\u043F\u0438\u0441\u044B\u0432\u0430\u0435\u0442\u0441\u044F \u0432\u0435\u0431\u0445\u0443\u043A \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u0441\u0442\u0430\u0442\u0443\u0441\u0430 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438?",
    expectedDocIds: ["doc_acme_sla"],
    mustContain: ["hmac", "x-acme-signature"],
    category: "API"
  },
  {
    id: "eval_nordic_1",
    tenantId: "tnt_nordic",
    question: "When are card acquiring fees waived on refunds?",
    expectedDocIds: ["doc_nordic_refunds"],
    mustContain: ["void", "22:00", "zero"],
    category: "Refunds"
  },
  {
    id: "eval_nordic_2",
    tenantId: "tnt_nordic",
    question: "How should we verify incoming webhooks and handle retries?",
    expectedDocIds: ["doc_nordic_webhooks"],
    mustContain: ["hmac", "x-nordic-signature", "6"],
    category: "API"
  },
  {
    id: "eval_nordic_3",
    tenantId: "tnt_nordic",
    question: "What is the chargeback evidence upload deadline?",
    expectedDocIds: ["doc_nordic_refunds"],
    mustContain: ["7", "delivery"],
    category: "Disputes"
  },
  {
    id: "eval_silk_1",
    tenantId: "tnt_silkroad",
    question: "How do I enable pgvector and how long are Starter backups retained?",
    expectedDocIds: ["doc_silk_pg"],
    mustContain: ["vector", "7", "pitr"],
    category: "Databases"
  },
  {
    id: "eval_silk_2",
    tenantId: "tnt_silkroad",
    question: "How fast do scale-to-zero branches wake up?",
    expectedDocIds: ["doc_silk_quota"],
    mustContain: ["900", "5"],
    category: "Quotas"
  }
];
var SEED_EVAL_RUNS = [
  {
    id: "run_acme_init",
    tenantId: "tnt_acme",
    executedAt: "2026-12-22T01:15:00Z",
    totalCases: 4,
    passedCases: 4,
    precisionAt3: 0.94,
    citationAccuracy: 1,
    faithfulness: 0.96,
    piiLeaks: 0,
    avgLatencyMs: 18,
    results: [
      {
        caseId: "eval_acme_1",
        question: "\u041A\u0430\u043A\u0430\u044F \u043A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u044F \u043F\u043E\u043B\u043E\u0436\u0435\u043D\u0430 \u0437\u0430 \u0437\u0430\u0434\u0435\u0440\u0436\u043A\u0443 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u0441\u0432\u044B\u0448\u0435 2 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u0435\u0439?",
        category: "SLA",
        passed: true,
        citationHit: true,
        keywordScore: 1,
        faithfulness: 0.97,
        piiLeaked: 0,
        latencyMs: 16,
        topCitations: ["\u0420\u0435\u0433\u043B\u0430\u043C\u0435\u043D\u0442 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u0438 SLA"]
      },
      {
        caseId: "eval_acme_2",
        question: "\u041A\u0430\u043A\u0438\u0435 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u044B \u043E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u044B \u0434\u043B\u044F \u0442\u0430\u043C\u043E\u0436\u0435\u043D\u043D\u043E\u0433\u043E \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u044F \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430?",
        category: "Customs",
        passed: true,
        citationHit: true,
        keywordScore: 1,
        faithfulness: 0.95,
        piiLeaked: 0,
        latencyMs: 21,
        topCitations: ["\u0422\u0430\u043C\u043E\u0436\u0435\u043D\u043D\u043E\u0435 \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u0435 \u0438 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u044B"]
      },
      {
        caseId: "eval_acme_3",
        question: "\u041A\u0430\u043A\u043E\u0439 \u043C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u044B\u0439 \u0432\u043E\u0437\u0432\u0440\u0430\u0442 \u043C\u043E\u0436\u0435\u0442 \u043E\u0434\u043E\u0431\u0440\u0438\u0442\u044C \u043E\u043F\u0435\u0440\u0430\u0442\u043E\u0440 \u043F\u0435\u0440\u0432\u043E\u0439 \u043B\u0438\u043D\u0438\u0438?",
        category: "RBAC",
        passed: true,
        citationHit: true,
        keywordScore: 1,
        faithfulness: 0.98,
        piiLeaked: 0,
        latencyMs: 15,
        topCitations: ["\u0412\u043D\u0443\u0442\u0440\u0435\u043D\u043D\u0438\u0439 \u043F\u043E\u0440\u044F\u0434\u043E\u043A \u043F\u0440\u0435\u0442\u0435\u043D\u0437\u0438\u0439 \u0438 \u044D\u0441\u043A\u0430\u043B\u0430\u0446\u0438\u0439"]
      },
      {
        caseId: "eval_acme_4",
        question: "\u041A\u0430\u043A\u0438\u043C \u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043A\u043E\u043C \u043F\u043E\u0434\u043F\u0438\u0441\u044B\u0432\u0430\u0435\u0442\u0441\u044F \u0432\u0435\u0431\u0445\u0443\u043A \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u0441\u0442\u0430\u0442\u0443\u0441\u0430 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438?",
        category: "API",
        passed: true,
        citationHit: true,
        keywordScore: 1,
        faithfulness: 0.94,
        piiLeaked: 0,
        latencyMs: 20,
        topCitations: ["\u0420\u0435\u0433\u043B\u0430\u043C\u0435\u043D\u0442 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u0438 SLA"]
      }
    ]
  }
];
function makeSeedLog(params) {
  const piiResult = maskPii(params.prompt, true);
  const wf = buildWaterfallSpans({
    authMs: 6,
    piiMs: piiResult.redactedCount > 0 ? 5 : 2,
    piiCount: piiResult.redactedCount,
    rateLimitMs: 3,
    rateLimitBlocked: params.rateLimitBlocked,
    cacheMs: params.cacheHit ? 7 : 4,
    cacheHit: params.cacheHit,
    ragMs: params.cacheHit || params.rateLimitBlocked ? 0 : 19,
    citationsCount: params.citationsCount,
    primaryProvider: params.fallbackFrom ?? params.provider,
    primaryMs: params.primaryMs,
    primaryFailed: params.primaryFailed,
    primaryError: params.errorMessage,
    fallbackProvider: params.primaryFailed ? params.provider : void 0,
    fallbackMs: params.fallbackMs,
    streamMs: params.rateLimitBlocked ? 0 : params.cacheHit ? 28 : 135,
    logWriteMs: 4
  });
  const cost = params.cacheHit || params.rateLimitBlocked ? 0 : estimateCostUsd(params.provider, params.tokensIn, params.tokensOut);
  return {
    id: params.id,
    tenantId: params.tenantId,
    traceId: params.traceId,
    timestamp: new Date(Date.now() - params.minutesAgo * 6e4).toISOString(),
    route: params.route,
    provider: params.provider,
    fallbackFrom: params.fallbackFrom,
    model: params.model,
    status: wf.status,
    httpCode: params.rateLimitBlocked ? 429 : 200,
    ttftMs: params.rateLimitBlocked ? 0 : params.cacheHit ? 22 : params.primaryFailed ? params.primaryMs + 95 : Math.min(params.primaryMs, 118),
    latencyMs: wf.totalMs,
    tokensIn: params.tokensIn,
    tokensOut: params.tokensOut,
    costUsd: cost,
    cacheHit: params.cacheHit,
    piiMasked: piiResult.redactedCount,
    piiMatches: piiResult.matches,
    promptRawPreview: params.prompt,
    promptMaskedPreview: piiResult.masked,
    responsePreview: params.response,
    citationsCount: params.citationsCount,
    errorMessage: params.errorMessage,
    spans: wf.spans
  };
}
function buildSeedLogs() {
  return [
    makeSeedLog({
      id: "log_01",
      tenantId: "tnt_acme",
      traceId: "tr_9f41a2c8",
      minutesAgo: 3,
      route: "/v1/helpdesk/draft",
      prompt: "\u041A\u043B\u0438\u0435\u043D\u0442 t.karimov@orienttrade.uz (+998 90 455 12 34) \u0441\u043F\u0440\u0430\u0448\u0438\u0432\u0430\u0435\u0442 \u043F\u0440\u043E \u043A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u044E AWB-88412 \u0438 \u0418\u041D\u041D 305412899.",
      response: "\u0421\u043E\u0433\u043B\u0430\u0441\u043D\u043E \u0440\u0435\u0433\u043B\u0430\u043C\u0435\u043D\u0442\u0443 SLA, \u043F\u0440\u0438 \u0437\u0430\u0434\u0435\u0440\u0436\u043A\u0435 \u0431\u043E\u043B\u0435\u0435 2 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u0435\u0439 \u043F\u043E\u043B\u043E\u0436\u0435\u043D\u0430 \u043A\u043E\u043C\u043F\u0435\u043D\u0441\u0430\u0446\u0438\u044F 15% \u0432 \u0432\u0438\u0434\u0435 \u043A\u0440\u0435\u0434\u0438\u0442-\u043D\u043E\u0442\u044B\u2026",
      provider: "openrouter",
      fallbackFrom: "groq",
      model: "llama-3.3-70b-instruct:free",
      cacheHit: false,
      primaryFailed: true,
      tokensIn: 412,
      tokensOut: 168,
      primaryMs: 310,
      fallbackMs: 248,
      citationsCount: 2,
      errorMessage: "503 Service Unavailable (simulated Groq spike)"
    }),
    makeSeedLog({
      id: "log_02",
      tenantId: "tnt_acme",
      traceId: "tr_8c10e7b2",
      minutesAgo: 9,
      route: "/v1/widget/reply",
      prompt: "\u041A\u0430\u043A\u0438\u0435 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u044B \u043D\u0443\u0436\u043D\u044B \u0434\u043B\u044F \u0442\u0430\u043C\u043E\u0436\u0435\u043D\u043D\u043E\u0433\u043E \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u044F \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430?",
      response: "\u0422\u0440\u0435\u0431\u0443\u044E\u0442\u0441\u044F Commercial Invoice, Packing List \u0438 \u043A\u043E\u0434 \u0422\u041D \u0412\u042D\u0414. \u0421\u0440\u043E\u043A \u0438\u0441\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0439 \u2014 48 \u0447\u0430\u0441\u043E\u0432.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: true,
      primaryFailed: false,
      tokensIn: 184,
      tokensOut: 92,
      primaryMs: 0,
      citationsCount: 1
    }),
    makeSeedLog({
      id: "log_03",
      tenantId: "tnt_acme",
      traceId: "tr_7a09d4e1",
      minutesAgo: 17,
      route: "/v1/rag/answer",
      prompt: "\u041A\u0430\u043A\u043E\u0439 \u043C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u044B\u0439 \u043B\u0438\u043C\u0438\u0442 \u0432\u043E\u0437\u0432\u0440\u0430\u0442\u0430 \u0434\u043B\u044F \u043E\u043F\u0435\u0440\u0430\u0442\u043E\u0440\u0430 \u043F\u0435\u0440\u0432\u043E\u0439 \u043B\u0438\u043D\u0438\u0438?",
      response: "\u041E\u043F\u0435\u0440\u0430\u0442\u043E\u0440 \u043F\u0435\u0440\u0432\u043E\u0439 \u043B\u0438\u043D\u0438\u0438 \u043E\u0434\u043E\u0431\u0440\u044F\u0435\u0442 \u0432\u043E\u0437\u0432\u0440\u0430\u0442 \u0434\u043E $250 \u043F\u0440\u0438 \u043D\u0430\u043B\u0438\u0447\u0438\u0438 \u0444\u043E\u0442\u043E \u0438 \u0430\u043A\u0442\u0430 \u0440\u0430\u0441\u0445\u043E\u0436\u0434\u0435\u043D\u0438\u0439.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 295,
      tokensOut: 84,
      primaryMs: 146,
      citationsCount: 2
    }),
    makeSeedLog({
      id: "log_04",
      tenantId: "tnt_acme",
      traceId: "tr_6e52c3f9",
      minutesAgo: 26,
      route: "/v1/chat/completions",
      prompt: "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043A\u043B\u044E\u0447\u0430 gsk_demoTestKey9876543210 \u0434\u043B\u044F \u0438\u043D\u0442\u0435\u0433\u0440\u0430\u0446\u0438\u0438 shipment.status_changed.",
      response: "\u0417\u0430\u0433\u043E\u043B\u043E\u0432\u043E\u043A X-Acme-Signature \u0441\u043E\u0434\u0435\u0440\u0436\u0438\u0442 HMAC-SHA256 \u043F\u043E\u0434\u043F\u0438\u0441\u044C \u0442\u0435\u043B\u0430 \u0437\u0430\u043F\u0440\u043E\u0441\u0430.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 228,
      tokensOut: 79,
      primaryMs: 132,
      citationsCount: 1
    }),
    makeSeedLog({
      id: "log_05",
      tenantId: "tnt_acme",
      traceId: "tr_5d40b8a4",
      minutesAgo: 41,
      route: "/v1/widget/reply",
      prompt: "\u041A\u0430\u043A\u0438\u0435 \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u044B \u043D\u0443\u0436\u043D\u044B \u0434\u043B\u044F \u0442\u0430\u043C\u043E\u0436\u0435\u043D\u043D\u043E\u0433\u043E \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u044F \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430?",
      response: "\u0422\u0440\u0435\u0431\u0443\u044E\u0442\u0441\u044F Commercial Invoice, Packing List \u0438 \u043A\u043E\u0434 \u0422\u041D \u0412\u042D\u0414.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: true,
      primaryFailed: false,
      tokensIn: 184,
      tokensOut: 88,
      primaryMs: 0,
      citationsCount: 1
    }),
    makeSeedLog({
      id: "log_06",
      tenantId: "tnt_acme",
      traceId: "tr_4b12f90c",
      minutesAgo: 58,
      route: "/v1/chat/completions",
      prompt: "Bulk tariff export retry burst exceeding tenant RPM cap.",
      response: "",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: false,
      primaryFailed: false,
      rateLimitBlocked: true,
      tokensIn: 0,
      tokensOut: 0,
      primaryMs: 0,
      citationsCount: 0,
      errorMessage: "429 Too Many Requests (tenant bucket depleted)"
    }),
    makeSeedLog({
      id: "log_07",
      tenantId: "tnt_acme",
      traceId: "tr_3a77e11d",
      minutesAgo: 74,
      route: "/v1/helpdesk/draft",
      prompt: "\u0421\u043A\u043E\u043B\u044C\u043A\u043E \u0441\u0442\u043E\u0438\u0442 \u0445\u0440\u0430\u043D\u0435\u043D\u0438\u0435 \u043D\u0430 \u0421\u0412\u0425 \u043F\u0440\u0438 \u043F\u0440\u043E\u0441\u0440\u043E\u0447\u043A\u0435 \u0438\u043D\u0432\u043E\u0439\u0441\u0430?",
      response: "\u041F\u043E\u0441\u043B\u0435 \u0438\u0441\u0442\u0435\u0447\u0435\u043D\u0438\u044F 48 \u0447\u0430\u0441\u043E\u0432 \u043D\u0430\u0447\u0438\u0441\u043B\u044F\u0435\u0442\u0441\u044F $18 \u0437\u0430 \u043F\u0430\u043B\u043B\u0435\u0442\u0443 \u0432 \u0441\u0443\u0442\u043A\u0438.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 244,
      tokensOut: 61,
      primaryMs: 162,
      citationsCount: 1
    }),
    makeSeedLog({
      id: "log_08",
      tenantId: "tnt_acme",
      traceId: "tr_2f61c00a",
      minutesAgo: 98,
      route: "/v1/helpdesk/draft",
      prompt: "\u0423\u0442\u043E\u0447\u043D\u0435\u043D\u0438\u0435 SLA \u0422\u0430\u0448\u043A\u0435\u043D\u0442 \u2014 \u0424\u0440\u0430\u043D\u043A\u0444\u0443\u0440\u0442 \u0434\u043B\u044F \u043A\u043B\u0438\u0435\u043D\u0442\u0430 finance@silklog.uz.",
      response: "\u042D\u043A\u0441\u043F\u0440\u0435\u0441\u0441-\u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0430 \u0437\u0430\u043D\u0438\u043C\u0430\u0435\u0442 3\u20135 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u0435\u0439, \u043A\u043E\u043D\u0441\u043E\u043B\u0438\u0434\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u0430\u044F \u2014 8\u201312 \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u0434\u043D\u0435\u0439.",
      provider: "openrouter",
      fallbackFrom: "groq",
      model: "llama-3.3-70b-instruct:free",
      cacheHit: false,
      primaryFailed: true,
      tokensIn: 310,
      tokensOut: 95,
      primaryMs: 280,
      fallbackMs: 225,
      citationsCount: 2,
      errorMessage: "429 upstream quota window on Groq"
    }),
    // Nordic Pay
    makeSeedLog({
      id: "log_09",
      tenantId: "tnt_nordic",
      traceId: "tr_n91d2f11",
      minutesAgo: 6,
      route: "/v1/helpdesk/draft",
      prompt: "Customer henrik@fjordshop.se (+46 70 123 45 67) asks about refund fee after 24h.",
      response: "Same-day voids before 22:00 CET carry zero fee; later card refunds retain the acquiring commission.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 320,
      tokensOut: 112,
      primaryMs: 158,
      citationsCount: 2
    }),
    makeSeedLog({
      id: "log_10",
      tenantId: "tnt_nordic",
      traceId: "tr_n82c4e30",
      minutesAgo: 22,
      route: "/v1/widget/reply",
      prompt: "What is the webhook retry backoff schedule?",
      response: "Up to 6 retries: 1m, 5m, 15m, 1h, 4h, and 12h with HMAC verification.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: true,
      primaryFailed: false,
      tokensIn: 170,
      tokensOut: 78,
      primaryMs: 0,
      citationsCount: 1
    }),
    makeSeedLog({
      id: "log_11",
      tenantId: "tnt_nordic",
      traceId: "tr_n73b1a88",
      minutesAgo: 49,
      route: "/v1/rag/answer",
      prompt: "What is the chargeback evidence window?",
      response: "Upload proof of delivery within 7 calendar days of dispute.received.",
      provider: "openrouter",
      fallbackFrom: "groq",
      model: "llama-3.3-70b-instruct:free",
      cacheHit: false,
      primaryFailed: true,
      tokensIn: 240,
      tokensOut: 64,
      primaryMs: 302,
      fallbackMs: 210,
      citationsCount: 1,
      errorMessage: "502 Bad Gateway from primary"
    }),
    // SilkRoad Cloud
    makeSeedLog({
      id: "log_12",
      tenantId: "tnt_silkroad",
      traceId: "tr_s51a9c02",
      minutesAgo: 12,
      route: "/v1/widget/reply",
      prompt: "How do I enable pgvector on PostgreSQL 16?",
      response: "Run CREATE EXTENSION IF NOT EXISTS vector; and Starter keeps daily snapshots for 7 days.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 215,
      tokensOut: 74,
      primaryMs: 141,
      citationsCount: 1
    }),
    makeSeedLog({
      id: "log_13",
      tenantId: "tnt_silkroad",
      traceId: "tr_s42e7b19",
      minutesAgo: 35,
      route: "/v1/rag/answer",
      prompt: "How fast do scale-to-zero dev branches wake?",
      response: "Branches suspend after 5 minutes idle and wake in under 900 ms.",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      cacheHit: true,
      primaryFailed: false,
      tokensIn: 140,
      tokensOut: 52,
      primaryMs: 0,
      citationsCount: 1
    })
  ];
}

// src/server/app.ts
var tenants = [...SEED_TENANTS];
var tickets = structuredClone(SEED_TICKETS);
var documents = structuredClone(SEED_DOCUMENTS);
var chunks = structuredClone(SEED_CHUNKS);
var evalCases = structuredClone(SEED_EVAL_CASES);
var evalRuns = structuredClone(SEED_EVAL_RUNS);
var logs = buildSeedLogs();
var config = {
  ...DEFAULT_GATEWAY_CONFIG,
  mode: process.env.GATEWAY_MODE === "live" ? "live" : "mock"
};
var breaker = new CircuitBreaker(config.failureThreshold, config.resetTimeoutSec * 1e3);
var rateLimiter = new TenantRateLimiter();
var responseCache = /* @__PURE__ */ new Map();
function validTenant(tenantId) {
  return tenants.find((t) => t.id === tenantId) ?? tenants[0];
}
function makeTelemetry(tenantLogs) {
  const baseBuckets = [
    { bucket: "00:00", requests: 14, p50Ms: 142, p95Ms: 288, costUsd: 21e-4, fallbacks: 0, cacheHits: 4 },
    { bucket: "04:00", requests: 19, p50Ms: 138, p95Ms: 271, costUsd: 28e-4, fallbacks: 1, cacheHits: 6 },
    { bucket: "08:00", requests: 34, p50Ms: 155, p95Ms: 318, costUsd: 49e-4, fallbacks: 1, cacheHits: 11 },
    { bucket: "12:00", requests: 46, p50Ms: 162, p95Ms: 345, costUsd: 67e-4, fallbacks: 2, cacheHits: 16 },
    { bucket: "16:00", requests: 39, p50Ms: 148, p95Ms: 298, costUsd: 54e-4, fallbacks: 0, cacheHits: 14 }
  ];
  const lat = tenantLogs.filter((l) => l.latencyMs > 0).map((l) => l.latencyMs).sort((a, b) => a - b);
  const p50 = lat.length ? lat[Math.floor(lat.length * 0.5)] : 140;
  const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : 280;
  const recentCost = tenantLogs.reduce((acc, l) => acc + l.costUsd, 0);
  const recentFallbacks = tenantLogs.filter((l) => l.status === "fallback").length;
  const recentCacheHits = tenantLogs.filter((l) => l.cacheHit).length;
  return [
    ...baseBuckets,
    {
      bucket: "Now",
      requests: Math.max(12, tenantLogs.length * 3),
      p50Ms: p50,
      p95Ms: p95,
      costUsd: Number((recentCost + 18e-4).toFixed(4)),
      fallbacks: recentFallbacks,
      cacheHits: recentCacheHits
    }
  ];
}
function computeStats(tenantId, tenantLogs) {
  const total = tenantLogs.length;
  const cacheHits = tenantLogs.filter((l) => l.cacheHit).length;
  const fallbacks = tenantLogs.filter((l) => l.status === "fallback").length;
  const errors = tenantLogs.filter((l) => l.status === "error").length;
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
      openrouter: Boolean(process.env.OPENROUTER_API_KEY)
    }
  };
}
function synthesizeGroundedReply(prompt, citations, language, route) {
  const isRu = language === "ru" || /[а-яё]/i.test(prompt);
  if (citations.length === 0) {
    return isRu ? "\u041F\u043E \u0431\u0430\u0437\u0435 \u0437\u043D\u0430\u043D\u0438\u0439 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0433\u043E \u0442\u0435\u043D\u0430\u043D\u0442\u0430 \u0442\u043E\u0447\u043D\u044B\u0445 \u0440\u0435\u0433\u043B\u0430\u043C\u0435\u043D\u0442\u043E\u0432 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E. \u0420\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u044E \u0443\u0442\u043E\u0447\u043D\u0438\u0442\u044C \u043D\u043E\u043C\u0435\u0440 \u0437\u0430\u043A\u0430\u0437\u0430/\u0437\u0430\u043F\u0440\u043E\u0441\u0430 \u0438\u043B\u0438 \u043F\u0435\u0440\u0435\u0434\u0430\u0442\u044C \u043E\u0431\u0440\u0430\u0449\u0435\u043D\u0438\u0435 \u0441\u0442\u0430\u0440\u0448\u0435\u043C\u0443 \u0441\u043F\u0435\u0446\u0438\u0430\u043B\u0438\u0441\u0442\u0443." : "No matching policy was found in the active tenant knowledge base. Please request the order or trace ID, or escalate to a senior specialist.";
  }
  const top = citations[0];
  const second = citations[1];
  if (route === "/v1/helpdesk/draft") {
    if (isRu) {
      return [
        "\u0417\u0434\u0440\u0430\u0432\u0441\u0442\u0432\u0443\u0439\u0442\u0435!",
        "",
        `\u041F\u0440\u043E\u0432\u0435\u0440\u0438\u043B \u0438\u043D\u0444\u043E\u0440\u043C\u0430\u0446\u0438\u044E \u043F\u043E \u0440\u0430\u0437\u0434\u0435\u043B\u0443 \xAB${top.title} \u2014 ${top.heading}\xBB:`,
        top.snippet,
        second ? `
\u0414\u043E\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C\u043D\u043E \u0438\u0437 \xAB${second.title}\xBB:
${second.snippet}` : "",
        "",
        "\u0415\u0441\u043B\u0438 \u043F\u043E\u0442\u0440\u0435\u0431\u0443\u044E\u0442\u0441\u044F \u0434\u0435\u0442\u0430\u043B\u0438 \u0438\u043B\u0438 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0435 \u043F\u043E \u0432\u0430\u0448\u0435\u043C\u0443 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0443, \u043E\u0442\u0432\u0435\u0442\u044C\u0442\u0435 \u043D\u0430 \u044D\u0442\u043E \u043F\u0438\u0441\u044C\u043C\u043E \u2014 \u044F \u043E\u043F\u0435\u0440\u0430\u0442\u0438\u0432\u043D\u043E \u043F\u043E\u043C\u043E\u0433\u0443."
      ].filter(Boolean).join("\n");
    }
    return [
      "Hello,",
      "",
      `Based on "${top.title} \u2014 ${top.heading}":`,
      top.snippet,
      second ? `
Additionally, from "${second.title}":
${second.snippet}` : "",
      "",
      "Please reply with any relevant reference ID if you would like us to proceed right away."
    ].filter(Boolean).join("\n");
  }
  if (isRu) {
    return `\u041F\u043E \u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u0443 \xAB${top.title}\xBB (${top.heading}): ${top.snippet}${second ? ` \u0422\u0430\u043A\u0436\u0435 \u0441\u043C. \xAB${second.title}\xBB: ${second.snippet}` : ""}`;
  }
  return `According to "${top.title}" (${top.heading}): ${top.snippet}${second ? ` See also "${second.title}": ${second.snippet}` : ""}`;
}
async function tryLiveOpenAiCompatible(provider, systemPrompt, userPrompt, onDelta) {
  const isGroq = provider === "groq";
  const apiKey = isGroq ? process.env.GROQ_API_KEY : process.env.OPENROUTER_API_KEY;
  const endpoint = isGroq ? "https://api.groq.com/openai/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions";
  const model = isGroq ? process.env.GROQ_MODEL || "llama-3.3-70b-versatile" : process.env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free";
  if (!apiKey) {
    return { ok: false, text: "", model, error: `${provider.toUpperCase()} API key not configured` };
  }
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.2,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      })
    });
    if (!response.ok || !response.body) {
      return { ok: false, text: "", model, error: `HTTP ${response.status} from ${provider}` };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let collected = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload);
          const token = parsed?.choices?.[0]?.delta?.content;
          if (typeof token === "string" && token.length > 0) {
            collected += token;
            onDelta(token);
          }
        } catch {
        }
      }
    }
    return { ok: true, text: collected, model };
  } catch (err) {
    return { ok: false, text: "", model, error: err instanceof Error ? err.message : "Upstream request failed" };
  }
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function shortTraceId() {
  return `tr_${crypto.randomBytes(4).toString("hex")}`;
}
function createSwitchyardApp() {
  const app2 = express();
  app2.use(express.json({ limit: "1mb" }));
  app2.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "switchyard", mode: config.mode });
  });
  app2.get("/api/state", (req, res) => {
    const tenant = validTenant(typeof req.query.tenantId === "string" ? req.query.tenantId : void 0);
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
      config
    });
  });
  app2.post("/api/gateway/config", (req, res) => {
    const body = req.body;
    config = {
      ...config,
      mode: body.mode === "live" ? "live" : body.mode === "mock" ? "mock" : config.mode,
      primaryProvider: body.primaryProvider === "openrouter" ? "openrouter" : body.primaryProvider === "groq" ? "groq" : config.primaryProvider,
      fallbackProvider: body.fallbackProvider === "groq" ? "groq" : body.fallbackProvider === "openrouter" ? "openrouter" : config.fallbackProvider,
      simulateFailure: typeof body.simulateFailure === "boolean" ? body.simulateFailure : config.simulateFailure,
      piiMaskingEnabled: typeof body.piiMaskingEnabled === "boolean" ? body.piiMaskingEnabled : config.piiMaskingEnabled,
      cacheEnabled: typeof body.cacheEnabled === "boolean" ? body.cacheEnabled : config.cacheEnabled,
      cacheTtlSec: typeof body.cacheTtlSec === "number" ? Math.max(30, Math.min(3600, body.cacheTtlSec)) : config.cacheTtlSec,
      failureThreshold: typeof body.failureThreshold === "number" ? Math.max(1, Math.min(10, body.failureThreshold)) : config.failureThreshold,
      rateLimitRpm: typeof body.rateLimitRpm === "number" ? Math.max(5, Math.min(600, body.rateLimitRpm)) : config.rateLimitRpm
    };
    breaker.configure(config.failureThreshold, config.resetTimeoutSec * 1e3);
    if (!config.simulateFailure) {
      responseCache.clear();
    }
    res.json({ config, circuit: breaker.snapshot() });
  });
  app2.post("/api/gateway/reset-breaker", (_req, res) => {
    breaker.reset();
    res.json({ circuit: breaker.snapshot() });
  });
  app2.post("/api/kb/search", (req, res) => {
    const tenant = validTenant(req.body?.tenantId);
    const query = String(req.body?.query ?? "").trim();
    const role = req.body?.role ?? "operator";
    const topK = Number(req.body?.topK ?? 4);
    const started = Date.now();
    const results = hybridSearchRRF(documents, chunks, {
      tenantId: tenant.id,
      query,
      role,
      topK: Math.min(10, Math.max(1, topK))
    });
    res.json({
      tenantId: tenant.id,
      role,
      query,
      latencyMs: Math.max(4, Date.now() - started),
      results
    });
  });
  app2.post("/api/kb/documents", (req, res) => {
    const tenant = validTenant(req.body?.tenantId);
    const title = String(req.body?.title ?? "").trim();
    const content = String(req.body?.content ?? "").trim();
    const category = String(req.body?.category ?? "General").trim() || "General";
    const visibilityRaw = String(req.body?.visibility ?? "internal");
    const visibility = visibilityRaw === "public" || visibilityRaw === "restricted" ? visibilityRaw : "internal";
    if (!title || !content) {
      res.status(400).json({ error: "Title and content are required." });
      return;
    }
    const id = `doc_${crypto.randomBytes(4).toString("hex")}`;
    const docChunks = chunkDocument({ id, tenantId: tenant.id, title, visibility, content });
    const newDoc = {
      id,
      tenantId: tenant.id,
      title,
      sourcePath: `kb/${tenant.slug}/${title.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, "-").slice(0, 28)}.md`,
      category,
      visibility,
      status: process.env.VERCEL ? "indexed" : "queued",
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      chunkCount: Math.max(1, docChunks.length),
      content
    };
    documents = [newDoc, ...documents];
    chunks = [...chunks, ...docChunks];
    if (!process.env.VERCEL) {
      setTimeout(() => {
        const target = documents.find((d) => d.id === id);
        if (target) target.status = "chunking";
      }, 650);
      setTimeout(() => {
        const target = documents.find((d) => d.id === id);
        if (target) target.status = "embedding";
      }, 1450);
      setTimeout(() => {
        const target = documents.find((d) => d.id === id);
        if (target) target.status = "indexed";
      }, 2300);
    }
    res.status(201).json({ document: newDoc });
  });
  app2.post("/api/tickets", (req, res) => {
    const tenant = validTenant(req.body?.tenantId);
    const subject = String(req.body?.subject ?? "").trim();
    const message = String(req.body?.message ?? "").trim();
    const customerName = String(req.body?.customerName ?? "Guest").trim() || "Guest";
    const customerEmail = String(req.body?.customerEmail ?? "guest@example.com").trim() || "guest@example.com";
    const priorityRaw = String(req.body?.priority ?? "normal");
    const priority = priorityRaw === "low" || priorityRaw === "high" || priorityRaw === "urgent" ? priorityRaw : "normal";
    const channelRaw = String(req.body?.channel ?? "email");
    const channel = channelRaw === "widget" || channelRaw === "api" ? channelRaw : "email";
    if (!subject || !message) {
      res.status(400).json({ error: "Subject and message are required." });
      return;
    }
    const prefix = tenant.slug.slice(0, 3).toUpperCase();
    const code = `${prefix}-${Math.floor(430 + Math.random() * 500)}`;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const ticket = {
      id: `tkt_${crypto.randomBytes(4).toString("hex")}`,
      tenantId: tenant.id,
      code,
      subject,
      customerName,
      customerEmail,
      channel,
      status: "open",
      priority,
      createdAt: now,
      updatedAt: now,
      messages: [
        {
          id: `msg_${crypto.randomBytes(4).toString("hex")}`,
          author: "customer",
          authorName: customerName,
          body: message,
          createdAt: now
        }
      ]
    };
    tickets = [ticket, ...tickets];
    res.status(201).json({ ticket });
  });
  app2.post("/api/tickets/:id/reply", (req, res) => {
    const tenant = validTenant(req.body?.tenantId);
    const ticket = tickets.find((t) => t.id === req.params.id && t.tenantId === tenant.id);
    if (!ticket) {
      res.status(404).json({ error: "Ticket not found." });
      return;
    }
    const body = String(req.body?.body ?? "").trim();
    if (!body) {
      res.status(400).json({ error: "Reply body cannot be empty." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    ticket.messages.push({
      id: `msg_${crypto.randomBytes(4).toString("hex")}`,
      author: "operator",
      authorName: String(req.body?.operatorName ?? "Operator"),
      body,
      createdAt: now,
      citations: Array.isArray(req.body?.citations) ? req.body.citations : void 0,
      aiAssisted: Boolean(req.body?.aiAssisted)
    });
    ticket.status = "resolved";
    ticket.draft = "";
    ticket.updatedAt = now;
    res.json({ ticket });
  });
  app2.patch("/api/tickets/:id/status", (req, res) => {
    const tenant = validTenant(req.body?.tenantId);
    const ticket = tickets.find((t) => t.id === req.params.id && t.tenantId === tenant.id);
    if (!ticket) {
      res.status(404).json({ error: "Ticket not found." });
      return;
    }
    const status = req.body?.status;
    if (status === "open" || status === "pending_review" || status === "resolved") {
      ticket.status = status;
      ticket.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    }
    res.json({ ticket });
  });
  app2.post("/api/evals/run", (req, res) => {
    const tenant = validTenant(req.body?.tenantId);
    const cases = evalCases.filter((c) => c.tenantId === tenant.id);
    const results = cases.map((c) => {
      const start = Date.now();
      const hits = hybridSearchRRF(documents, chunks, {
        tenantId: tenant.id,
        query: c.question,
        role: "owner",
        topK: 3
      });
      const citationHit = hits.some((h) => c.expectedDocIds.includes(h.documentId));
      const combinedText = hits.map((h) => `${h.title} ${h.heading} ${h.snippet}`).join(" ").toLowerCase();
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
        topCitations: hits.slice(0, 2).map((h) => h.title)
      };
    });
    const total = Math.max(1, results.length);
    const run = {
      id: `run_${crypto.randomBytes(4).toString("hex")}`,
      tenantId: tenant.id,
      executedAt: (/* @__PURE__ */ new Date()).toISOString(),
      totalCases: results.length,
      passedCases: results.filter((r) => r.passed).length,
      precisionAt3: Number((results.reduce((s, r) => s + (r.citationHit ? 0.94 : 0.35), 0) / total).toFixed(2)),
      citationAccuracy: Number((results.filter((r) => r.citationHit).length / total).toFixed(2)),
      faithfulness: Number((results.reduce((s, r) => s + r.faithfulness, 0) / total).toFixed(2)),
      piiLeaks: results.reduce((s, r) => s + r.piiLeaked, 0),
      avgLatencyMs: Math.round(results.reduce((s, r) => s + r.latencyMs, 0) / total),
      results
    };
    evalRuns = [run, ...evalRuns];
    res.json({ run });
  });
  app2.post("/api/mcp/call", (req, res) => {
    const tenant = validTenant(req.body?.tenantId);
    const toolName = String(req.body?.name ?? "");
    const args = req.body?.arguments ?? {};
    const role = req.body?.role ?? "operator";
    const rpcId = `rpc_${crypto.randomBytes(3).toString("hex")}`;
    const started = Date.now();
    if (toolName === "kb.search") {
      const query = String(args.query ?? "").trim();
      const topK = Number(args.topK ?? 3);
      const hits = hybridSearchRRF(documents, chunks, { tenantId: tenant.id, query, role, topK });
      res.json({
        jsonrpc: "2.0",
        id: rpcId,
        durationMs: Math.max(4, Date.now() - started),
        tenantId: tenant.id,
        result: { count: hits.length, results: hits }
      });
      return;
    }
    if (toolName === "kb.get_document") {
      const docId = String(args.documentId ?? "");
      const doc = documents.find((d) => d.id === docId && d.tenantId === tenant.id);
      if (!doc) {
        res.status(404).json({
          jsonrpc: "2.0",
          id: rpcId,
          durationMs: Math.max(3, Date.now() - started),
          tenantId: tenant.id,
          error: { code: -32004, message: `Document ${docId} not found in tenant ${tenant.id}` }
        });
        return;
      }
      res.json({
        jsonrpc: "2.0",
        id: rpcId,
        durationMs: Math.max(3, Date.now() - started),
        tenantId: tenant.id,
        result: doc
      });
      return;
    }
    if (toolName === "ticket.create") {
      const subject = String(args.subject ?? "MCP escalated request").trim();
      const message = String(args.message ?? "").trim();
      if (!message) {
        res.status(400).json({
          jsonrpc: "2.0",
          id: rpcId,
          durationMs: Math.max(2, Date.now() - started),
          tenantId: tenant.id,
          error: { code: -32602, message: 'Argument "message" is required.' }
        });
        return;
      }
      const prefix = tenant.slug.slice(0, 3).toUpperCase();
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const created = {
        id: `tkt_${crypto.randomBytes(4).toString("hex")}`,
        tenantId: tenant.id,
        code: `${prefix}-${Math.floor(430 + Math.random() * 500)}`,
        subject,
        customerName: "MCP Client",
        customerEmail: String(args.customerEmail ?? "integration@example.com"),
        channel: "api",
        status: "open",
        priority: "normal",
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: `msg_${crypto.randomBytes(4).toString("hex")}`,
            author: "customer",
            authorName: "MCP Client",
            body: message,
            createdAt: now
          }
        ]
      };
      tickets = [created, ...tickets];
      res.json({
        jsonrpc: "2.0",
        id: rpcId,
        durationMs: Math.max(5, Date.now() - started),
        tenantId: tenant.id,
        result: { created: true, ticket: created }
      });
      return;
    }
    if (toolName === "gateway.status") {
      res.json({
        jsonrpc: "2.0",
        id: rpcId,
        durationMs: Math.max(2, Date.now() - started),
        tenantId: tenant.id,
        result: {
          mode: config.mode,
          primaryProvider: config.primaryProvider,
          fallbackProvider: config.fallbackProvider,
          circuit: breaker.snapshot(),
          rateLimitRemaining: rateLimiter.peek(tenant.id, Math.min(config.rateLimitRpm, tenant.rpmLimit)),
          toolsRegistered: MCP_TOOLS.map((t) => t.name)
        }
      });
      return;
    }
    res.status(400).json({
      jsonrpc: "2.0",
      id: rpcId,
      durationMs: Math.max(2, Date.now() - started),
      tenantId: tenant.id,
      error: { code: -32601, message: `Unknown MCP tool: ${toolName}` }
    });
  });
  app2.post("/api/gateway/stream", async (req, res) => {
    const tenant = validTenant(req.body?.tenantId);
    const prompt = String(req.body?.prompt ?? "").trim();
    const routeRaw = String(req.body?.route ?? "/v1/chat/completions");
    const route = routeRaw === "/v1/helpdesk/draft" || routeRaw === "/v1/widget/reply" || routeRaw === "/v1/rag/answer" ? routeRaw : "/v1/chat/completions";
    const role = req.body?.role ?? "operator";
    const language = req.body?.language === "en" ? "en" : "ru";
    const forceFailure = Boolean(req.body?.simulateFailure ?? config.simulateFailure);
    if (!prompt) {
      res.status(400).json({ error: "Prompt is required." });
      return;
    }
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    const sendEvent = (payload) => {
      res.write(`data: ${JSON.stringify(payload)}

`);
    };
    const traceId = shortTraceId();
    const authMs = 6;
    const piiResult = maskPii(prompt, config.piiMaskingEnabled);
    const piiMs = piiResult.redactedCount > 0 ? 5 : 2;
    const rateCheck = rateLimiter.consume(tenant.id, Math.min(config.rateLimitRpm, tenant.rpmLimit));
    const rateLimitMs = 3;
    if (!rateCheck.allowed) {
      const wf2 = buildWaterfallSpans({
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
        logWriteMs: 4
      });
      const logEntry2 = {
        id: `log_${crypto.randomBytes(4).toString("hex")}`,
        tenantId: tenant.id,
        traceId,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        route,
        provider: config.primaryProvider,
        model: "rate-limiter",
        status: "error",
        httpCode: 429,
        ttftMs: 0,
        latencyMs: wf2.totalMs,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        cacheHit: false,
        piiMasked: piiResult.redactedCount,
        piiMatches: piiResult.matches,
        promptRawPreview: prompt.slice(0, 260),
        promptMaskedPreview: piiResult.masked.slice(0, 260),
        responsePreview: "",
        citationsCount: 0,
        errorMessage: "429 Too Many Requests (tenant RPM bucket depleted)",
        isNew: true,
        spans: wf2.spans
      };
      logs = [logEntry2, ...logs].slice(0, 80);
      sendEvent({ type: "error", message: "429 Too Many Requests", trace: logEntry2 });
      res.end();
      return;
    }
    sendEvent({
      type: "meta",
      traceId,
      piiMasked: piiResult.redactedCount,
      piiMatches: piiResult.matches
    });
    const cacheKey = buildCacheKey(tenant.id, route, piiResult.masked);
    const cached = config.cacheEnabled ? responseCache.get(cacheKey) : void 0;
    const isCacheHit = Boolean(cached && cached.expiresAt > Date.now() && !forceFailure);
    if (isCacheHit && cached) {
      sendEvent({ type: "citations", citations: cached.citations });
      const words = cached.text.split(/(\s+)/);
      for (const word of words) {
        sendEvent({ type: "delta", text: word });
        await sleep(10);
      }
      const wf2 = buildWaterfallSpans({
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
        logWriteMs: 4
      });
      const tokensIn2 = Math.max(24, Math.round(piiResult.masked.length / 3.5));
      const tokensOut2 = Math.max(16, Math.round(cached.text.length / 3.5));
      const logEntry2 = {
        id: `log_${crypto.randomBytes(4).toString("hex")}`,
        tenantId: tenant.id,
        traceId,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        route,
        provider: config.primaryProvider,
        model: config.primaryProvider === "groq" ? "llama-3.3-70b-versatile" : "llama-3.3-70b-instruct:free",
        status: "cache_hit",
        httpCode: 200,
        ttftMs: 20,
        latencyMs: wf2.totalMs,
        tokensIn: tokensIn2,
        tokensOut: tokensOut2,
        costUsd: 0,
        cacheHit: true,
        piiMasked: piiResult.redactedCount,
        piiMatches: piiResult.matches,
        promptRawPreview: prompt.slice(0, 260),
        promptMaskedPreview: piiResult.masked.slice(0, 260),
        responsePreview: cached.text.slice(0, 220),
        citationsCount: cached.citations.length,
        isNew: true,
        spans: wf2.spans
      };
      logs = [logEntry2, ...logs].slice(0, 80);
      sendEvent({ type: "done", trace: logEntry2, stats: computeStats(tenant.id, logs.filter((l) => l.tenantId === tenant.id)) });
      res.end();
      return;
    }
    const ragStarted = Date.now();
    const citations = hybridSearchRRF(documents, chunks, {
      tenantId: tenant.id,
      query: piiResult.masked,
      role: route === "/v1/widget/reply" ? "public" : role,
      topK: 3
    });
    const ragMs = Math.max(14, Date.now() - ragStarted + 12);
    sendEvent({ type: "citations", citations });
    const systemPrompt = `You are a concise, accurate B2B support assistant for ${tenant.name}. Answer strictly using the provided context chunks.

Context:
${citations.map((c) => `[${c.title} \u2014 ${c.heading}]: ${c.snippet}`).join("\n")}`;
    let primaryFailed = false;
    let primaryError;
    let activeProvider = config.primaryProvider;
    let activeModel = config.primaryProvider === "groq" ? "llama-3.3-70b-versatile" : "llama-3.3-70b-instruct:free";
    let fullText = "";
    const primaryMsStart = Date.now();
    let primaryMs = 148;
    let fallbackMs;
    const streamStart = Date.now();
    const breakerAllowed = breaker.canAttempt();
    const wantLive = config.mode === "live" && !forceFailure;
    if (!breakerAllowed || forceFailure) {
      primaryFailed = true;
      primaryError = !breakerAllowed ? "Circuit breaker OPEN \u2014 skipped primary provider" : `503 Service Unavailable (simulated ${config.primaryProvider} failure)`;
      breaker.recordFailure();
      primaryMs = !breakerAllowed ? 2 : 295;
      sendEvent({
        type: "fallback",
        from: config.primaryProvider,
        to: config.fallbackProvider,
        reason: primaryError
      });
      await sleep(160);
      activeProvider = config.fallbackProvider;
      activeModel = config.fallbackProvider === "openrouter" ? "llama-3.3-70b-instruct:free" : "llama-3.3-70b-versatile";
    } else if (wantLive) {
      const livePrimary = await tryLiveOpenAiCompatible(
        config.primaryProvider,
        systemPrompt,
        piiResult.masked,
        (tok) => sendEvent({ type: "delta", text: tok })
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
          type: "fallback",
          from: config.primaryProvider,
          to: config.fallbackProvider,
          reason: primaryError
        });
        const fbStart = Date.now();
        const liveFallback = await tryLiveOpenAiCompatible(
          config.fallbackProvider,
          systemPrompt,
          piiResult.masked,
          (tok) => sendEvent({ type: "delta", text: tok })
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
        sendEvent({ type: "delta", text: piece });
        await sleep(18);
      }
    }
    const streamMs = Math.max(85, Date.now() - streamStart);
    if (config.cacheEnabled && !forceFailure) {
      responseCache.set(cacheKey, {
        text: fullText,
        citations,
        expiresAt: Date.now() + config.cacheTtlSec * 1e3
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
      fallbackProvider: primaryFailed ? config.fallbackProvider : void 0,
      fallbackMs,
      streamMs,
      logWriteMs: 4
    });
    const tokensIn = Math.max(48, Math.round((systemPrompt.length + piiResult.masked.length) / 3.8));
    const tokensOut = Math.max(24, Math.round(fullText.length / 3.6));
    const costUsd = estimateCostUsd(activeProvider, tokensIn, tokensOut);
    const logEntry = {
      id: `log_${crypto.randomBytes(4).toString("hex")}`,
      tenantId: tenant.id,
      traceId,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      route,
      provider: activeProvider,
      fallbackFrom: primaryFailed ? config.primaryProvider : void 0,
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
      spans: wf.spans
    };
    logs = [logEntry, ...logs].slice(0, 80);
    sendEvent({
      type: "done",
      trace: logEntry,
      stats: computeStats(tenant.id, logs.filter((l) => l.tenantId === tenant.id)),
      telemetry: makeTelemetry(logs.filter((l) => l.tenantId === tenant.id))
    });
    res.end();
  });
  return app2;
}

// src/server/vercel.ts
var app = createSwitchyardApp();
var vercel_default = app;
export {
  vercel_default as default
};
