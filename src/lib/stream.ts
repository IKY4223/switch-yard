import type { Citation, GatewayLog, GatewayStats, GatewayTelemetryPoint, Language, UserRole } from './types';

export interface StreamGatewayRequest {
  tenantId: string;
  prompt: string;
  route: GatewayLog['route'];
  role: UserRole | 'public';
  language: Language;
  simulateFailure?: boolean;
}

export interface StreamGatewayCallbacks {
  onMeta?: (meta: { traceId: string; piiMasked: number }) => void;
  onCitations?: (citations: Citation[]) => void;
  onFallback?: (info: { from: string; to: string; reason?: string }) => void;
  onDelta: (chunk: string) => void;
  onDone?: (payload: {
    trace: GatewayLog;
    stats?: GatewayStats;
    telemetry?: GatewayTelemetryPoint[];
  }) => void;
  onError?: (message: string, trace?: GatewayLog) => void;
}

export async function readJsonResponse<T>(res: Response, endpoint: string): Promise<T> {
  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${endpoint})`);
  }
  if (!contentType.includes('application/json')) {
    throw new Error(
      `API endpoint ${endpoint} returned ${contentType || 'non-JSON'} instead of JSON. Check serverless routing for /api/*.`,
    );
  }
  return (await res.json()) as T;
}

export async function streamGateway(
  request: StreamGatewayRequest,
  callbacks: StreamGatewayCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/gateway/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => 'Stream request failed');
    callbacks.onError?.(errText || `HTTP ${res.status}`);
    return;
  }
  if (!contentType.includes('text/event-stream')) {
    callbacks.onError?.(
      `API endpoint /api/gateway/stream returned ${contentType || 'non-SSE'} instead of text/event-stream.`,
    );
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const block of events) {
      const line = block
        .split('\n')
        .find((l) => l.startsWith('data:'));
      if (!line) continue;

      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;

      try {
        const evt = JSON.parse(jsonStr);
        if (evt.type === 'meta') {
          callbacks.onMeta?.({ traceId: evt.traceId, piiMasked: evt.piiMasked ?? 0 });
        } else if (evt.type === 'citations' && Array.isArray(evt.citations)) {
          callbacks.onCitations?.(evt.citations);
        } else if (evt.type === 'fallback') {
          callbacks.onFallback?.({ from: evt.from, to: evt.to, reason: evt.reason });
        } else if (evt.type === 'delta' && typeof evt.text === 'string') {
          callbacks.onDelta(evt.text);
        } else if (evt.type === 'done' && evt.trace) {
          callbacks.onDone?.({
            trace: evt.trace,
            stats: evt.stats,
            telemetry: evt.telemetry,
          });
        } else if (evt.type === 'error') {
          callbacks.onError?.(evt.message ?? 'Gateway error', evt.trace);
        }
      } catch {
        // Ignore malformed SSE chunk
      }
    }
  }
}
