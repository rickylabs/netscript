/**
 * Describe how the client reconstructs an island export's return value.
 *
 * @module
 */

/** Wrap an exported factory so the server records its arguments instead of serializing a closure. */
export function factory<Args extends unknown[], Result extends object>(
  build: (...args: Args) => Result,
): (...args: Args) => Result {
  function create(...args: Args): Result {
    const result = build(...args);
    Object.defineProperty(result, '__FRESH_FROM_FACTORY', {
      value: { factory: create, args },
      configurable: true,
    });
    return result;
  }
  return create;
}
