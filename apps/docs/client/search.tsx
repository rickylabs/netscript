import { render, type VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { IconProvider } from '@netscript/fresh-ui/primitives';
import { NETSCRIPT_ICONS } from '@registry/lib/netscript-icons.ts';
import { CommandPalette } from '@registry/components/ui/command-palette.tsx';
import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { findsWord, type Hit, rank } from './rank.ts';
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
function Search(): VNode {
  const [query, setQuery] = useState('');
  const [lane, setLane] = useState('All');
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
  useEffect(() => {
    let cancelled = false;
    setError(false);
    const run = async () => {
      const hits = await index;
      if (cancelled) return;
      setLanes(['All', ...new Set(hits.map((h) => h.scope))]);
      const entries = lane === 'All' ? hits : hits.filter((h) => h.scope === lane);
      const exact = (query.trim() ? rank(entries, query) : entries.filter((h) =>
        h.kind === 'Title'
      )).slice(0, 20);
      setResults(exact);
      setLoading(!exact.length && !!query);
      if (!query.trim() || exact.length >= 20) {
        return;
      }
      const found = await (await engine).search(query, lane === 'All' ? {} : { filters: { lane } });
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
        merged.push({ ...page, kind: 'Text', summary: decode(item.excerpt) });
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
  return (
    <IconProvider iconSet={NETSCRIPT_ICONS}>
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
            Lane{' '}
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
          </label>
        }
        groups={[{
          id: 'results',
          items: results.map((hit) => ({
            id: hit.url,
            href: hit.url,
            label: hit.name,
            kind: hit.kind,
            type: hit.kind === 'Heading' ? 'section' : 'page',
            // Expose the matched phrase for task synonyms and fuzzy hits in the palette's text filter.
            excerpt: (query && !hit.name.toLowerCase().includes(query.trim().toLowerCase())
              ? query + ' · '
              : '') + hit.summary.slice(0, 130),
          })),
        }]}
      />
    </IconProvider>
  );
}
export function open(): void {
  render(<Search />, host);
}
