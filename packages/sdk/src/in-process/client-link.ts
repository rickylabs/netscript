/**
 * Package-private in-process Fetch adapter, composition-root `AsyncLocalStorage` snapshot
 * boundary, deterministic `.in-process.localhost` origin resolver, and epoch-pinned RPC link.
 *
 * Never captures `AsyncLocalStorage.snapshot()` during top-level module evaluation.
 *
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import {
  type Context,
  extractContext,
  hasActiveSpan,
  isActiveContextRoot,
  withContext,
} from '@netscript/telemetry/context';
import type { PreparedSdkClientCall } from '../internal/client-contributions/adapter-ports.ts';
import { createPreparedOutboundHeadersPort } from '../internal/client-contributions/prepared-call.ts';
import {
  createStableV1ClientLink,
  type StableV1TransportContext,
} from '../internal/client-contributions/stable-v1-adapter.ts';
import { createFetchRpcClientLink } from '../internal/fetch-rpc-link.ts';
import type { ResolvedTransportPolicy } from '../internal/transport-policy.ts';
import type { ClientLinkPort } from '../ports/client-link-factory.ts';
import type {
  SdkClientContributionContext,
  SdkClientTransportDescriptor,
} from '../ports/sdk-client-contribution.ts';
import type { ServiceClientContext } from '../ports/service-client.ts';
import {
  type InProcessServiceApp,
  InProcessServiceError,
  type InProcessServiceRegistry,
} from './registry.ts';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const FAST_PATH_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ROOT_SNAPSHOT_SYMBOL = Symbol.for('@netscript/sdk/in-process/root-snapshot');
const ACTIVE_STORE_PROBES_SYMBOL = Symbol.for('@netscript/async-context/active-store-probes');

type RootAsyncSnapshot = <T>(fn: () => T) => T;

interface ActiveAsyncStoreProbe {
  readonly name: string;
  readonly isActive: () => boolean;
}

function isActiveStoreProbe(candidate: unknown): candidate is ActiveAsyncStoreProbe {
  if (candidate === null || typeof candidate !== 'object') return false;
  return typeof Reflect.get(candidate, 'name') === 'string' &&
    typeof Reflect.get(candidate, 'isActive') === 'function';
}

function findActiveRootContextViolations(): readonly string[] {
  const active: string[] = [];
  if (hasActiveSpan()) {
    active.push('otel.activeSpan');
  } else if (!isActiveContextRoot()) {
    active.push('otel.activeContext');
  }

  const probes: unknown = Reflect.get(globalThis, ACTIVE_STORE_PROBES_SYMBOL);
  if (probes instanceof Set) {
    for (const candidate of probes) {
      if (!isActiveStoreProbe(candidate)) continue;
      let isActive = true;
      try {
        isActive = Boolean(candidate.isActive());
      } catch {
        // Fail closed if a registered probe throws while inspecting active state.
        isActive = true;
      }
      if (isActive) {
        active.push(candidate.name);
      }
    }
  }

  return active;
}

/**
 * Capture the clean root `AsyncLocalStorage.snapshot()` at a guaranteed composition root
 * (outside any active request scope, never at module load).
 *
 * Fails closed with `InProcessServiceError('IN_PROCESS_ROOT_CONTEXT_ACTIVE')` if an
 * OpenTelemetry span/context or any registered framework/application ALS store is active
 * at capture time, without caching a contaminated snapshot.
 *
 * @returns Captured root `AsyncLocalStorage.snapshot()` runner.
 * @throws {InProcessServiceError} With code `IN_PROCESS_ROOT_CONTEXT_ACTIVE` when called inside active async context.
 * @example
 * ```ts
 * import { captureInProcessRootSnapshot } from '@netscript/sdk/in-process';
 *
 * // Call once at composition-root startup before handling requests.
 * captureInProcessRootSnapshot();
 * ```
 */
export function captureInProcessRootSnapshot(): <T>(fn: () => T) => T {
  const existing: unknown = Reflect.get(globalThis, ROOT_SNAPSHOT_SYMBOL);
  if (typeof existing === 'function') {
    return existing as RootAsyncSnapshot;
  }

  const active = findActiveRootContextViolations();
  if (active.length > 0) {
    throw new InProcessServiceError(
      'IN_PROCESS_ROOT_CONTEXT_ACTIVE',
      `Refused to capture in-process root snapshot inside active async context (${
        active.join(', ')
      }). Capture at composition root before handling requests.`,
    );
  }

  const snapshot = AsyncLocalStorage.snapshot() as RootAsyncSnapshot;
  Reflect.set(globalThis, ROOT_SNAPSHOT_SYMBOL, snapshot);
  return snapshot;
}

/** Package-private test helper to clear the cached composition-root snapshot slot. */
export function resetInProcessRootSnapshotForTest(): void {
  Reflect.deleteProperty(globalThis, ROOT_SNAPSHOT_SYMBOL);
}

/** Resolve an explicit or composition-root snapshot, failing closed if active context is present. */
export function resolveRootAsyncSnapshot(explicit?: RootAsyncSnapshot): RootAsyncSnapshot {
  if (explicit !== undefined) {
    if (typeof explicit !== 'function') {
      throw new TypeError('In-process transport rootSnapshot must be a function.');
    }
    return explicit;
  }
  const existing: unknown = Reflect.get(globalThis, ROOT_SNAPSHOT_SYMBOL);
  if (typeof existing === 'function') {
    return existing as RootAsyncSnapshot;
  }
  return captureInProcessRootSnapshot();
}

function runDetached<T>(snapshot: RootAsyncSnapshot, serviceCtx: Context, fn: () => T): T {
  return snapshot(() => withContext(serviceCtx, fn));
}

/**
 * Derive a deterministic, collision-free per-service RFC 6761 `.in-process.localhost` origin.
 *
 * Valid lowercase LDH service names (excluding `x-` and Punycode `xn--`) map directly to
 * `https://<serviceName>.in-process.localhost`; all other names map synchronously to
 * `https://x-<sha256Hex32>.in-process.localhost`.
 */
export function resolveInProcessOrigin(serviceName: string): URL {
  if (
    FAST_PATH_LABEL_RE.test(serviceName) &&
    !serviceName.startsWith('x-') &&
    !serviceName.startsWith('xn--')
  ) {
    return new URL(`https://${serviceName}.in-process.localhost`);
  }
  const digest = createHash('sha256').update(serviceName).digest('hex').slice(0, 32);
  return new URL(`https://x-${digest}.in-process.localhost`);
}

function createInProcessTransportDescriptor(
  serviceName: string,
  rpcPath: string,
): SdkClientTransportDescriptor {
  return Object.freeze({
    kind: 'http' as const,
    inProcess: true as const,
    origin: resolveInProcessOrigin(serviceName),
    rpcPath,
    secure: true,
  });
}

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
): Response {
  const rawBody = response.body;
  if (rawBody === null) {
    return response;
  }
  // Fail closed if app.fetch() violated response-body ownership (already locked or disturbed).
  if (response.bodyUsed || rawBody.locked) {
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
    const signal = init && 'signal' in init
      ? (init.signal ?? undefined)
      : (input instanceof Request ? input.signal : undefined);

    if (signal?.aborted) {
      return Promise.reject(abortReason(signal));
    }

    const serviceCtx = extractContext({});

    if (signal === undefined) {
      try {
        const request = new Request(input, init);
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

      const cancelLateBodyOnce = (response: Response, reason: unknown): void => {
        if (lateBodyCancelled) return;
        lateBodyCancelled = true;
        cancelUnownedBodyInContext(response.body, reason, snapshot, serviceCtx);
      };

      const onAbort = (): void => {
        if (settled) return;
        settled = true;
        reject(abortReason(signal));
      };

      // Subscribe before constructing Request or invoking app.fetch so a
      // synchronous abort triggered during setup is never missed.
      runDetached(snapshot, serviceCtx, () => {
        signal.addEventListener('abort', onAbort, { once: true });
      });

      let dispatch: Promise<Response>;
      try {
        const request = new Request(input, init);
        dispatch = runDetached(snapshot, serviceCtx, () => Promise.resolve(app.fetch(request)));
      } catch (error) {
        if (!settled) {
          settled = true;
          signal.removeEventListener('abort', onAbort);
          reject(error);
        }
        return;
      }

      // Register the single settlement path inside the composition-root snapshot +
      // ROOT_CONTEXT so late cleanup never captures or executes under any caller ALS store.
      runDetached(snapshot, serviceCtx, () => {
        dispatch.then(
          (response) => {
            if (settled || signal.aborted) {
              const reason = abortReason(signal);
              if (!settled) {
                settled = true;
                signal.removeEventListener('abort', onAbort);
                reject(reason);
              }
              cancelLateBodyOnce(response, reason);
              return;
            }
            settled = true;
            signal.removeEventListener('abort', onAbort);
            try {
              resolve(
                wrapInProcessResponse(
                  rejectIfRedirect(response, serviceName, snapshot, serviceCtx),
                  serviceName,
                  snapshot,
                  serviceCtx,
                  signal,
                ),
              );
            } catch (error) {
              reject(error);
            }
          },
          (error) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', onAbort);
            reject(error);
          },
        );
      });
    });
  };
}

/** Package-private options for constructing an in-process RPC client link. */
export type InProcessClientLinkOptions<
  TContributions extends readonly object[] = readonly [],
> =
  & {
    readonly transportPolicy: ResolvedTransportPolicy;
    readonly serviceName: string;
    readonly rpcPath: string;
    readonly propagateTraceContext: boolean;
    readonly getTraceHeaders: () => Record<string, string>;
    readonly contributions?: TContributions;
    readonly rootSnapshot?: RootAsyncSnapshot;
  }
  & (
    | { readonly app: InProcessServiceApp; readonly registry?: never }
    | { readonly app?: never; readonly registry: InProcessServiceRegistry }
  );

/** Create the package-private in-process client link sharing `createFetchRpcClientLink`. */
export function createInProcessClientLink<
  const TContributions extends readonly object[] = readonly [],
>(
  options: InProcessClientLinkOptions<TContributions>,
): ClientLinkPort<ServiceClientContext & SdkClientContributionContext<TContributions>> {
  const snapshot = resolveRootAsyncSnapshot(options.rootSnapshot);
  const contributionTuple: readonly object[] = options.contributions ?? [];
  const preparation = createPreparedOutboundHeadersPort(contributionTuple);

  if (options.app !== undefined) {
    const directLink = createFetchRpcClientLink({
      transportPolicy: options.transportPolicy,
      serviceName: options.serviceName,
      propagateTraceContext: options.propagateTraceContext,
      getTraceHeaders: options.getTraceHeaders,
      fetch: createInProcessFetch(options.app, options.serviceName, snapshot),
    });

    return createStableV1ClientLink<SdkClientContributionContext<TContributions>>({
      link: directLink,
      preparation,
      transportPolicy: options.transportPolicy,
      resolveTransport: () =>
        createInProcessTransportDescriptor(options.serviceName, options.rpcPath),
      hasContributions: contributionTuple.length > 0,
    });
  }

  const activeRegistry = options.registry;
  const linksByApp = new WeakMap<
    InProcessServiceApp,
    ClientLinkPort<StableV1TransportContext<object>, PreparedSdkClientCall<object>>
  >();

  const getOrCreateLinkForApp = (
    app: InProcessServiceApp,
  ): ClientLinkPort<StableV1TransportContext<object>, PreparedSdkClientCall<object>> => {
    let cached = linksByApp.get(app);
    if (cached === undefined) {
      cached = createFetchRpcClientLink({
        transportPolicy: options.transportPolicy,
        serviceName: options.serviceName,
        propagateTraceContext: options.propagateTraceContext,
        getTraceHeaders: options.getTraceHeaders,
        fetch: createInProcessFetch(app, options.serviceName, snapshot),
      });
      linksByApp.set(app, cached);
    }
    return cached;
  };

  return createStableV1ClientLink<SdkClientContributionContext<TContributions>>({
    resolveEpoch: () => {
      const app = activeRegistry.resolve(options.serviceName);
      return {
        transport: createInProcessTransportDescriptor(options.serviceName, options.rpcPath),
        link: getOrCreateLinkForApp(app),
      };
    },
    preparation,
    transportPolicy: options.transportPolicy,
    hasContributions: contributionTuple.length > 0,
  });
}
