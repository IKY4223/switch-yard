import { buildWaterfallSpans, estimateCostUsd } from './gateway';
import { maskPii } from './pii';
import { chunkDocument } from './rag';
import type {
  EvalCase,
  EvalRun,
  GatewayConfig,
  GatewayLog,
  KbChunk,
  KbDocument,
  McpToolDefinition,
  Tenant,
  Ticket,
} from './types';

export const SEED_TENANTS: Tenant[] = [
  {
    id: 'tnt_acme',
    slug: 'acme-logistics',
    name: 'Acme Logistics',
    region: 'eu-central-1',
    plan: 'Enterprise',
    rpmLimit: 120,
    widgetTitle: {
      ru: 'Поддержка Acme Logistics',
      en: 'Acme Logistics Support',
    },
    widgetGreeting: {
      ru: 'Подскажу по таможне, срокам доставки, возвратам и API-интеграции.',
      en: 'Ask me about customs clearance, shipping SLAs, claims, or API webhooks.',
    },
    accentNote: 'Tashkent / Frankfurt corridor',
  },
  {
    id: 'tnt_nordic',
    slug: 'nordic-pay',
    name: 'Nordic Pay',
    region: 'eu-north-1',
    plan: 'Growth',
    rpmLimit: 60,
    widgetTitle: {
      ru: 'Поддержка Nordic Pay',
      en: 'Nordic Pay Support',
    },
    widgetGreeting: {
      ru: 'Помогу разобраться с возвратами, комиссиями, 3DS и вебхуками.',
      en: 'I can help with refunds, settlement fees, 3DS rules, and webhooks.',
    },
    accentNote: 'SEPA & Card acquiring',
  },
  {
    id: 'tnt_silkroad',
    slug: 'silkroad-cloud',
    name: 'SilkRoad Cloud',
    region: 'me-central-1',
    plan: 'Starter',
    rpmLimit: 40,
    widgetTitle: {
      ru: 'Поддержка SilkRoad Cloud',
      en: 'SilkRoad Cloud Support',
    },
    widgetGreeting: {
      ru: 'Отвечу на вопросы по кластерам PostgreSQL, бэкапам и лимитам CPU.',
      en: 'Ask about PostgreSQL clusters, automated backups, and CPU quotas.',
    },
    accentNote: 'Managed Postgres & Redis',
  },
];

export const DEFAULT_GATEWAY_CONFIG: GatewayConfig = {
  mode: 'mock',
  primaryProvider: 'groq',
  fallbackProvider: 'openrouter',
  simulateFailure: false,
  piiMaskingEnabled: true,
  cacheEnabled: true,
  cacheTtlSec: 300,
  failureThreshold: 2,
  resetTimeoutSec: 20,
  rateLimitRpm: 60,
};

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'kb.search',
    description: {
      ru: 'Гибридный поиск (pgvector + tsvector, RRF) по базе знаний активного тенанта.',
      en: 'Hybrid search (pgvector + tsvector, RRF) scoped to the active tenant.',
    },
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query (RU or EN)' },
        topK: { type: 'number', default: 3 },
      },
      required: ['query'],
    },
  },
  {
    name: 'kb.get_document',
    description: {
      ru: 'Возвращает полный документ и метаданные доступа с проверкой RLS.',
      en: 'Fetches full document text and access metadata under RLS.',
    },
    inputSchema: {
      type: 'object',
      properties: {
        documentId: { type: 'string' },
      },
      required: ['documentId'],
    },
  },
  {
    name: 'ticket.create',
    description: {
      ru: 'Создаёт тикет в Control Plane (Helpdesk) от имени интеграции или ассистента.',
      en: 'Creates a Helpdesk ticket inside the Control Plane for the active tenant.',
    },
    inputSchema: {
      type: 'object',
      properties: {
        subject: { type: 'string' },
        customerEmail: { type: 'string' },
        message: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'normal', 'high', 'urgent'] },
      },
      required: ['subject', 'message'],
    },
  },
  {
    name: 'gateway.status',
    description: {
      ru: 'Возвращает состояние Circuit Breaker, лимиты и режим провайдеров шлюза.',
      en: 'Returns Circuit Breaker state, rate limit headroom, and provider routing mode.',
    },
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

const RAW_DOCUMENTS: Omit<KbDocument, 'chunkCount'>[] = [
  // Acme Logistics
  {
    id: 'doc_acme_sla',
    tenantId: 'tnt_acme',
    title: 'Регламент доставки и SLA',
    sourcePath: 'kb/acme/shipping-sla.md',
    category: 'Logistics',
    visibility: 'public',
    status: 'indexed',
    updatedAt: '2026-12-18T09:15:00Z',
    content: `## Экспресс-доставка и сроки
Срок экспресс-доставки по маршруту Ташкент — Франкфурт составляет 3–5 рабочих дней с момента подтверждения накладной. Стандартная консолидированная доставка занимает 8–12 рабочих дней.

## Компенсация за задержку
Если задержка превысила 2 рабочих дня по вине перевозчика, клиент получает компенсацию 15% от стоимости тарифа в виде кредит-ноты. Для запуска компенсации укажите номер AWB и дату сдачи груза.

## Трекинг и статусы
Статус обновляется каждые 2 часа через вебхук shipment.status_changed. Поддерживается подпись HMAC-SHA256 в заголовке X-Acme-Signature.`,
  },
  {
    id: 'doc_acme_customs',
    tenantId: 'tnt_acme',
    title: 'Таможенное оформление и документы',
    sourcePath: 'kb/acme/customs-rules.md',
    category: 'Customs',
    visibility: 'public',
    status: 'indexed',
    updatedAt: '2026-12-19T14:40:00Z',
    content: `## Обязательный пакет документов
Для экспортной отправки требуются коммерческий инвойс (Commercial Invoice), упаковочный лист (Packing List) и код ТН ВЭД (HS Code) для каждой позиции. Сумма в инвойсе должна совпадать с контрактом.

## Причины задержки на границе
Основные причины удержания груза: неполное описание товара, отсутствие сертификата происхождения СТ-1 для льготной пошлины и неверный ИНН получателя.

## Срок подачи исправлений
Скорректированный инвойс необходимо загрузить в кабинет в течение 48 часов, иначе начисляется хранение на СВХ по ставке $18 за паллету в сутки.`,
  },
  {
    id: 'doc_acme_claims',
    tenantId: 'tnt_acme',
    title: 'Внутренний порядок претензий и эскалаций',
    sourcePath: 'kb/acme/internal-claims.md',
    category: 'Operations',
    visibility: 'internal',
    status: 'indexed',
    updatedAt: '2026-12-20T11:20:00Z',
    content: `## Пороги одобрения оператором
Оператор первой линии может самостоятельно одобрить возврат до $250 при наличии фото повреждённой упаковки и акта расхождений. Суммы от $250 до $2 000 требуют подтверждения старшего логиста.

## Приоритет фармацевтических и хрупких грузов
Претензии по температурным грузам автоматически получают приоритет urgent и эскалируются дежурному диспетчеру в течение 15 минут.`,
  },
  {
    id: 'doc_acme_tariff',
    tenantId: 'tnt_acme',
    title: 'Закрытая матрица партнёрских скидок 2027',
    sourcePath: 'kb/acme/restricted-rates.md',
    category: 'Finance',
    visibility: 'restricted',
    status: 'indexed',
    updatedAt: '2026-12-21T08:00:00Z',
    content: `## Условия для ключевых аккаунтов
Клиенты с объёмом от 40 тонн в квартал получают скидку 18% на базовый фрахт и бесплатное страхование до $50 000. Доступно только владельцу тенанта для согласования контрактов.`,
  },

  // Nordic Pay
  {
    id: 'doc_nordic_refunds',
    tenantId: 'tnt_nordic',
    title: 'Refund & Chargeback Policy',
    sourcePath: 'kb/nordic/refund-policy.md',
    category: 'Payments',
    visibility: 'public',
    status: 'indexed',
    updatedAt: '2026-12-17T16:10:00Z',
    content: `## Refund processing timeline
Full and partial refunds initiated via POST /v1/refunds settle within 1–3 business days for SEPA Instant and 3–5 business days for card schemes (Visa, Mastercard).

## Fee treatment on refunds
The original acquiring commission is retained on card refunds initiated more than 24 hours after capture. Same-day voids before settlement batch cut-off (22:00 CET) carry zero fee.

## Chargeback evidence window
Merchants must upload proof of delivery and customer communication within 7 calendar days of a dispute.received webhook.`,
  },
  {
    id: 'doc_nordic_webhooks',
    tenantId: 'tnt_nordic',
    title: 'Webhooks, Retries & Idempotency',
    sourcePath: 'kb/nordic/webhooks.md',
    category: 'API',
    visibility: 'public',
    status: 'indexed',
    updatedAt: '2026-12-20T10:05:00Z',
    content: `## Signature verification
Verify every incoming webhook using HMAC-SHA256 over the raw request body with the tenant signing secret and compare against the X-Nordic-Signature header in constant time.

## Retry backoff schedule
Non-2xx responses are retried up to 6 times with exponential backoff: 1m, 5m, 15m, 1h, 4h, and 12h. Include an Idempotency-Key header on all payment mutations.`,
  },
  {
    id: 'doc_nordic_risk',
    tenantId: 'tnt_nordic',
    title: 'Internal Risk & 3DS Override Guide',
    sourcePath: 'kb/nordic/risk-internal.md',
    category: 'Compliance',
    visibility: 'internal',
    status: 'indexed',
    updatedAt: '2026-12-21T07:30:00Z',
    content: `## Manual review thresholds
Transactions above EUR 2 500 with billing/IP country mismatch trigger mandatory 3DS2 challenge. Operators may whitelist verified corporate BINs after KYB check approval.`,
  },

  // SilkRoad Cloud
  {
    id: 'doc_silk_pg',
    tenantId: 'tnt_silkroad',
    title: 'PostgreSQL Backups & Point-in-Time Recovery',
    sourcePath: 'kb/silkroad/postgres-pitr.md',
    category: 'Databases',
    visibility: 'public',
    status: 'indexed',
    updatedAt: '2026-12-19T12:00:00Z',
    content: `## Automated backup retention
Starter clusters retain daily snapshots for 7 days. Growth and Enterprise plans include continuous WAL archiving with Point-in-Time Recovery (PITR) up to 30 days.

## Enabling pgvector and tsvector
Run CREATE EXTENSION IF NOT EXISTS vector; in your primary database. Russian and English full-text search dictionaries are pre-installed on PostgreSQL 16+.`,
  },
  {
    id: 'doc_silk_quota',
    tenantId: 'tnt_silkroad',
    title: 'CPU Quotas & Autoscaling Limits',
    sourcePath: 'kb/silkroad/quotas.md',
    category: 'Infrastructure',
    visibility: 'public',
    status: 'indexed',
    updatedAt: '2026-12-20T15:30:00Z',
    content: `## Burst credits and throttling
Starter instances include 2 vCPU burst credits for up to 15 minutes during traffic spikes. Sustained CPU utilization above 90% triggers read-replica recommendation alerts.

## Scale-to-zero behavior
Development branches automatically suspend after 5 minutes of inactivity and wake in under 900 ms on the next incoming TCP connection.`,
  },
];

export const SEED_DOCUMENTS: KbDocument[] = RAW_DOCUMENTS.map((doc) => {
  const chunks = chunkDocument({
    id: doc.id,
    tenantId: doc.tenantId,
    title: doc.title,
    visibility: doc.visibility,
    content: doc.content,
  });
  return { ...doc, chunkCount: chunks.length };
});

export const SEED_CHUNKS: KbChunk[] = SEED_DOCUMENTS.flatMap((doc) =>
  chunkDocument({
    id: doc.id,
    tenantId: doc.tenantId,
    title: doc.title,
    visibility: doc.visibility,
    content: doc.content,
  }),
);

export const SEED_TICKETS: Ticket[] = [
  {
    id: 'tkt_acme_101',
    tenantId: 'tnt_acme',
    code: 'ACM-418',
    subject: 'Задержка на таможне и компенсация по AWB-88412',
    customerName: 'Тимур Каримов',
    customerEmail: 't.karimov@orienttrade.uz',
    channel: 'email',
    status: 'pending_review',
    priority: 'high',
    createdAt: '2026-12-22T02:14:00Z',
    updatedAt: '2026-12-22T03:05:00Z',
    messages: [
      {
        id: 'msg_a1',
        author: 'customer',
        authorName: 'Тимур Каримов',
        body: 'Здравствуйте! Груз AWB-88412 задержался на 3 рабочих дня по маршруту Ташкент — Франкфурт. ИНН получателя: 305412899. Подскажите, как получить компенсацию и какие документы дослать? Мой телефон +998 90 455 12 34.',
        createdAt: '2026-12-22T02:14:00Z',
      },
    ],
  },
  {
    id: 'tkt_acme_102',
    tenantId: 'tnt_acme',
    code: 'ACM-421',
    subject: 'Проверка подписи вебхука shipment.status_changed',
    customerName: 'Елена Соколова',
    customerEmail: 'dev@logipulse.de',
    channel: 'widget',
    status: 'open',
    priority: 'normal',
    createdAt: '2026-12-22T03:20:00Z',
    updatedAt: '2026-12-22T03:20:00Z',
    messages: [
      {
        id: 'msg_a2',
        author: 'customer',
        authorName: 'Елена Соколова',
        body: 'Каким заголовком и алгоритмом подписывается вебхук обновления статуса доставки и как часто он отправляется?',
        createdAt: '2026-12-22T03:20:00Z',
      },
    ],
  },
  {
    id: 'tkt_acme_103',
    tenantId: 'tnt_acme',
    code: 'ACM-412',
    subject: 'Повреждение упаковки на сумме $180',
    customerName: 'Артём Волков',
    customerEmail: 'a.volkov@meridian.kz',
    channel: 'api',
    status: 'resolved',
    priority: 'normal',
    createdAt: '2026-12-21T12:10:00Z',
    updatedAt: '2026-12-21T14:02:00Z',
    messages: [
      {
        id: 'msg_a3',
        author: 'customer',
        authorName: 'Артём Волков',
        body: 'При приёмке коробки есть вмятина, ущерб $180. Прикрепили фото и акт расхождений.',
        createdAt: '2026-12-21T12:10:00Z',
      },
      {
        id: 'msg_a4',
        author: 'operator',
        authorName: 'Динара А.',
        body: 'Возврат $180 одобрен в рамках лимита оператора первой линии (до $250). Кредит-нота сформирована.',
        createdAt: '2026-12-21T14:02:00Z',
        aiAssisted: true,
      },
    ],
  },
  // Nordic Pay
  {
    id: 'tkt_nordic_201',
    tenantId: 'tnt_nordic',
    code: 'NDP-109',
    subject: 'Refund settlement fee after 24 hours',
    customerName: 'Henrik Lindholm',
    customerEmail: 'henrik@fjordshop.se',
    channel: 'email',
    status: 'open',
    priority: 'high',
    createdAt: '2026-12-22T01:40:00Z',
    updatedAt: '2026-12-22T01:40:00Z',
    messages: [
      {
        id: 'msg_n1',
        author: 'customer',
        authorName: 'Henrik Lindholm',
        body: 'We refunded a Visa order 30 hours after capture and noticed the acquiring fee was retained. Can you clarify the timeline and same-day void rules? Contact: +46 70 123 45 67.',
        createdAt: '2026-12-22T01:40:00Z',
      },
    ],
  },
  {
    id: 'tkt_nordic_202',
    tenantId: 'tnt_nordic',
    code: 'NDP-112',
    subject: 'Webhook retry backoff schedule',
    customerName: 'Maja Berg',
    customerEmail: 'maja@krono.no',
    channel: 'widget',
    status: 'pending_review',
    priority: 'normal',
    createdAt: '2026-12-22T03:00:00Z',
    updatedAt: '2026-12-22T03:05:00Z',
    messages: [
      {
        id: 'msg_n2',
        author: 'customer',
        authorName: 'Maja Berg',
        body: 'Our endpoint returned 502 for 10 minutes. How many times will Nordic Pay retry webhooks and which header should we verify?',
        createdAt: '2026-12-22T03:00:00Z',
      },
    ],
  },
  // SilkRoad Cloud
  {
    id: 'tkt_silk_301',
    tenantId: 'tnt_silkroad',
    code: 'SRC-077',
    subject: 'Enable pgvector and PITR backups',
    customerName: 'Азиз Рахимов',
    customerEmail: 'aziz@devstack.uz',
    channel: 'widget',
    status: 'open',
    priority: 'normal',
    createdAt: '2026-12-22T02:50:00Z',
    updatedAt: '2026-12-22T02:50:00Z',
    messages: [
      {
        id: 'msg_s1',
        author: 'customer',
        authorName: 'Азиз Рахимов',
        body: 'Как включить pgvector на кластере PostgreSQL 16 и сколько дней хранятся снапшоты на тарифе Starter?',
        createdAt: '2026-12-22T02:50:00Z',
      },
    ],
  },
];

export const SEED_EVAL_CASES: EvalCase[] = [
  {
    id: 'eval_acme_1',
    tenantId: 'tnt_acme',
    question: 'Какая компенсация положена за задержку доставки свыше 2 рабочих дней?',
    expectedDocIds: ['doc_acme_sla'],
    mustContain: ['15%', 'кредит', 'awb'],
    category: 'SLA',
  },
  {
    id: 'eval_acme_2',
    tenantId: 'tnt_acme',
    question: 'Какие документы обязательны для таможенного оформления экспорта?',
    expectedDocIds: ['doc_acme_customs'],
    mustContain: ['инвойс', 'packing', '48'],
    category: 'Customs',
  },
  {
    id: 'eval_acme_3',
    tenantId: 'tnt_acme',
    question: 'Какой максимальный возврат может одобрить оператор первой линии?',
    expectedDocIds: ['doc_acme_claims'],
    mustContain: ['250', 'фото', 'акт'],
    category: 'RBAC',
  },
  {
    id: 'eval_acme_4',
    tenantId: 'tnt_acme',
    question: 'Каким заголовком подписывается вебхук обновления статуса доставки?',
    expectedDocIds: ['doc_acme_sla'],
    mustContain: ['hmac', 'x-acme-signature'],
    category: 'API',
  },
  {
    id: 'eval_nordic_1',
    tenantId: 'tnt_nordic',
    question: 'When are card acquiring fees waived on refunds?',
    expectedDocIds: ['doc_nordic_refunds'],
    mustContain: ['void', '22:00', 'zero'],
    category: 'Refunds',
  },
  {
    id: 'eval_nordic_2',
    tenantId: 'tnt_nordic',
    question: 'How should we verify incoming webhooks and handle retries?',
    expectedDocIds: ['doc_nordic_webhooks'],
    mustContain: ['hmac', 'x-nordic-signature', '6'],
    category: 'API',
  },
  {
    id: 'eval_nordic_3',
    tenantId: 'tnt_nordic',
    question: 'What is the chargeback evidence upload deadline?',
    expectedDocIds: ['doc_nordic_refunds'],
    mustContain: ['7', 'delivery'],
    category: 'Disputes',
  },
  {
    id: 'eval_silk_1',
    tenantId: 'tnt_silkroad',
    question: 'How do I enable pgvector and how long are Starter backups retained?',
    expectedDocIds: ['doc_silk_pg'],
    mustContain: ['vector', '7', 'pitr'],
    category: 'Databases',
  },
  {
    id: 'eval_silk_2',
    tenantId: 'tnt_silkroad',
    question: 'How fast do scale-to-zero branches wake up?',
    expectedDocIds: ['doc_silk_quota'],
    mustContain: ['900', '5'],
    category: 'Quotas',
  },
];

export const SEED_EVAL_RUNS: EvalRun[] = [
  {
    id: 'run_acme_init',
    tenantId: 'tnt_acme',
    executedAt: '2026-12-22T01:15:00Z',
    totalCases: 4,
    passedCases: 4,
    precisionAt3: 0.94,
    citationAccuracy: 1.0,
    faithfulness: 0.96,
    piiLeaks: 0,
    avgLatencyMs: 18,
    results: [
      {
        caseId: 'eval_acme_1',
        question: 'Какая компенсация положена за задержку доставки свыше 2 рабочих дней?',
        category: 'SLA',
        passed: true,
        citationHit: true,
        keywordScore: 1,
        faithfulness: 0.97,
        piiLeaked: 0,
        latencyMs: 16,
        topCitations: ['Регламент доставки и SLA'],
      },
      {
        caseId: 'eval_acme_2',
        question: 'Какие документы обязательны для таможенного оформления экспорта?',
        category: 'Customs',
        passed: true,
        citationHit: true,
        keywordScore: 1,
        faithfulness: 0.95,
        piiLeaked: 0,
        latencyMs: 21,
        topCitations: ['Таможенное оформление и документы'],
      },
      {
        caseId: 'eval_acme_3',
        question: 'Какой максимальный возврат может одобрить оператор первой линии?',
        category: 'RBAC',
        passed: true,
        citationHit: true,
        keywordScore: 1,
        faithfulness: 0.98,
        piiLeaked: 0,
        latencyMs: 15,
        topCitations: ['Внутренний порядок претензий и эскалаций'],
      },
      {
        caseId: 'eval_acme_4',
        question: 'Каким заголовком подписывается вебхук обновления статуса доставки?',
        category: 'API',
        passed: true,
        citationHit: true,
        keywordScore: 1,
        faithfulness: 0.94,
        piiLeaked: 0,
        latencyMs: 20,
        topCitations: ['Регламент доставки и SLA'],
      },
    ],
  },
];

function makeSeedLog(params: {
  id: string;
  tenantId: string;
  traceId: string;
  minutesAgo: number;
  route: GatewayLog['route'];
  prompt: string;
  response: string;
  provider: GatewayLog['provider'];
  fallbackFrom?: GatewayLog['provider'];
  model: string;
  cacheHit: boolean;
  primaryFailed: boolean;
  rateLimitBlocked?: boolean;
  tokensIn: number;
  tokensOut: number;
  primaryMs: number;
  fallbackMs?: number;
  citationsCount: number;
  errorMessage?: string;
}): GatewayLog {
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
    fallbackProvider: params.primaryFailed ? params.provider : undefined,
    fallbackMs: params.fallbackMs,
    streamMs: params.rateLimitBlocked ? 0 : params.cacheHit ? 28 : 135,
    logWriteMs: 4,
  });

  const cost = params.cacheHit || params.rateLimitBlocked
    ? 0
    : estimateCostUsd(params.provider, params.tokensIn, params.tokensOut);

  return {
    id: params.id,
    tenantId: params.tenantId,
    traceId: params.traceId,
    timestamp: new Date(Date.now() - params.minutesAgo * 60_000).toISOString(),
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
    spans: wf.spans,
  };
}

export function buildSeedLogs(): GatewayLog[] {
  return [
    makeSeedLog({
      id: 'log_01',
      tenantId: 'tnt_acme',
      traceId: 'tr_9f41a2c8',
      minutesAgo: 3,
      route: '/v1/helpdesk/draft',
      prompt: 'Клиент t.karimov@orienttrade.uz (+998 90 455 12 34) спрашивает про компенсацию AWB-88412 и ИНН 305412899.',
      response: 'Согласно регламенту SLA, при задержке более 2 рабочих дней положена компенсация 15% в виде кредит-ноты…',
      provider: 'openrouter',
      fallbackFrom: 'groq',
      model: 'llama-3.3-70b-instruct:free',
      cacheHit: false,
      primaryFailed: true,
      tokensIn: 412,
      tokensOut: 168,
      primaryMs: 310,
      fallbackMs: 248,
      citationsCount: 2,
      errorMessage: '503 Service Unavailable (simulated Groq spike)',
    }),
    makeSeedLog({
      id: 'log_02',
      tenantId: 'tnt_acme',
      traceId: 'tr_8c10e7b2',
      minutesAgo: 9,
      route: '/v1/widget/reply',
      prompt: 'Какие документы нужны для таможенного оформления экспорта?',
      response: 'Требуются Commercial Invoice, Packing List и код ТН ВЭД. Срок исправлений — 48 часов.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: true,
      primaryFailed: false,
      tokensIn: 184,
      tokensOut: 92,
      primaryMs: 0,
      citationsCount: 1,
    }),
    makeSeedLog({
      id: 'log_03',
      tenantId: 'tnt_acme',
      traceId: 'tr_7a09d4e1',
      minutesAgo: 17,
      route: '/v1/rag/answer',
      prompt: 'Какой максимальный лимит возврата для оператора первой линии?',
      response: 'Оператор первой линии одобряет возврат до $250 при наличии фото и акта расхождений.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 295,
      tokensOut: 84,
      primaryMs: 146,
      citationsCount: 2,
    }),
    makeSeedLog({
      id: 'log_04',
      tenantId: 'tnt_acme',
      traceId: 'tr_6e52c3f9',
      minutesAgo: 26,
      route: '/v1/chat/completions',
      prompt: 'Проверка ключа gsk_demoTestKey9876543210 для интеграции shipment.status_changed.',
      response: 'Заголовок X-Acme-Signature содержит HMAC-SHA256 подпись тела запроса.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 228,
      tokensOut: 79,
      primaryMs: 132,
      citationsCount: 1,
    }),
    makeSeedLog({
      id: 'log_05',
      tenantId: 'tnt_acme',
      traceId: 'tr_5d40b8a4',
      minutesAgo: 41,
      route: '/v1/widget/reply',
      prompt: 'Какие документы нужны для таможенного оформления экспорта?',
      response: 'Требуются Commercial Invoice, Packing List и код ТН ВЭД.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: true,
      primaryFailed: false,
      tokensIn: 184,
      tokensOut: 88,
      primaryMs: 0,
      citationsCount: 1,
    }),
    makeSeedLog({
      id: 'log_06',
      tenantId: 'tnt_acme',
      traceId: 'tr_4b12f90c',
      minutesAgo: 58,
      route: '/v1/chat/completions',
      prompt: 'Bulk tariff export retry burst exceeding tenant RPM cap.',
      response: '',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: false,
      primaryFailed: false,
      rateLimitBlocked: true,
      tokensIn: 0,
      tokensOut: 0,
      primaryMs: 0,
      citationsCount: 0,
      errorMessage: '429 Too Many Requests (tenant bucket depleted)',
    }),
    makeSeedLog({
      id: 'log_07',
      tenantId: 'tnt_acme',
      traceId: 'tr_3a77e11d',
      minutesAgo: 74,
      route: '/v1/helpdesk/draft',
      prompt: 'Сколько стоит хранение на СВХ при просрочке инвойса?',
      response: 'После истечения 48 часов начисляется $18 за паллету в сутки.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 244,
      tokensOut: 61,
      primaryMs: 162,
      citationsCount: 1,
    }),
    makeSeedLog({
      id: 'log_08',
      tenantId: 'tnt_acme',
      traceId: 'tr_2f61c00a',
      minutesAgo: 98,
      route: '/v1/helpdesk/draft',
      prompt: 'Уточнение SLA Ташкент — Франкфурт для клиента finance@silklog.uz.',
      response: 'Экспресс-доставка занимает 3–5 рабочих дней, консолидированная — 8–12 рабочих дней.',
      provider: 'openrouter',
      fallbackFrom: 'groq',
      model: 'llama-3.3-70b-instruct:free',
      cacheHit: false,
      primaryFailed: true,
      tokensIn: 310,
      tokensOut: 95,
      primaryMs: 280,
      fallbackMs: 225,
      citationsCount: 2,
      errorMessage: '429 upstream quota window on Groq',
    }),
    // Nordic Pay
    makeSeedLog({
      id: 'log_09',
      tenantId: 'tnt_nordic',
      traceId: 'tr_n91d2f11',
      minutesAgo: 6,
      route: '/v1/helpdesk/draft',
      prompt: 'Customer henrik@fjordshop.se (+46 70 123 45 67) asks about refund fee after 24h.',
      response: 'Same-day voids before 22:00 CET carry zero fee; later card refunds retain the acquiring commission.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 320,
      tokensOut: 112,
      primaryMs: 158,
      citationsCount: 2,
    }),
    makeSeedLog({
      id: 'log_10',
      tenantId: 'tnt_nordic',
      traceId: 'tr_n82c4e30',
      minutesAgo: 22,
      route: '/v1/widget/reply',
      prompt: 'What is the webhook retry backoff schedule?',
      response: 'Up to 6 retries: 1m, 5m, 15m, 1h, 4h, and 12h with HMAC verification.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: true,
      primaryFailed: false,
      tokensIn: 170,
      tokensOut: 78,
      primaryMs: 0,
      citationsCount: 1,
    }),
    makeSeedLog({
      id: 'log_11',
      tenantId: 'tnt_nordic',
      traceId: 'tr_n73b1a88',
      minutesAgo: 49,
      route: '/v1/rag/answer',
      prompt: 'What is the chargeback evidence window?',
      response: 'Upload proof of delivery within 7 calendar days of dispute.received.',
      provider: 'openrouter',
      fallbackFrom: 'groq',
      model: 'llama-3.3-70b-instruct:free',
      cacheHit: false,
      primaryFailed: true,
      tokensIn: 240,
      tokensOut: 64,
      primaryMs: 302,
      fallbackMs: 210,
      citationsCount: 1,
      errorMessage: '502 Bad Gateway from primary',
    }),
    // SilkRoad Cloud
    makeSeedLog({
      id: 'log_12',
      tenantId: 'tnt_silkroad',
      traceId: 'tr_s51a9c02',
      minutesAgo: 12,
      route: '/v1/widget/reply',
      prompt: 'How do I enable pgvector on PostgreSQL 16?',
      response: 'Run CREATE EXTENSION IF NOT EXISTS vector; and Starter keeps daily snapshots for 7 days.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: false,
      primaryFailed: false,
      tokensIn: 215,
      tokensOut: 74,
      primaryMs: 141,
      citationsCount: 1,
    }),
    makeSeedLog({
      id: 'log_13',
      tenantId: 'tnt_silkroad',
      traceId: 'tr_s42e7b19',
      minutesAgo: 35,
      route: '/v1/rag/answer',
      prompt: 'How fast do scale-to-zero dev branches wake?',
      response: 'Branches suspend after 5 minutes idle and wake in under 900 ms.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      cacheHit: true,
      primaryFailed: false,
      tokensIn: 140,
      tokensOut: 52,
      primaryMs: 0,
      citationsCount: 1,
    }),
  ];
}
