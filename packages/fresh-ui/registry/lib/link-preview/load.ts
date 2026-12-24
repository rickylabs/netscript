/** Keeps the pages behind the links for as long as they count as fresh. */
import { after, ask, type Asked, freshFor } from './ask.ts';
import { addressOf } from './links.ts';

export interface LoadedPage {
  readonly page: Document;
  /** How long the page took, in milliseconds. */
  readonly took: number;
}

interface Entry {
  readonly answer: Promise<LoadedPage | undefined>;
  readonly asked: Asked;
  /** Gives up the answer that waits for the click. */
  readonly drop: () => void;
  page?: LoadedPage;
  /** The page may be kept when its preview is closed. */
  isKept?: boolean;
}

/** After this time nobody waits for the preview any more. */
const LIMIT_MS = 4000;
const RETRY_MS = 5000;
/** An open preview needs its page this long, and no page is kept longer than this. */
const LEAST_MS = 30_000;
const LONGEST_MS = 300_000;

const entries = new Map<string, Entry>();
/** The styles that are here already. The pages of an app share most of them. */
const sheets = new Set<string>();

/** The page of a link, when it is here already. */
export function pageOf(link: HTMLAnchorElement): LoadedPage | undefined {
  return entries.get(addressOf(link))?.page;
}

/** Ask for the page of a link once. Some time after a failure a contact asks again. */
export function load(link: HTMLAnchorElement): Promise<LoadedPage | undefined> {
  const address = addressOf(link);
  const known = entries.get(address);
  if (known) {
    known.asked.include?.(link);
    return known.answer;
  }
  const held = new AbortController();
  const drop = () => {
    held.abort();
    if (entries.get(address) === entry) entries.delete(address);
  };
  const start = performance.now();
  const asked = ask(link, held.signal);
  const answer = asked.response.then(async (response) => {
    const page = await pageIn(response, address);
    const time = freshFor(response);
    entry.isKept = time > 0;
    setTimeout(drop, Math.min(time || LEAST_MS, LONGEST_MS));
    return entry.page = { page, took: performance.now() - start };
  }).catch(() => {
    held.abort();
    setTimeout(drop, RETRY_MS);
    return undefined;
  });
  // A click can still take an answer that comes later than that.
  const entry: Entry = { asked, drop, answer: Promise.race([answer, after(LIMIT_MS)]) };
  entries.set(address, entry);
  return entry.answer;
}

/** Forget the pages that no cache may keep, except those of the links that show a preview. */
export function forgetUnkept(...shown: (HTMLAnchorElement | undefined)[]): void {
  const inUse = shown.map((link) => link && addressOf(link));
  for (const [address, { isKept, page, drop }] of entries) {
    if (page && !isKept && !inUse.includes(address)) drop();
  }
}

/** Forget all pages. Something changed on the server, or the reader opened one of them. */
export function forgetAll(): void {
  for (const { drop } of entries.values()) drop();
}

async function pageIn(response: Response, address: string): Promise<Document> {
  const isPage = response.ok && response.headers.get('content-type')?.startsWith('text/html');
  // A redirect leads to another page, and often that is the sign-in.
  if (!isPage || response.redirected && !isSamePath(response.url, address)) {
    throw new Error(`${address} has no page for a preview.`);
  }
  const page = new DOMParser().parseFromString(await response.text(), 'text/html');
  warmStyles(page, address);
  return page;
}

function isSamePath(one: string, other: string): boolean {
  const [a, b] = [one, other].map((address) =>
    new URL(address).pathname.replace(/(?:\/index\.html|\/|\.html)$/, '')
  );
  return a === b;
}

/** The page needs its styles for the first paint. */
function warmStyles(page: Document, address: string): void {
  if (sheets.size === 0) {
    for (const { href } of document.styleSheets) if (href) sheets.add(href);
  }
  for (const sheet of page.querySelectorAll('link[rel=stylesheet]')) {
    const file = new URL(sheet.getAttribute('href') ?? '', address);
    if (file.origin !== location.origin || sheets.has(file.href)) continue;
    sheets.add(file.href);
    const askAgain = () => sheets.delete(file.href);
    void fetch(file, { priority: 'low' }).then(({ ok }) => ok || askAgain(), askAgain);
  }
}
