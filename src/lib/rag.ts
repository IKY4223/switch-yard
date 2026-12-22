import type { Citation, DocVisibility, KbChunk, KbDocument, UserRole } from './types';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'have', 'has', 'how', 'can', 'what', 'when', 'where', 'into', 'your', 'our', 'will',
  'как', 'что', 'где', 'когда', 'для', 'или', 'при', 'без', 'под', 'над', 'это', 'все', 'ещё', 'еще', 'уже', 'если', 'быть', 'есть', 'наш', 'ваш', 'по', 'на', 'из', 'от', 'до', 'не', 'да',
]);

/** Tokenize Cyrillic + Latin text consistently for lexical and vector scoring. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

function hashNgram(str: string, dims: number): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % dims;
}

/**
 * Deterministic hashed character n-gram embedding (simulates pgvector cosine similarity offline
 * for both Cyrillic and Latin queries with zero external embedding API dependency).
 */
export function embedText(text: string, dims = 128): number[] {
  const vec = new Float64Array(dims);
  const tokens = tokenize(text);
  for (const token of tokens) {
    // Word-level feature (stronger weight)
    vec[hashNgram(`w:${token}`, dims)] += 2.2;
    // Character 3-grams capture Russian morphology (declensions, prefixes)
    if (token.length >= 3) {
      for (let i = 0; i <= token.length - 3; i += 1) {
        const tri = token.slice(i, i + 3);
        vec[hashNgram(`c:${tri}`, dims)] += 1.0;
      }
    }
    // Character 4-grams sharpen technical acronyms & exact prefixes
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

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
  }
  return dot;
}

export function scoreLexical(query: string, chunkText: string, heading: string): number {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return 0;
  const docTokens = tokenize(chunkText);
  const headingTokens = new Set(tokenize(heading));
  const freq = new Map<string, number>();
  for (const t of docTokens) {
    freq.set(t, (freq.get(t) ?? 0) + 1);
  }

  let score = 0;
  const docLen = Math.max(docTokens.length, 1);
  for (const q of qTokens) {
    const tf = freq.get(q) ?? 0;
    if (tf > 0) {
      // BM25-inspired saturation
      const saturated = (tf * 2.2) / (tf + 1.2 * (0.35 + 0.65 * (docLen / 45)));
      score += saturated;
    } else {
      // Prefix stem fallback for Russian inflection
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

export function allowedVisibilitiesForRole(role: UserRole | 'public'): DocVisibility[] {
  if (role === 'owner') return ['public', 'internal', 'restricted'];
  if (role === 'operator') return ['public', 'internal'];
  if (role === 'viewer') return ['public', 'internal'];
  return ['public'];
}

export function chunkDocument(doc: Pick<KbDocument, 'id' | 'tenantId' | 'title' | 'visibility' | 'content'>): KbChunk[] {
  const sections = doc.content.split(/\n(?=##\s+)/).map((s) => s.trim()).filter(Boolean);
  if (sections.length === 0) return [];

  return sections.map((section, idx) => {
    const lines = section.split('\n');
    const first = lines[0] ?? '';
    const isHeading = first.startsWith('#');
    const heading = isHeading ? first.replace(/^#+\s*/, '').trim() : doc.title;
    const content = isHeading ? lines.slice(1).join('\n').trim() || first : section;
    return {
      id: `${doc.id}-c${idx + 1}`,
      documentId: doc.id,
      tenantId: doc.tenantId,
      index: idx,
      heading,
      content,
      visibility: doc.visibility,
    };
  });
}

export interface HybridSearchOptions {
  tenantId: string;
  query: string;
  role: UserRole | 'public';
  topK?: number;
  rrfK?: number;
}

export interface HybridSearchResult extends Citation {
  lexicalScore: number;
  vectorScore: number;
  rrfScore: number;
  visibility: DocVisibility;
}

/**
 * Reciprocal Rank Fusion combining lexical (tsvector) and vector (pgvector) scores,
 * strictly enforcing tenant RLS isolation and role visibility filtering.
 */
export function hybridSearchRRF(
  documents: KbDocument[],
  chunks: KbChunk[],
  options: HybridSearchOptions,
): HybridSearchResult[] {
  const topK = options.topK ?? 4;
  const rrfK = options.rrfK ?? 40;
  const allowedVis = new Set(allowedVisibilitiesForRole(options.role));
  const docMap = new Map(
    documents
      .filter((d) => d.tenantId === options.tenantId && d.status === 'indexed' && allowedVis.has(d.visibility))
      .map((d) => [d.id, d]),
  );

  // RLS guard: only inspect chunks belonging to active tenant & allowed visibility
  const eligibleChunks = chunks.filter((c) => c.tenantId === options.tenantId && docMap.has(c.documentId));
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

  const lexRankMap = new Map<string, number>();
  lexicalOrder.forEach((item, idx) => lexRankMap.set(item.chunk.id, idx + 1));

  const vecRankMap = new Map<string, number>();
  vectorOrder.forEach((item, idx) => vecRankMap.set(item.chunk.id, idx + 1));

  const fused = scored
    .map((item) => {
      const lexicalRank = lexRankMap.get(item.chunk.id) ?? 99;
      const vectorRank = vecRankMap.get(item.chunk.id) ?? 99;
      const rrfScore = 1 / (rrfK + lexicalRank) + 1 / (rrfK + vectorRank);
      const doc = docMap.get(item.chunk.documentId)!;
      const snippet = item.chunk.content.length > 220
        ? `${item.chunk.content.slice(0, 217).trim()}...`
        : item.chunk.content;

      return {
        documentId: doc.id,
        chunkId: item.chunk.id,
        title: doc.title,
        heading: item.chunk.heading,
        snippet,
        score: Number((Math.min(0.99, item.vectorScore * 0.55 + (item.lexicalScore > 0 ? 0.35 : 0.05) + rrfScore * 3.5)).toFixed(3)),
        lexicalScore: Number(item.lexicalScore.toFixed(2)),
        vectorScore: Number(item.vectorScore.toFixed(3)),
        lexicalRank,
        vectorRank,
        rrfScore: Number(rrfScore.toFixed(5)),
        visibility: doc.visibility,
      };
    })
    .filter((r) => r.lexicalScore > 0 || r.vectorScore > 0.11)
    .sort((a, b) => b.rrfScore - a.rrfScore);

  return fused.slice(0, topK);
}
