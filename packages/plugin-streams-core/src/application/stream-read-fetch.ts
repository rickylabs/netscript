import { FetchError } from '@durable-streams/client';

/** A 4xx status, because the stream client retries every other failure. */
const REDIRECT_REFUSED_STATUS = 403;

/** Browsers hide the status of a manual redirect behind the type `opaqueredirect`. */
function isRedirect(response: Response): boolean {
  return response.type === 'opaqueredirect' ||
    // 304 answers a conditional request and names no other address.
    (response.status >= 300 && response.status < 400 && response.status !== 304);
}

/**
 * Wrap the Fetch function that sends the read requests of a durable stream client.
 *
 * The result can be stored on an object and called as its method. The wrapped function always
 * receives an undefined `this`, because the native browser `fetch` throws `Illegal invocation` for
 * any other receiver. Without an argument each request uses the current `globalThis.fetch`.
 *
 * Every request carries `redirect: 'manual'`, so headers and cookies are not sent to the address that
 * a redirect names. The result rejects a redirect with a `FetchError` of `@durable-streams/client`.
 * Its status is `403`, which the client does not retry, and its message names the settings to check
 * but not the target of the redirect. A custom function can replace the `redirect` option for its
 * own requests.
 *
 * @example
 * ```ts
 * import { createStreamReadFetch } from '@netscript/plugin-streams-core/config';
 *
 * const readWithCookies = createStreamReadFetch((input, init) =>
 *   fetch(input, { ...init, credentials: 'include' })
 * );
 * console.log(typeof readWithCookies);
 * ```
 */
export function createStreamReadFetch(
  fetch?: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return async (input, init) => {
    const send = fetch ?? globalThis.fetch;
    const response = await send(input, { ...init, redirect: 'manual' });
    if (!isRedirect(response)) return response;
    // The refusal is the error to report, also when the body cannot be canceled.
    await response.body?.cancel().catch(() => {});
    throw new FetchError(
      REDIRECT_REFUSED_STATUS,
      undefined,
      undefined,
      // Without the response headers: `location` can hold a token.
      {},
      input instanceof Request ? input.url : String(input),
      'The streams server answered with a redirect, and stream reads do not follow redirects. ' +
        'Check the base URL of the streams server (`baseUrl` or the streams URL in the ' +
        'environment), or whether the reader has to sign in.',
    );
  };
}
