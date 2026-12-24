/** Gets a page of the documentation before the click, so it opens from the cache of the browser. */

export interface WarmPage {
  readonly page: Document;
  /** How long the page took, in milliseconds. */
  readonly took: number;
}

interface Entry {
  answer: Promise<WarmPage | undefined>;
  page?: WarmPage;
}

/** After this time nobody waits for the preview any more. */
const LIMIT_MS = 4000;

const entries = new Map<string, Entry>();
/** The styles that are here already. The pages of the documentation share most of them. */
const sheets = new Set<string>();

const addressOf = ({ origin, pathname }: HTMLAnchorElement) => origin + pathname;

/** The page of a link, when it is here already. */
export function pageOf(link: HTMLAnchorElement): WarmPage | undefined {
  return entries.get(addressOf(link))?.page;
}

/** Ask for the page of a link once. After a failure the next contact asks again. */
export function warm(link: HTMLAnchorElement): Promise<WarmPage | undefined> {
  const address = addressOf(link);
  const known = entries.get(address);
  if (known) return known.answer;
  const entry: Entry = {
    answer: get(address).then((page) => entry.page = page, () => {
      entries.delete(address);
      return undefined;
    }),
  };
  entries.set(address, entry);
  return entry.answer;
}

async function get(address: string): Promise<WarmPage> {
  const start = performance.now();
  const response = await fetch(address, { signal: AbortSignal.timeout(LIMIT_MS) });
  if (!response.ok) throw new Error(`${address} did not load: ${response.status}.`);
  const text = await response.text();
  const took = performance.now() - start;
  const page = new DOMParser().parseFromString(text, 'text/html');
  // The page needs its styles for the first paint.
  for (const sheet of page.querySelectorAll('link[rel=stylesheet]')) {
    const href = sheet.getAttribute('href');
    const file = href && new URL(href, address).href;
    if (!file || sheets.has(file)) continue;
    sheets.add(file);
    const askAgain = () => sheets.delete(file);
    void fetch(file, { priority: 'low' }).then(({ ok }) => ok || askAgain(), askAgain);
  }
  return { page, took };
}
