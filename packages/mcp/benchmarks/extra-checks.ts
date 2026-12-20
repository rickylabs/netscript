import type { DocFact, DocQuestion, FrozenDocsSnapshot } from './agent-eval.ts';
import type { GuidanceResult } from '../src/domain/docs/guidance-contract.ts';
import { indexGuidanceDocuments } from '../src/domain/docs/guidance-parser.ts';
import { resolveGuidanceLinks } from '../src/domain/docs/guidance-links.ts';
import { normalizeDocsSlug } from '../src/domain/docs/docs-corpus-port.ts';
import { tokens } from './doc-retrieval.ts';

export interface HardQuestion {
  id: string;
  kind: 'decision' | 'fault' | 'several-topics' | 'not-available';
  groups: number[];
  question: string;
  api: 'same' | 'changed';
  facts: DocFact[];
  removed: string[];
  statements: { text: string; source: string }[];
  wrong: string[];
  fault?: string;
  /** Identifying terms and explicit denial phrases for `not-available` retrieval checks. */
  denial?: {
    subject: string[];
    phrases?: string[];
  };
}

export interface ExtraChecks {
  question: string;
  wordings?: { kind: 'typo' | 'other-framework' | 'error' | 'vague'; question: string }[];
  links?: Record<'old' | 'new', { prerequisite: string[]; next: string[] }>;
}

export interface ExtraScore {
  otherWordsHits: number;
  otherWordsTotal: number;
  usefulTokens: number;
  recommendationTokens: number;
  firstResponse: boolean | null;
  linksHits: number;
  linksTotal: number;
}

export function summarizeExtra(
  rows: readonly ExtraScore[],
): Omit<ExtraScore, 'firstResponse'> & {
  usefulResults: number;
  firstResponseHits: number;
  firstResponseTotal: number;
} {
  const sum = (key: Exclude<keyof ExtraScore, 'firstResponse'>) =>
    rows.reduce((n, r) => n + r[key], 0);
  const usefulTokens = sum('usefulTokens'), recommendationTokens = sum('recommendationTokens');
  return {
    otherWordsHits: sum('otherWordsHits'),
    otherWordsTotal: sum('otherWordsTotal'),
    usefulTokens,
    recommendationTokens,
    usefulResults: recommendationTokens ? usefulTokens / recommendationTokens : 0,
    firstResponseHits: rows.filter((r) => r.firstResponse).length,
    firstResponseTotal: rows.filter((r) => r.firstResponse !== null).length,
    linksHits: sum('linksHits'),
    linksTotal: sum('linksTotal'),
  };
}

// The public response omits the source. Match the same section, relation and target
// in the graph used by the server, restricted to the first eight ranked sections.
export function scoreExtras(snapshot: FrozenDocsSnapshot, side: 'old' | 'new') {
  const graph = resolveGuidanceLinks(indexGuidanceDocuments(snapshot.documents));
  return async (
    q: DocQuestion,
    g: GuidanceResult,
    find: (intent: string, limit?: number) => Promise<GuidanceResult>,
    matches: (text: string, fact: DocFact) => boolean,
  ): Promise<ExtraScore> => {
    const expected = new Set(q.pages[side].map(normalizeDocsSlug));
    const right = (r: { slug: string }) => expected.has(normalizeDocsSlug(r.slug));
    const words = expected.size ? q.extra?.wordings ?? [] : [];
    let otherWordsHits = 0;
    for (const w of words) {
      if ((await find(w.question)).recommendations.slice(0, 3).some(right)) otherWordsHits++;
    }
    const links = q.extra?.links?.[side];
    const top8 = links && expected.size && g.related.length > 0
      ? (await find(q.question, 8)).recommendations.slice(0, 8)
      : g.recommendations.slice(0, 8);
    const related = top8.filter(right).flatMap((r) => graph.get(r.slug + '#' + r.section) ?? []);
    let linksHits = 0, linksTotal = 0;
    if (links && expected.size) {
      for (const relation of ['prerequisite', 'next'] as const) {
        const targets = links[relation].map(normalizeDocsSlug);
        linksTotal++;
        if (
          g.related.some((l) =>
            l.relation === relation && targets.includes(l.slug) &&
            related.some((e) =>
              e.relation === relation && e.target.slug === l.slug && e.target.section === l.section
            )
          )
        ) linksHits++;
      }
    }
    let usefulTokens = 0, recommendationTokens = 0;
    if (expected.size) {
      for (const r of g.recommendations) {
        const size = tokens(JSON.stringify(r));
        recommendationTokens += size;
        if (right(r)) usefulTokens += size;
      }
    }
    // Exclude the echoed question and JSON field names.
    const text: string[] = [];
    JSON.stringify({ ...g, intent: undefined }, (_, v) => {
      if (typeof v === 'string') text.push(v);
      return v;
    });
    const response = text.join('\n');
    return {
      otherWordsHits,
      otherWordsTotal: words.length,
      usefulTokens,
      recommendationTokens,
      firstResponse: q.facts.length ? q.facts.every((f) => matches(response, f)) : null,
      linksHits,
      linksTotal,
    };
  };
}
