// Adapted from @frsh/fresh dist/server/context.js. See THIRD_PARTY_NOTICES.md.
import type { HandlerContext } from '../domain/types.ts';
import { HttpError } from '../entrypoints/errors.ts';

export const partialVary: readonly string[] = [
  'Fresh-Partial',
  'Sec-Fetch-Dest',
  'Sec-Fetch-Site',
  'Sec-Fetch-Mode',
];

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
