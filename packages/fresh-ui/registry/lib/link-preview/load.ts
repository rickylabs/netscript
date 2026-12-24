/** Keeps the pages behind the links for as long as they count as fresh. */
import { after, ask, type Asked, maxAge } from './ask.ts';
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
  /** How long the page stays when no preview shows it. With `max-age` it has its own end. */
  rest?: number;
  leaving?: ReturnType<typeof setTimeout>;
}

/** After this time nobody waits for the preview any more. */
const LIMIT_MS = 4000;
const RETRY_MS = 5000;
/** A page that says nothing about its age is old this long after its preview is closed. */
const REST_MS = 10_000;
/** No page is kept longer than this. */
const LONGEST_MS = 300_000;

const entries = new Map<string, Entry>();
/** The styles that are here already. The pages of an app share most of them. */
const sheets = new Set<string>();
/** What this file has asked for. Every other request of the page can be a write. */
const requests = new Set<string>();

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
    requests.add(response.url);
    const page = await pageIn(response, address);
    const age = maxAge(response);
    if (age === undefined) entry.rest = REST_MS;
    if (age === 0) entry.rest = 0;
    setTimeout(drop, Math.min(age || LONGEST_MS, LONGEST_MS));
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

/** Let the pages go that no preview shows, except those that say how long they are fresh. */
export function release(...shown: (HTMLAnchorElement | undefined)[]): void {
  const inUse = shown.map((link) => link && addressOf(link));
  for (const [address, entry] of entries) {
    if (!entry.page || entry.rest === undefined) continue;
    if (inUse.includes(address)) {
      clearTimeout(entry.leaving);
      entry.leaving = undefined;
    } else if (entry.rest === 0) entry.drop();
    else entry.leaving ??= setTimeout(entry.drop, entry.rest);
  }
}

/** Forget all pages. Something changed on the server, or the reader opened one of them. */
export function forgetAll(): void {
  for (const { drop } of entries.values()) drop();
}

/**
 * An island saves with a request, and a page that is here already does not know about it. A request
 * does not say whether it saved something, so each one ends the pages without a `max-age`.
 */
export function forgetAfterRequests(signal: AbortSignal): void {
  const observer = new PerformanceObserver((list) => {
    const isOther = list.getEntriesByType('resource').some((entry) =>
      /^(?:fetch|xmlhttprequest)$/.test((entry as PerformanceResourceTiming).initiatorType) &&
      !requests.has(entry.name.split('#')[0])
    );
    if (!isOther) return;
    for (const { page, rest, drop } of entries.values()) {
      if (page && rest !== undefined) drop();
    }
  });
  observer.observe({ type: 'resource' });
  signal.addEventListener('abort', () => observer.disconnect());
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
    requests.add(file.href);
    const askAgain = () => sheets.delete(file.href);
    void fetch(file, { priority: 'low' }).then(({ ok }) => ok || askAgain(), askAgain);
  }
}
