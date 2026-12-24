import type { Hit } from './rank.ts';

/** A titled part of the result list. */
export interface ResultGroup {
  readonly label: string;
  readonly hits: readonly Hit[];
}

/** Results that a reader sees first keep their order, whatever kind they have. */
const BEST = 3;

function groupOf(hit: Hit): string {
  if (hit.kind === 'Command') return 'Commands';
  if (hit.kind === 'Symbol') return 'Reference';
  return ['Reference', 'Concepts', 'Design system'].includes(hit.scope) ? hit.scope : 'Guides';
}

/** Put the results in groups. The best ones stand alone when they belong to several groups. */
export function groupResults(hits: readonly Hit[]): ResultGroup[] {
  const best = hits.slice(0, BEST);
  const split = new Set(best.map(groupOf)).size > 1;
  const rest = Map.groupBy(split ? hits.slice(BEST) : hits, groupOf);
  const groups = [...rest].map(([label, hits]) => ({ label, hits }));
  return split ? [{ label: 'Best matches', hits: best }, ...groups] : groups;
}

/** The place of a result: the way to a page, the page of a section, the package of a name. */
export function placeOf(hit: Hit): string {
  if (hit.kind === 'Command') return 'cli';
  if (hit.kind === 'Symbol') return hit.url.match(/\/reference\/([^/#]+)/)?.[1] ?? hit.scope;
  const last = hit.kind === 'Title' || hit.kind === 'Text' ? hit.place : hit.page;
  return last ? `${hit.scope} / ${last}` : hit.scope;
}

/** The sections of the page of a result. Those that hold the words of the search come first. */
export function sectionsOf(index: readonly Hit[], hit: Hit, query: string, most: number): Hit[] {
  const page = hit.url.split('#')[0];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const holds = (name: string) => words.some((word) => name.toLowerCase().includes(word));
  return index
    .filter((other) =>
      other.kind === 'Heading' && other.url !== hit.url && other.url.split('#')[0] === page
    )
    .sort((a, b) => Number(holds(b.name)) - Number(holds(a.name)))
    .slice(0, most);
}
