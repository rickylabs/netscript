/**
 * Wrap the Fetch function that sends the read requests of a durable stream client.
 *
 * The result can be stored on an object and called as its method. The wrapped function always
 * receives an undefined `this`, because the native browser `fetch` throws `Illegal invocation` for
 * any other receiver. Without an argument each request uses the current `globalThis.fetch`.
 *
 * Every request carries `redirect: 'manual'`. A redirect response is returned as it is, so headers
 * and cookies are not sent to the address that it names, and the client reports it as a failed
 * read. A custom function can replace that option for its own requests.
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
  return (input, init) => {
    const send = fetch ?? globalThis.fetch;
    return send(input, { ...init, redirect: 'manual' });
  };
}
