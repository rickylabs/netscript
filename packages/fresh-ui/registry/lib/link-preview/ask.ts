/** Makes the request of a click before the click, and the click takes its answer. */
import { addressOf } from './links.ts';

export interface Asked {
  readonly response: Promise<Response>;
  /** Gets one more link to the same page ready. */
  readonly include?: (link: HTMLAnchorElement) => void;
}

/** What a router that opens pages without a full load knows about the request. */
interface Ahead {
  /** The router keeps its answer for the click until this ends. */
  readonly signal: AbortSignal;
  /** The router sets it when it is the one that opens this link. */
  response?: Promise<Response>;
}

/** The browser needs this time to start a request that the page only describes. */
const HEAD_START_MS = 30;
/** The clock of the server can be wrong by this much. */
const CLOCK_MS = 60_000;

/** How often this file has asked for an address, until the browser reports the request. */
const own = new Map<string, number>();

function count(address: string): void {
  own.set(address, (own.get(address) ?? 0) + 1);
}

/**
 * Whether the preview made this request. Each one counts once, because an island can save something
 * to the address of a page.
 */
export function isOwnRequest(address: string): boolean {
  const times = own.get(address) ?? 0;
  if (times > 1) own.set(address, times - 1);
  else own.delete(address);
  return times > 0;
}

/** Ask for something that a click needs. A redirect to another origin is an error. */
export function fetchAhead(address: string, init?: RequestInit): Promise<Response> {
  count(address);
  return fetch(address, { ...init, mode: 'same-origin' });
}

/**
 * True when a script can read the page that the browser keeps for a click. Browsers that also
 * render pages ahead can do that. Safari follows the same rules, but its page is gone for the
 * click as soon as a script asks for the address, so there the rule only costs a request.
 */
const sharesPrefetch = () =>
  !!HTMLScriptElement.supports?.('speculationrules') && 'prerendering' in document;

/** Ask for the page of a link. Until `held` ends its answer waits for the click. */
export function ask(link: HTMLAnchorElement, held: AbortSignal): Asked {
  const ahead: Ahead = { signal: held };
  link.dispatchEvent(new CustomEvent('intent.prefetch.request', { bubbles: true, detail: ahead }));
  if (ahead.response) {
    // A router can add something to the address.
    void ahead.response.then(({ url }) => count(url), () => {});
    return { response: ahead.response };
  }
  const address = addressOf(link);
  if (!sharesPrefetch()) return { response: fetchAhead(address) };

  const hrefs = new Set<string>();
  const include = ({ href }: HTMLAnchorElement) => {
    // The browser takes an answer only for the very same address, with its hash.
    if (hrefs.has(href)) return;
    hrefs.add(href);
    const rule = document.createElement('script');
    rule.type = 'speculationrules';
    rule.nonce = document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce ?? '';
    rule.text = JSON.stringify({ prefetch: [{ urls: [href], eagerness: 'immediate' }] });
    document.head.append(rule);
    held.addEventListener('abort', () => rule.remove());
  };
  include(link);
  return { response: readCopy(address), include };
}

/**
 * The browser keeps its answer for the click. The preview reads the copy in the cache. With
 * `no-store` there is none, so the preview asks for its own, and the click still has its answer.
 */
async function readCopy(address: string): Promise<Response> {
  // It sees the rule only when the scripts that run now are done.
  await after(0);
  await after(HEAD_START_MS);
  const response = await fetchAhead(address, { cache: 'force-cache' });
  const age = Date.now() - Date.parse(response.headers.get('date') ?? '');
  // The browser was slower than usual, and this copy is from an earlier visit.
  return age > CLOCK_MS ? await fetchAhead(address) : response;
}

/** How long an answer says that it is fresh, in milliseconds. With 0 it may not be kept. */
export function maxAge({ headers }: Response): number | undefined {
  const rule = headers.get('cache-control') ?? '';
  if (/\bno-(?:store|cache)\b/i.test(rule)) return 0;
  const most = /\bmax-age=(\d+)/i.exec(rule)?.[1];
  if (most === undefined) return undefined;
  return Math.max(0, Number(most) - Number(headers.get('age') ?? 0)) * 1000;
}

export const after = (time: number): Promise<undefined> =>
  new Promise((resolve) => setTimeout(() => resolve(undefined), time));
