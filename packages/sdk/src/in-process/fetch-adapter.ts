/**
 * Package-private abort-aware, redirect-refusing, composition-root detached WHATWG Fetch
 * adapter for mounted in-process services.
 *
 * @module
 */

import { type Context, extractContext } from '@netscript/telemetry/context';
import { type InProcessServiceApp, InProcessServiceError } from './registry.ts';
import { resolveRootAsyncSnapshot, type RootAsyncSnapshot, runDetached } from './root-snapshot.ts';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}

function releaseReaderSafely(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    reader.releaseLock();
  } catch {
    // Already unlocked.
  }
}

function cancelUnownedBodyInContext(
  body: ReadableStream<Uint8Array> | null,
  reason: unknown,
  snapshot: RootAsyncSnapshot,
  serviceCtx: Context,
): void {
  if (body === null || body.locked) return;
  runDetached(snapshot, serviceCtx, () => {
    try {
      void body.cancel(reason).catch(() => {});
    } catch {
      // Ignore synchronous cancel failures from foreign streams.
    }
  });
}

function rejectIfRedirect(
  response: Response,
  serviceName: string,
  snapshot: RootAsyncSnapshot,
  serviceCtx: Context,
): Response {
  // Explicit, unconditional redirect refusal (never depends on RPCLink redirect: 'manual').
  if (REDIRECT_STATUSES.has(response.status)) {
    cancelUnownedBodyInContext(response.body, undefined, snapshot, serviceCtx);
    throw new InProcessServiceError(
      'IN_PROCESS_REDIRECT_UNSUPPORTED',
      `In-process service "${serviceName}" returned HTTP ${response.status} redirect; redirects are not followed in-process.`,
      serviceName,
    );
  }
  return response;
}

function wrapInProcessResponse(
  response: Response,
  serviceName: string,
  snapshot: RootAsyncSnapshot,
  serviceCtx: Context,
  signal?: AbortSignal,
  onTerminal?: () => void,
): Response {
  const rawBody = response.body;
  if (rawBody === null) {
    onTerminal?.();
    return response;
  }
  // Fail closed if app.fetch() violated response-body ownership (already locked or disturbed).
  if (response.bodyUsed || rawBody.locked) {
    onTerminal?.();
    throw new InProcessServiceError(
      'IN_PROCESS_BODY_UNUSABLE',
      `In-process service "${serviceName}" returned a Response whose body was already locked or disturbed.`,
      serviceName,
    );
  }

  const reader = rawBody.getReader();
  let terminal = false;
  let cancelSent = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;

  const cancelSourceOnce = (reason: unknown): Promise<void> => {
    if (cancelSent) {
      releaseReaderSafely(reader);
      return Promise.resolve();
    }
    cancelSent = true;
    return runDetached(snapshot, serviceCtx, () => {
      try {
        return reader.cancel(reason).catch(() => {});
      } finally {
        // Unlocks rawBody synchronously even when source cancel() stalls or rejects.
        releaseReaderSafely(reader);
      }
    });
  };

  const finish = (): void => {
    if (terminal) return;
    terminal = true;
    signal?.removeEventListener('abort', onBodyAbort);
    onTerminal?.();
  };

  const onBodyAbort = (): void => {
    if (terminal) return;
    const reason = abortReason(signal!);
    finish();
    try {
      streamController?.error(reason);
    } catch {
      // Stream was already closed or errored.
    }
    void cancelSourceOnce(reason);
  };

  const wrappedBody = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      if (signal) {
        runDetached(snapshot, serviceCtx, () => {
          signal.addEventListener('abort', onBodyAbort, { once: true });
        });
        if (signal.aborted) {
          onBodyAbort();
        }
      }
    },
    async pull(controller) {
      if (terminal) {
        releaseReaderSafely(reader);
        return;
      }
      try {
        const { done, value } = await runDetached(snapshot, serviceCtx, () => reader.read());
        if (terminal) {
          releaseReaderSafely(reader);
          return;
        }
        if (done) {
          finish();
          releaseReaderSafely(reader);
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        if (terminal) {
          releaseReaderSafely(reader);
          return;
        }
        finish();
        releaseReaderSafely(reader);
        controller.error(error);
      }
    },
    cancel(reason) {
      finish();
      return cancelSourceOnce(reason);
    },
  });

  return new Response(wrappedBody, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/**
 * Create an abort-aware, redirect-refusing, composition-root `AsyncLocalStorage.snapshot()`
 * and `ROOT_CONTEXT`-detached WHATWG Fetch adapter targeting a mounted `InProcessServiceApp`.
 */
export function createInProcessFetch(
  app: InProcessServiceApp,
  serviceName: string,
  rootSnapshot?: RootAsyncSnapshot,
): typeof globalThis.fetch {
  const snapshot = resolveRootAsyncSnapshot(rootSnapshot);

  return (input, init) => {
    const callerSignal = init && 'signal' in init
      ? (init.signal ?? undefined)
      : (input instanceof Request ? input.signal : undefined);

    if (callerSignal?.aborted) {
      return Promise.reject(abortReason(callerSignal));
    }

    const serviceCtx = extractContext({});

    if (callerSignal === undefined) {
      try {
        const request = runDetached(snapshot, serviceCtx, () => new Request(input, init));
        return runDetached(
          snapshot,
          serviceCtx,
          () =>
            Promise.resolve(app.fetch(request)).then((response) =>
              wrapInProcessResponse(
                rejectIfRedirect(response, serviceName, snapshot, serviceCtx),
                serviceName,
                snapshot,
                serviceCtx,
              )
            ),
        );
      } catch (error) {
        return Promise.reject(error);
      }
    }

    return new Promise<Response>((resolve, reject) => {
      let settled = false;
      let lateBodyCancelled = false;
      let observedDetached = false;

      // Observe caller aborts through AbortSignal.any() (internal WHATWG abort steps),
      // so earlier caller listeners calling stopImmediatePropagation() cannot suppress
      // handler cancellation or response-body cleanup.
      const observedSignal = AbortSignal.any([callerSignal]);
      // Own a detached AbortController for the mounted Request and wrapped body so
      // mounted handler 'abort' listeners execute strictly outside caller ALS/OTel state.
      const serviceAbort = runDetached(snapshot, serviceCtx, () => new AbortController());

      const detachObserved = (): void => {
        if (observedDetached) return;
        observedDetached = true;
        observedSignal.removeEventListener('abort', onCallerAbort);
      };

      const cancelLateBodyOnce = (response: Response, reason: unknown): void => {
        if (lateBodyCancelled) return;
        lateBodyCancelled = true;
        cancelUnownedBodyInContext(response.body, reason, snapshot, serviceCtx);
      };

      const onCallerAbort = (): void => {
        detachObserved();
        const reason = abortReason(observedSignal);
        if (!settled) {
          settled = true;
          reject(reason);
        }
        if (!serviceAbort.signal.aborted) {
          runDetached(snapshot, serviceCtx, () => {
            serviceAbort.abort(reason);
          });
        }
      };

      // Subscribe before constructing Request or invoking app.fetch so a synchronous
      // abort triggered during setup is never missed.
      runDetached(snapshot, serviceCtx, () => {
        observedSignal.addEventListener('abort', onCallerAbort, { once: true });
      });

      const requestInit: RequestInit = init === undefined
        ? { signal: serviceAbort.signal }
        : { ...init, signal: serviceAbort.signal };

      let dispatch: Promise<Response>;
      try {
        const request = runDetached(snapshot, serviceCtx, () => new Request(input, requestInit));
        dispatch = runDetached(snapshot, serviceCtx, () => Promise.resolve(app.fetch(request)));
      } catch (error) {
        detachObserved();
        if (!settled) {
          settled = true;
          reject(error);
        }
        return;
      }

      // Register the single settlement path inside the composition-root snapshot +
      // ROOT_CONTEXT so late cleanup never captures or executes under any caller ALS store.
      runDetached(snapshot, serviceCtx, () => {
        dispatch.then(
          (response) => {
            if (settled || observedSignal.aborted) {
              const reason = abortReason(observedSignal);
              detachObserved();
              if (!settled) {
                settled = true;
                reject(reason);
              }
              if (!serviceAbort.signal.aborted) {
                serviceAbort.abort(reason);
              }
              cancelLateBodyOnce(response, reason);
              return;
            }
            settled = true;
            try {
              const checked = rejectIfRedirect(response, serviceName, snapshot, serviceCtx);
              resolve(
                wrapInProcessResponse(
                  checked,
                  serviceName,
                  snapshot,
                  serviceCtx,
                  serviceAbort.signal,
                  detachObserved,
                ),
              );
            } catch (error) {
              detachObserved();
              reject(error);
            }
          },
          (error) => {
            detachObserved();
            if (settled) return;
            settled = true;
            reject(error);
          },
        );
      });
    });
  };
}
