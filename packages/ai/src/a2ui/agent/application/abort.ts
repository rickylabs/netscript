/**
 * Stops waiting for application code when a run is aborted.
 *
 * @module
 */

/**
 * Settles like `work`, or rejects as soon as the signal aborts.
 *
 * A callback of the application may ignore its signal, and `stop()` must not wait for it.
 */
export async function orAbort<Value>(
  work: Value | Promise<Value>,
  signal: AbortSignal,
): Promise<Value> {
  const aborted = Promise.withResolvers<never>();
  const onAbort = () => aborted.reject(signal.reason);
  if (signal.aborted) onAbort();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([aborted.promise, work]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
