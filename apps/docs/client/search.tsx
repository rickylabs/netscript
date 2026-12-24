import { render, type VNode } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import { CommandPalette } from '@registry/components/ui/command-palette.tsx';
import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { DOCS_ICONS } from '../components/icons.ts';
import { findsWord, type Hit, rank } from './rank.ts';
import { groupResults, placeOf, sectionsOf } from './results.ts';
interface Pagefind {
  init(): Promise<void>;
  search(
    q: string,
    options: { filters?: { lane: string } },
  ): Promise<
    { results: { data(): Promise<{ url: string; excerpt: string; meta: { title: string } }> }[] }
  >;
}
const base = new URL(
  document.querySelector<HTMLElement>('[data-base]')!.dataset.base!,
  location.origin,
);
const asset = (path: string) => resolveDocsUrl(base, path);
const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = asset('/docs-ui/search.css');
document.head.append(css);
const host = document.createElement('div');
document.body.append(host);
const index = fetch(asset('/search.json')).then((r) => r.json() as Promise<Hit[]>);
const engine: Promise<Pagefind> = import(/* @vite-ignore */ asset('/pagefind/pagefind.js')).then(
  async (m) => {
    await m.init();
    return m;
  },
);
const decode = (html: string) =>
  new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
const ALL = 'All pages';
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
  const [all, setAll] = useState<Hit[]>([]);
  const [active, setActive] = useState<string>();
  const [lanes, setLanes] = useState<string[]>([]);
  const [results, setResults] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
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
  useEffect(() => {
    let cancelled = false;
    setError(false);
    const run = async () => {
      const hits = await index;
      if (cancelled) return;
      setAll(hits);
      setLanes([ALL, ...new Set(hits.map((h) => h.scope))]);
      const entries = lane === ALL ? hits : hits.filter((h) => h.scope === lane);
      const exact = (query.trim() ? rank(entries, query) : entries.filter((h) =>
        h.kind === 'Title'
      )).slice(0, 20);
      setResults(exact);
      setLoading(!exact.length && !!query);
      if (!query.trim() || exact.length >= 20) {
        return;
      }
      const found = await (await engine).search(query, lane === ALL ? {} : { filters: { lane } });
      if (cancelled) {
        return;
      }
      const body = await Promise.all(
        found.results.slice(0, 12).map((r) =>
          r.data()
        ),
      );
      if (cancelled) return;
      const merged = [...exact];
      for (const item of body) {
        if (!findsWord(item.excerpt, query)) continue;
        assertInMount(item.url, base);
        const url = asset(item.url);
        const page = entries.find((h) => h.kind === 'Title' && h.url === url);
        if (!page || merged.some((h) => h.url === url)) continue;
        merged.push({
          ...page,
          kind: 'Text',
          summary: decode(item.excerpt).replace(/^(?=\p{Ll})/u, '… '),
        });
      }
      setResults(merged);
      setLoading(false);
    };
    run().catch(() => {
      if (!cancelled) {
        setError(true);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lane, query]);
  const groups = groupResults(results);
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
        emptyLabel={error ? 'Search unavailable' : 'No matching pages'}
        onQueryChange={(q) => {
          setResults([]);
          setLoading(true);
          setQuery(q);
        }}
        filters={
          <label>
            <select
              aria-label='Lane'
              value={lane}
              onChange={(event) => {
                setResults([]);
                setLoading(true);
                setLane(event.currentTarget.value);
              }}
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
            kind: hit.kind === 'Symbol' ? hit.place : undefined,
            // The palette filters by its text. The query stands first there, and the styles hide it.
            excerpt: `${query.trim()} ${hit.summary.slice(0, 130)}`,
          })),
        }))}
        footer={
          <>
            {current && !loading && (
              <Peek hit={current} sections={sectionsOf(all, current, query, 4)} />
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
