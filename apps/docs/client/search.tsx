import { render, type VNode } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import { CommandPalette } from '@registry/components/ui/command-palette.tsx';
import { DOCS_ICONS } from '../components/icons.ts';
import type { Hit } from './rank.ts';
import { groupResults, placeOf, sectionsOf } from './results.ts';
import { asset, loadEngine, loadIndex, useSearch } from './use-search.ts';

const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = asset('/docs-ui/search.css');
document.head.append(css);
const host = document.createElement('div');
document.body.append(host);
// The dialog opens on a press, so both sources load as soon as its code is here.
for (const load of [loadIndex, loadEngine]) load().catch(() => {});
const ALL = 'All pages';
const MOST = 20;
/** Wash the words of the search in the names. The names stay plain text for a screen reader. */
function markWords(query: string): void {
  if (!('highlights' in CSS)) return;
  const words = query.toLowerCase().split(/\s+/).filter((word) => word.length > 1);
  const ranges: Range[] = [];
  for (const element of document.querySelectorAll('.ns-cmdk__item-label, .docs-peek :is(b, p)')) {
    const node = element.firstChild;
    const text = node?.textContent?.toLowerCase() ?? '';
    for (const word of words) {
      const start = text.indexOf(word);
      if (!node || start < 0) continue;
      const range = new Range();
      range.setStart(node, start);
      range.setEnd(node, start + word.length);
      ranges.push(range);
    }
  }
  CSS.highlights.set('search', new Highlight(...ranges));
}
/** What the page of a result is about, beside the list. */
function Peek({ hit, sections }: { hit: Hit; sections: readonly Hit[] }): VNode {
  return (
    <aside class='docs-peek' aria-label='About this result'>
      <small>{placeOf(hit)}</small>
      <b data-code={hit.kind === 'Symbol' || hit.kind === 'Command' || undefined}>{hit.name}</b>
      {hit.summary !== hit.page && <p>{hit.summary}</p>}
      {sections.length > 0 && (
        <ul>
          {sections.map((section) => (
            <li key={section.url}>
              <a href={section.url}>
                <b>{section.name}</b>
                {section.summary !== section.page && <span>{section.summary}</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
function Search(): VNode {
  const [query, setQuery] = useState('');
  const [lane, setLane] = useState(ALL);
  const [active, setActive] = useState<string>();
  const answer = useSearch({
    query,
    part: lane,
    most: MOST,
    ...(lane !== ALL && { lane, within: (hits) => hits.filter((hit) => hit.scope === lane) }),
  });
  // Results of an older question do not stand under a new one.
  const isCurrent = answer.query === query && answer.part === lane;
  const results = isCurrent ? answer.hits : [];
  const loading = !isCurrent || answer.isLoading;
  const lanes = [ALL, ...new Set(answer.index.map((hit) => hit.scope))];
  // A typed query has no active option until the reader uses an arrow key.
  useEffect(() => {
    const enter = (e: KeyboardEvent) => {
      if (
        e.key === 'Enter' && !e.isComposing && e.target instanceof HTMLInputElement &&
        e.target.matches('.ns-cmdk__input:not([aria-activedescendant])')
      ) {
        const first = document.querySelector<HTMLAnchorElement>('a.ns-cmdk__item');
        if (first) {
          e.preventDefault();
          first.click();
        }
      }
    };
    document.addEventListener('keydown', enter);
    return () => document.removeEventListener('keydown', enter);
  }, []);
  // The palette keeps the active result to itself. Its input names it.
  useEffect(() => {
    const observer = new MutationObserver(([{ target }]) => {
      const id = (target as Element).getAttribute('aria-activedescendant');
      setActive(id && document.getElementById(id)?.getAttribute('href') || undefined);
    });
    observer.observe(host, { subtree: true, attributeFilter: ['aria-activedescendant'] });
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => markWords(query), [query, results, active, loading]);
  const groups = groupResults(results, asset('/'));
  const current = results.find((hit) => hit.url === active) ?? groups[0]?.hits[0];
  return (
    <IconProvider iconSet={DOCS_ICONS}>
      <CommandPalette
        open
        onOpenChange={(value) => {
          if (!value) render(null, host);
        }}
        loading={loading}
        searchLabel='Search documentation'
        dialogLabel='Search documentation'
        placeholder='Search documentation'
        emptyLabel={isCurrent && answer.hasFailed ? 'Search unavailable' : 'No matching pages'}
        onQueryChange={setQuery}
        filters={
          <label>
            <select
              aria-label='Lane'
              value={lane}
              onChange={(event) => setLane(event.currentTarget.value)}
            >
              {lanes.map((name) => <option key={name}>{name}</option>)}
            </select>
            <Icon name='chevron-down' size={18} />
          </label>
        }
        groups={groups.map(({ label, hits }) => ({
          id: label,
          label,
          items: hits.map((hit) => ({
            id: hit.url,
            href: hit.url,
            label: hit.name,
            hash: placeOf(hit),
            kind: hit.kind === 'Symbol'
              ? hit.place
              : hit.kind === 'Command'
              ? 'command'
              : undefined,
            // The palette filters by its text. The query stands first there, and the styles hide it.
            excerpt: `${query.trim()} ${hit.summary.slice(0, 130)}`,
          })),
        }))}
        footer={
          <>
            {current && !loading && (
              <Peek hit={current} sections={sectionsOf(answer.index, current, query, 4)} />
            )}
            <span class='docs-keys'>
              <span>
                <Icon name='arrow-up' size={18} />
                <Icon name='arrow-up' size={18} /> Move
              </span>
              <span>
                <Icon name='corner-down-left' size={18} /> Open
              </span>
              <span>
                <b>Esc</b> Close
              </span>
              {results.length > 0 && !loading && (
                <span>{results.length === 1 ? '1 result' : `${results.length} results`}</span>
              )}
            </span>
          </>
        }
      />
    </IconProvider>
  );
}
export function open(): void {
  render(<Search />, host);
}
