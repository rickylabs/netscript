/**
 * The search of the documentation. The dialog and the hub ask it the same question and get the same
 * answer: first the ranked index of names, then the text of the pages.
 */
import { useEffect, useState } from 'preact/hooks';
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

/** Where the site is published. Only a page in a browser can say it. */
const base = () =>
  new URL(
    document.querySelector<HTMLElement>('[data-base]')!.dataset.base!,
    location.origin,
  );
export const asset = (path: string): string => resolveDocsUrl(base(), path);

let index: Promise<Hit[]> | undefined;
let engine: Promise<Pagefind> | undefined;

/** The ranked index has about 300 KB, so a page asks for it when a reader wants to search. */
export function loadIndex(): Promise<Hit[]> {
  return index ??= fetch(asset('/search.json')).then((r) => r.json() as Promise<Hit[]>);
}
export function loadEngine(): Promise<Pagefind> {
  return engine ??= import(/* @vite-ignore */ asset('/pagefind/pagefind.js')).then(async (m) => {
    await m.init();
    return m;
  });
}

const decode = (html: string) =>
  new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';

/** With fewer names than this the text of the pages answers too. */
const ENOUGH = 20;
const MOST_TEXTS = 12;

export interface Question {
  readonly query: string;
  /** The name of the part of the site in which the reader searches. A new part asks again. */
  readonly part: string;
  /** The entries of that part. */
  readonly within?: (hits: readonly Hit[]) => readonly Hit[];
  /** The lane for the text search, when the part is one. */
  readonly lane?: string;
  /** How many names the answer has at most. */
  readonly most?: number;
  /** The question waits until the reader needs an answer. */
  readonly isNeeded?: boolean;
}

export interface Answer {
  /** The question that this answers. An older answer stands until the new one is here. */
  readonly query: string;
  readonly part: string;
  readonly index: readonly Hit[];
  readonly hits: readonly Hit[];
  readonly isLoading: boolean;
  readonly hasFailed: boolean;
}

const NOTHING: Answer = {
  query: '',
  part: '',
  index: [],
  hits: [],
  isLoading: true,
  hasFailed: false,
};

export function useSearch(question: Question): Answer {
  const { query, part, within, lane, most = Infinity, isNeeded = true } = question;
  const [answer, setAnswer] = useState<Answer>(NOTHING);
  useEffect(() => {
    if (!isNeeded) return;
    let isCancelled = false;
    const say = (values: Partial<Answer>) => {
      if (!isCancelled) {
        setAnswer((last) => ({ ...last, hasFailed: false, query, part, ...values }));
      }
    };
    const run = async () => {
      const index = await loadIndex();
      if (isCancelled) return;
      const entries = within ? within(index) : index;
      const isEmpty = !query.trim();
      const exact = (isEmpty ? entries.filter((h) => h.kind === 'Title') : rank(entries, query))
        .slice(0, most);
      say({ index, hits: exact, isLoading: !exact.length && !!query });
      if (isEmpty || exact.length >= ENOUGH) return;
      const found = await (await loadEngine())
        .search(query, lane === undefined ? {} : { filters: { lane } });
      if (isCancelled) return;
      const body = await Promise.all(found.results.slice(0, MOST_TEXTS).map((r) => r.data()));
      if (isCancelled) return;
      const merged = [...exact];
      for (const item of body) {
        if (!findsWord(item.excerpt, query)) continue;
        assertInMount(item.url, base());
        const url = asset(item.url);
        const page = entries.find((h) => h.kind === 'Title' && h.url === url);
        if (!page || merged.some((h) => h.url === url)) continue;
        merged.push({
          ...page,
          kind: 'Text',
          summary: decode(item.excerpt).replace(/^(?=\p{Ll})/u, '… '),
        });
      }
      say({ hits: merged, isLoading: false });
    };
    run().catch(() => {
      // The next question tries again.
      index = engine = undefined;
      say({ isLoading: false, hasFailed: true });
    });
    return () => {
      isCancelled = true;
    };
  }, [query, part, isNeeded]);
  return answer;
}
