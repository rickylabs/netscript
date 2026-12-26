// Adapted from @frsh/fresh dist/server/context.js. See THIRD_PARTY_NOTICES.md.
import type { HandlerContext } from '../domain/types.ts';
import { HttpError } from '../entrypoints/errors.ts';

/**
 * The request headers that choose between a page and its partial form. A request that names neither
 * form always gets the page, whatever its fetch metadata says. A cache can answer a click with the
 * copy that a script asked for.
 */
export function partialVary(headers: Headers, url: URL): readonly string[] {
  return headers.has('Fresh-Partial') || url.searchParams.has('fresh-partial')
    ? ['Fresh-Partial', 'Sec-Fetch-Dest', 'Sec-Fetch-Site', 'Sec-Fetch-Mode']
    : ['Fresh-Partial'];
}

function isPartial(headers: Headers, url: URL): boolean {
  const mode = headers.get('Sec-Fetch-Mode');
  // A URL alone also occurs on top-level navigations. Require positive fetch
  // metadata before accepting the query form without the explicit header.
  const query = url.searchParams.get('fresh-partial') === 'true' &&
    headers.get('Sec-Fetch-Site') === 'same-origin' &&
    headers.get('Sec-Fetch-Dest') === 'empty' && mode !== null;
  return (headers.has('Fresh-Partial') ? headers.get('Fresh-Partial') === 'true' : query) &&
    (headers.get('Sec-Fetch-Dest') ?? 'empty') === 'empty' &&
    (headers.get('Sec-Fetch-Site') ?? 'same-origin') === 'same-origin' &&
    (mode === null || mode === 'cors' || mode === 'same-origin');
}

// Fetch hides Location on manual redirects. Follow a same-origin 302/303
// with a separate GET after the app middleware has finished writing cookies.
// Never let Fetch replay a POST (307/308), or forward the submission key.
export function postRedirect(request: Request, response: Response): Response {
  if (response.status !== 302 && response.status !== 303) return response;
  if (request.method !== 'POST' || request.headers.get('Fresh-Partial') !== 'true') return response;
  const location = response.headers.get('Location');
  if (!location) return response;
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== url.origin) return response;
  const target = URL.parse(location, url);
  if (
    !target || target.origin !== url.origin || target.username || target.password ||
    (target.protocol !== 'http:' && target.protocol !== 'https:')
  ) return response;

  const reply = withoutRedirect(response, 204);
  reply.headers.set('Fresh-Redirect', target.href);
  return reply;
}

/** `Sec-Purpose` is a list. The first word of an item says what the request is for. */
const AHEAD = /(?:^|,)\s*prefetch\s*(?:[;,]|$)/;

/**
 * A page that the browser loads ahead of a click never leads to another origin. Pointing at a link
 * could start a sign-in there. The browser gives this answer up, and the click asks again. The
 * browser still acts on headers such as `Set-Cookie`, so the answer has none of the app.
 */
export function prefetchRedirect(request: Request, response: Response): Response {
  const location = response.headers.get('Location');
  if (!location || response.status < 300 || response.status > 399) return response;
  const url = new URL(request.url);
  const target = URL.parse(location, url);
  // A proxy can end TLS, and the request that arrives here says http.
  const isOwn = target?.host === url.host && ['https:', url.protocol].includes(target.protocol);
  if (isOwn) return response;
  if (AHEAD.test(request.headers.get('Sec-Purpose') ?? '')) {
    // Cancelling one branch of a tee may wait for the other reader.
    void response.body?.cancel().catch(() => {});
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  // A cache between the browser and the app may not give this redirect to a page loaded ahead.
  const headers = new Headers(response.headers);
  headers.append('Vary', 'Sec-Purpose');
  const { status, statusText } = response;
  return new Response(response.body, { status, statusText, headers });
}

/** The answer without its redirect and its body. Cookies and all other headers stay. */
function withoutRedirect(response: Response, status: number): Response {
  const headers = new Headers(response.headers);
  for (
    const name of [
      'Location',
      'Content-Length',
      'Content-Type',
      'Content-Encoding',
      'Transfer-Encoding',
    ]
  ) {
    headers.delete(name);
  }
  headers.set('Cache-Control', 'no-store');
  // Cancelling one branch of a tee may wait for the other reader.
  void response.body?.cancel().catch(() => {});
  return new Response(null, { status, headers });
}

function redirect(destination: string, status = 302): Response {
  if (![301, 302, 303, 307, 308].includes(status)) throw new RangeError('Invalid redirect status');
  // Browsers also treat backslashes as slashes and discard tabs inside URLs.
  const location = destination.trim().replaceAll('\t', '').replace(/^[\\/]+/, '/');
  return new Response(null, { status, headers: { location } });
}

function decodeParams(params: Record<string, string> = {}): Record<string, string> {
  try {
    return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, decodeURIComponent(v)]));
  } catch {
    throw new HttpError(400, 'Invalid route parameter encoding');
  }
}

export function requestContext<State>(
  req: Request & { runtime?: unknown; waitUntil?: (work: Promise<unknown>) => void },
  url: URL,
  params: Record<string, string> | undefined,
  state: State,
): HandlerContext<State> {
  return {
    req,
    url,
    runtime: req.runtime,
    state,
    params: decodeParams(params),
    isPartial: isPartial(req.headers, url),
    waitUntil: (work) => req.waitUntil?.(work),
    redirect,
    next: () => Promise.reject(new Error('No remaining middleware')),
  };
}
