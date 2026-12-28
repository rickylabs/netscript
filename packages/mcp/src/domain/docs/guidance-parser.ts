import {
  GUIDANCE_MAX_CODE_CHARACTERS,
  GUIDANCE_MAX_CODE_EXCERPTS_PER_RECOMMENDATION,
  type GuidanceCodeExcerpt,
  type GuidanceLinkRelation,
} from './guidance-contract.ts';
import type { DocsDocument, DocsSection } from './docs-corpus-port.ts';
import { normalizeDocsSlug, slugifyDocsHeading } from './docs-corpus-port.ts';
import { type GuidanceTerm, guidanceTerms, tokenizeGuidance } from './guidance-terms.ts';

/** One normalized direct internal documentation route. */
export interface GuidanceLinkEdge {
  readonly targetSlug: string;
  readonly targetSection?: string;
  readonly relation: GuidanceLinkRelation;
}

/**
 * Words that name a section, parsed once at index time and scored field by field.
 *
 * Page-level names (title, page slug) belong only to the page's first section, the one that is
 * the page. Later sections keep the title in their body tokens but not as identity, so one
 * page's title cannot lift every section of that page above an exact heading elsewhere.
 */
export interface GuidanceSectionIdentity {
  readonly title: readonly GuidanceTerm[];
  readonly heading: readonly GuidanceTerm[];
  readonly slug: readonly GuidanceTerm[];
}

/** One parsed section consumed by the deterministic ranker. */
export interface IndexedGuidanceSection {
  readonly id: string;
  readonly slug: string;
  readonly section: string;
  readonly level: number;
  readonly heading: string;
  readonly title: string;
  readonly content: string;
  readonly tokens: readonly string[];
  readonly tokenCounts: ReadonlyMap<string, number>;
  readonly identity: GuidanceSectionIdentity;
  readonly code: readonly GuidanceCodeExcerpt[];
  readonly links: readonly GuidanceLinkEdge[];
}

/** Parse canonical documentation into immutable section records. */
export function indexGuidanceDocuments(
  documents: Iterable<DocsDocument>,
): IndexedGuidanceSection[] {
  return [...documents].flatMap(indexDocument);
}

function indexDocument(document: DocsDocument): IndexedGuidanceSection[] {
  const sections = document.sectionContents.length > 0
    ? document.sectionContents
    : [{ heading: document.title, slug: 'overview', level: 1, content: document.content }];
  return sections.map((section, index) => indexSection(document, section, index === 0));
}

function indexSection(
  document: DocsDocument,
  section: DocsSection,
  namesPage: boolean,
): IndexedGuidanceSection {
  const slug = normalizeDocsSlug(document.slug);
  const citation = { slug, section: section.slug, heading: section.heading };
  const tokens = tokenizeGuidance(
    `${document.title} ${section.heading} ${slug} ${section.slug} ${section.content}`,
  );
  return {
    id: `${slug}#${section.slug}`,
    slug,
    section: section.slug,
    level: section.level,
    heading: section.heading,
    title: document.title,
    content: section.content,
    tokens,
    tokenCounts: tokenCounts(tokens),
    identity: {
      title: namesPage ? guidanceTerms(document.title) : [],
      heading: guidanceTerms(section.heading),
      slug: guidanceTerms(namesPage ? `${slug} ${section.slug}` : section.slug),
    },
    code: parseCodeExcerpts(section.content, citation),
    links: parseInternalLinks(section.content, slug, inferLinkRelation(section.heading)),
  };
}

function parseCodeExcerpts(
  content: string,
  source: GuidanceCodeExcerpt['source'],
): readonly GuidanceCodeExcerpt[] {
  const excerpts: GuidanceCodeExcerpt[] = [];
  for (const match of content.matchAll(/```([\w.+-]*)[^\S\r\n]*\r?\n([\s\S]*?)```/g)) {
    excerpts.push({
      language: match[1] || 'text',
      code: (match[2] ?? '').trim().slice(0, GUIDANCE_MAX_CODE_CHARACTERS),
      source,
    });
  }
  for (
    const match of content.matchAll(
      /lang\s*:\s*["']([^"']+)["'][\s\S]*?code\s*:\s*("(?:\\.|[^"\\])*")/g,
    )
  ) {
    try {
      const code = JSON.parse(match[2] ?? '""');
      if (typeof code === 'string') {
        excerpts.push({
          language: match[1] ?? 'text',
          code: code.slice(0, GUIDANCE_MAX_CODE_CHARACTERS),
          source,
        });
      }
    } catch {
      // Malformed Vento data is prose, not an uncited executable example.
    }
  }
  return excerpts.slice(0, GUIDANCE_MAX_CODE_EXCERPTS_PER_RECOMMENDATION);
}

function parseInternalLinks(
  content: string,
  sourceSlug: string,
  relation: GuidanceLinkRelation,
): readonly GuidanceLinkEdge[] {
  const edges: GuidanceLinkEdge[] = [];
  for (const match of content.matchAll(/\[[^\]]+\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)) {
    const target = match[1];
    if (!target || /^(?:https?:|mailto:|tel:)/i.test(target)) continue;
    const resolved = resolveInternalTarget(sourceSlug, target);
    if (resolved) edges.push({ ...resolved, relation });
  }
  return edges;
}

function resolveInternalTarget(
  sourceSlug: string,
  target: string,
): Pick<GuidanceLinkEdge, 'targetSlug' | 'targetSection'> | undefined {
  try {
    const base = new URL(`https://docs.invalid/${sourceSlug}`);
    const resolved = new URL(target, base);
    if (resolved.origin !== base.origin) return undefined;
    const targetSlug = target.startsWith('#')
      ? sourceSlug
      : normalizeDocsSlug(decodeURIComponent(resolved.pathname));
    const fragment = decodeURIComponent(resolved.hash.slice(1)).trim();
    const targetSection = fragment
      ? (/^[a-z0-9_-]+$/.test(fragment) ? fragment : slugifyDocsHeading(fragment))
      : '';
    return {
      targetSlug,
      ...(targetSection ? { targetSection } : {}),
    };
  } catch {
    return undefined;
  }
}

function tokenCounts(tokens: readonly string[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  return counts;
}

function inferLinkRelation(heading: string): GuidanceLinkRelation {
  if (/\b(?:before|prerequisites?|requirements?)\b/i.test(heading)) return 'prerequisite';
  if (/\bnext\b/i.test(heading)) return 'next';
  return 'related';
}
