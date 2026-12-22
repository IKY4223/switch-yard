export type Language = 'ru' | 'en';
export type Theme = 'dark' | 'light';
export type NavSection = 'gateway' | 'helpdesk' | 'knowledge' | 'widget' | 'architecture';
export type UserRole = 'owner' | 'operator' | 'viewer';
export type KnowledgeTab = 'documents' | 'evals' | 'mcp';

export type ProviderId = 'groq' | 'openrouter' | 'mock-primary' | 'mock-fallback';
export type GatewayStatus = 'ok' | 'cache_hit' | 'fallback' | 'error';
export type CircuitState = 'closed' | 'open' | 'half_open';

export type TicketStatus = 'open' | 'pending_review' | 'resolved';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type DocVisibility = 'public' | 'internal' | 'restricted';
export type DocIngestStatus = 'queued' | 'chunking' | 'embedding' | 'indexed';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  region: string;
  plan: 'Starter' | 'Growth' | 'Enterprise';
  rpmLimit: number;
  widgetTitle: Record<Language, string>;
  widgetGreeting: Record<Language, string>;
  accentNote: string;
}

export interface TicketMessage {
  id: string;
  author: 'customer' | 'operator' | 'system';
  authorName: string;
  body: string;
  createdAt: string;
  citations?: Citation[];
  aiAssisted?: boolean;
  piiRedactedCount?: number;
}

export interface Ticket {
  id: string;
  tenantId: string;
  code: string;
  subject: string;
  customerName: string;
  customerEmail: string;
  channel: 'widget' | 'email' | 'api';
  status: TicketStatus;
  priority: TicketPriority;
  createdAt: string;
  updatedAt: string;
  draft?: string;
  draftCitations?: Citation[];
  messages: TicketMessage[];
}

export interface KbChunk {
  id: string;
  documentId: string;
  tenantId: string;
  index: number;
  heading: string;
  content: string;
  visibility: DocVisibility;
}

export interface KbDocument {
  id: string;
  tenantId: string;
  title: string;
  sourcePath: string;
  category: string;
  visibility: DocVisibility;
  status: DocIngestStatus;
  updatedAt: string;
  chunkCount: number;
  content: string;
}

export interface Citation {
  documentId: string;
  chunkId: string;
  title: string;
  heading: string;
  snippet: string;
  score: number;
  lexicalRank: number;
  vectorRank: number;
}

export interface EvalCase {
  id: string;
  tenantId: string;
  question: string;
  expectedDocIds: string[];
  mustContain: string[];
  category: string;
}

export interface EvalCaseResult {
  caseId: string;
  question: string;
  category: string;
  passed: boolean;
  citationHit: boolean;
  keywordScore: number;
  faithfulness: number;
  piiLeaked: number;
  latencyMs: number;
  topCitations: string[];
}

export interface EvalRun {
  id: string;
  tenantId: string;
  executedAt: string;
  totalCases: number;
  passedCases: number;
  precisionAt3: number;
  citationAccuracy: number;
  faithfulness: number;
  piiLeaks: number;
  avgLatencyMs: number;
  results: EvalCaseResult[];
}

export interface WaterfallSpan {
  id: string;
  name: string;
  layer: 'control' | 'gateway' | 'provider' | 'rag' | 'storage';
  startMs: number;
  durationMs: number;
  status: 'ok' | 'cache_hit' | 'fallback' | 'error' | 'skipped';
  detail: string;
}

export interface PiiMatch {
  type: 'email' | 'phone' | 'card' | 'api_key' | 'tax_id';
  original: string;
  token: string;
}

export interface GatewayLog {
  id: string;
  tenantId: string;
  traceId: string;
  timestamp: string;
  route: '/v1/chat/completions' | '/v1/helpdesk/draft' | '/v1/widget/reply' | '/v1/rag/answer';
  provider: ProviderId;
  fallbackFrom?: ProviderId;
  model: string;
  status: GatewayStatus;
  httpCode: number;
  ttftMs: number;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  cacheHit: boolean;
  piiMasked: number;
  piiMatches: PiiMatch[];
  promptRawPreview: string;
  promptMaskedPreview: string;
  responsePreview: string;
  citationsCount: number;
  errorMessage?: string;
  isNew?: boolean;
  spans: WaterfallSpan[];
}

export interface GatewayConfig {
  mode: 'mock' | 'live';
  primaryProvider: 'groq' | 'openrouter';
  fallbackProvider: 'openrouter' | 'groq';
  simulateFailure: boolean;
  piiMaskingEnabled: boolean;
  cacheEnabled: boolean;
  cacheTtlSec: number;
  failureThreshold: number;
  resetTimeoutSec: number;
  rateLimitRpm: number;
}

export interface GatewayTelemetryPoint {
  bucket: string;
  requests: number;
  p50Ms: number;
  p95Ms: number;
  costUsd: number;
  fallbacks: number;
  cacheHits: number;
}

export interface GatewayStats {
  totalRequests: number;
  cacheHitRate: number;
  fallbackRate: number;
  errorRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalCostUsd: number;
  piiEvents: number;
  circuitState: CircuitState;
  consecutiveFailures: number;
  rateLimitRemaining: number;
  liveKeysConfigured: {
    groq: boolean;
    openrouter: boolean;
  };
}

export interface McpToolDefinition {
  name: string;
  description: Record<Language, string>;
  inputSchema: Record<string, unknown>;
}

export interface McpCallResponse {
  jsonrpc: '2.0';
  id: string;
  durationMs: number;
  tenantId: string;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface TenantStatePayload {
  tenants: Tenant[];
  activeTenantId: string;
  tickets: Ticket[];
  documents: KbDocument[];
  evalRuns: EvalRun[];
  evalCases: EvalCase[];
  logs: GatewayLog[];
  stats: GatewayStats;
  telemetry: GatewayTelemetryPoint[];
  config: GatewayConfig;
}
