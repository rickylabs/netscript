/**
 * Non-listening service lifecycle handle (`ServiceBuilder.start()` -> `StartedService`).
 *
 * Captures a clean composition-root async snapshot (`captureCleanAsyncRootOrThrow()`),
 * executes `onStartup` hooks (rolling back hooks & DBs if startup throws), tracks
 * in-flight HTTP/procedure/streaming calls, links `shutdownSignal` cancellation into
 * procedures, and coordinates reentrant-safe graceful `stop()` draining with
 * dedicated reverse-order `onShutdown` hook budgets and database disposal.
 *
 * @module
 */

import { ORPCError } from '@orpc/server';
import { createServiceLogger, ensureLogging } from '@netscript/logger';
import {
  disconnectServiceDatabases,
  type ServiceDatabaseResource,
} from '../builder/service-resources.ts';
import { DEFAULT_DRAIN_TIMEOUT_MS } from '../builder/service-shutdown.ts';
import type {
  ServiceApp,
  ServiceEnvironment,
  ServiceRouter,
  ShutdownHook,
  ShutdownReason,
  StartedService,
  StartOptions,
} from '../types.ts';
import {
  captureCleanAsyncRootOrThrow,
  type CleanAsyncRootRunner,
} from './async-context-isolation.ts';

const DEFAULT_HOOK_CLEANUP_TIMEOUT_MS = 5_000;

/**
 * Private environment symbol stamped onto HTTP requests already admitted by
 * `StartedService.app` so nested procedure-pipeline tracking hands off
 * in-flight slots cleanly while draining without re-admitting after closing.
 */
export const ADMITTED_HTTP_CALL_SYMBOL: unique symbol = Symbol(
  'netscript.service.admitted-http-call',
);

/**
 * Package-internal in-flight lifecycle tracker shared by `StartedService` and
 * the oRPC procedure pipeline.
 */
export interface ServiceLifecycleTracker {
  /** Clean composition-root runner captured during `start()`. */
  readonly cleanAsyncRoot: CleanAsyncRootRunner;
  /** Aborted immediately when `stop()` begins draining so handlers can cancel cooperatively. */
  readonly shutdownSignal: AbortSignal;
  /** Aborted when draining completes or times out, strictly before `onShutdown` and DB disposal. */
  readonly closeSignal: AbortSignal;
  /**
   * Registers one in-flight call or stream and returns an idempotent release
   * callback. Throws `ORPCError('SERVICE_UNAVAILABLE', { status: 503 })` once
   * the service is no longer accepting calls (`draining` permits only an
   * `alreadyAdmitted` HTTP handoff; `closing` and `stopped` always reject).
   */
  enterCall(alreadyAdmitted?: boolean): () => void;
  /** Current number of active in-flight calls and streams (for diagnostics/tests). */
  readonly inFlightCount: () => number;
  /** Reports whether the service is accepting new calls. */
  readonly isRunning: () => boolean;
}

/** Package-internal handles associated with a started non-listening service. */
export interface StartedServiceInternals {
  /** Unique service instance symbol. */
  readonly serviceId: symbol;
  /** Service name. */
  readonly serviceName: string;
  /** Canonical wrapped router bound to this started service's pipeline and tracker. */
  readonly wrappedRouter: ServiceRouter;
  /** In-flight tracker and clean async-root runner. */
  readonly tracker: ServiceLifecycleTracker;
}

const STARTED_SERVICE_INTERNALS = new WeakMap<StartedService, StartedServiceInternals>();

/** Retrieves package-internal handles for a {@link StartedService}. */
export function getStartedServiceInternals(
  started: StartedService,
): StartedServiceInternals | undefined {
  return STARTED_SERVICE_INTERNALS.get(started);
}

/** Inputs required by {@link startServiceLifecycle}. */
export interface StartServiceLifecycleParams {
  readonly serviceId: symbol;
  readonly serviceName: string;
  readonly startupHooks: readonly (() => Promise<void>)[];
  readonly shutdownHooks: readonly ShutdownHook[];
  readonly databaseResources: Set<ServiceDatabaseResource>;
  readonly buildWithLifecycle: (tracker: ServiceLifecycleTracker) => {
    readonly app: ServiceApp;
    readonly wrappedRouter: ServiceRouter;
  };
  readonly options?: StartOptions;
}

/**
 * Starts a non-listening NetScript service lifecycle handle:
 * 1. Verifies composition-root cleanliness (`captureCleanAsyncRootOrThrow()`).
 * 2. Initializes logging and runs `onStartup` hooks in registration order; if
 *    startup or app construction fails, rolls back registered `onShutdown`
 *    hooks (reverse order) and disconnects databases before rethrowing.
 * 3. Builds the app with in-flight call & stream tracking and linked shutdown cancellation.
 * 4. Returns a {@link StartedService} whose reentrant-safe, idempotent `stop()`
 *    refuses new calls, aborts `shutdownSignal`, drains in-flight work within
 *    `drainTimeoutMs`, closes admission + timed-out streams, runs `onShutdown`
 *    hooks in reverse order under a dedicated cleanup budget, and disposes DBs.
 */
export async function startServiceLifecycle(
  params: StartServiceLifecycleParams,
): Promise<StartedService> {
  const cleanAsyncRoot = captureCleanAsyncRootOrThrow();
  await ensureLogging();

  const serviceLogger = createServiceLogger(params.serviceName);
  const shutdownController = new AbortController();
  const closeController = new AbortController();
  const drainTimeoutMs = normalizeTimeout(params.options?.drainTimeoutMs, DEFAULT_DRAIN_TIMEOUT_MS);
  const cleanupTimeoutMs = Math.max(DEFAULT_HOOK_CLEANUP_TIMEOUT_MS, drainTimeoutMs);
  const disposeDatabases = params.options?.disposeDatabases !== false;
  const shutdownHooks = [...params.shutdownHooks];

  let state: 'running' | 'draining' | 'closing' | 'stopped' = 'running';
  let inFlight = 0;
  let drainWaiter: PromiseWithResolvers<void> | undefined;
  let stopPromise: Promise<void> | undefined;
  let removeSignalListener: (() => void) | undefined;

  const tracker: ServiceLifecycleTracker = Object.freeze({
    cleanAsyncRoot,
    shutdownSignal: shutdownController.signal,
    closeSignal: closeController.signal,
    inFlightCount: () => inFlight,
    isRunning: () => state === 'running',
    enterCall(alreadyAdmitted = false): () => void {
      const admittedDuringDrain = alreadyAdmitted && state === 'draining';
      if (state !== 'running' && !admittedDuringDrain) {
        throw new ORPCError('SERVICE_UNAVAILABLE', {
          status: 503,
          message: `Service "${params.serviceName}" is ${state} and no longer accepting calls`,
          data: { reason: 'service_stopping' },
        });
      }
      inFlight += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        inFlight = Math.max(0, inFlight - 1);
        if (inFlight === 0 && drainWaiter) {
          drainWaiter.resolve();
          drainWaiter = undefined;
        }
      };
    },
  });

  let innerApp: ServiceApp;
  let wrappedRouter: ServiceRouter;
  try {
    for (const hook of params.startupHooks) {
      await hook();
    }
    const built = params.buildWithLifecycle(tracker);
    innerApp = built.app;
    wrappedRouter = built.wrappedRouter;
  } catch (startupError) {
    state = 'closing';
    if (!shutdownController.signal.aborted) {
      shutdownController.abort('startup-failed');
    }
    if (!closeController.signal.aborted) {
      closeController.abort('startup-failed');
    }
    await runCleanupPhase({
      reason: 'startup-failure',
      shutdownHooks,
      cleanupTimeoutMs,
      disposeDatabases,
      databaseResources: params.databaseResources,
    });
    state = 'stopped';
    throw startupError;
  }

  const attachAdmittedEnv = (env?: ServiceEnvironment): ServiceEnvironment => {
    const merged: ServiceEnvironment & { [ADMITTED_HTTP_CALL_SYMBOL]?: symbol } = env
      ? { ...env, shutdownSignal: env.shutdownSignal ?? shutdownController.signal }
      : { shutdownSignal: shutdownController.signal };
    merged[ADMITTED_HTTP_CALL_SYMBOL] = params.serviceId;
    return merged;
  };

  const guardedApp: ServiceApp = {
    async fetch(request: Request, env?: ServiceEnvironment): Promise<Response> {
      if (state !== 'running') {
        return serviceStoppingResponse(params.serviceName);
      }
      const leave = tracker.enterCall();
      try {
        return await innerApp.fetch(request, attachAdmittedEnv(env));
      } finally {
        leave();
      }
    },
    async request(
      input: Request | string | URL,
      init?: RequestInit,
      env?: ServiceEnvironment,
    ): Promise<Response> {
      if (state !== 'running') {
        return serviceStoppingResponse(params.serviceName);
      }
      const leave = tracker.enterCall();
      try {
        return await innerApp.request(input, init, attachAdmittedEnv(env));
      } finally {
        leave();
      }
    },
  };

  const executeStop = async (): Promise<void> => {
    const drainStartedAt = performance.now();
    let timedOut = false;

    // 1. Drain in-flight calls and streaming iterators within drainTimeoutMs.
    if (inFlight > 0) {
      drainWaiter ??= Promise.withResolvers<void>();
      const drainOutcome = await waitWithTimeout(
        drainWaiter.promise,
        remainingMs(drainStartedAt, drainTimeoutMs),
      );
      if (drainOutcome === 'timed-out') {
        timedOut = true;
        drainWaiter = undefined;
      }
    }

    // 2. Close admission permanently and terminate timed-out streams BEFORE hooks & DB disposal.
    state = 'closing';
    if (!closeController.signal.aborted) {
      closeController.abort('service-closing');
    }

    // 3. Run onShutdown hooks in reverse registration order under a dedicated cleanup budget,
    //    then dispose registered databases independently of drain or hook outcomes.
    const cleanup = await runCleanupPhase({
      reason: 'manual',
      shutdownHooks,
      cleanupTimeoutMs,
      disposeDatabases,
      databaseResources: params.databaseResources,
    });
    timedOut = timedOut || cleanup.timedOut;

    state = 'stopped';
    const payload = {
      service: params.serviceName,
      reason: 'manual' as const,
      timedOut,
      hookCount: shutdownHooks.length,
      failedHookCount: cleanup.hookErrors.length,
      hookErrors: cleanup.hookErrors,
    };
    if (timedOut || cleanup.hookErrors.length > 0) {
      serviceLogger.warn('Started service shutdown completed with issues', payload);
    } else {
      serviceLogger.info('Started service shutdown completed', payload);
    }
  };

  const stop = (): Promise<void> => {
    if (stopPromise) return stopPromise;
    // Publish the shared promise and enter 'draining' BEFORE dispatching abort so
    // any synchronous reentrant stop() from an abort listener joins the same run.
    const completion = Promise.withResolvers<void>();
    stopPromise = completion.promise;
    state = 'draining';
    removeSignalListener?.();
    removeSignalListener = undefined;

    if (!shutdownController.signal.aborted) {
      shutdownController.abort('manual');
    }

    void executeStop().then(
      () => completion.resolve(),
      (error: unknown) => completion.reject(error),
    );
    return stopPromise;
  };

  const externalSignal = params.options?.signal;
  if (externalSignal) {
    if (externalSignal.aborted) {
      queueMicrotask(() => {
        void stop();
      });
    } else {
      const onAbort = (): void => {
        void stop();
      };
      externalSignal.addEventListener('abort', onAbort, { once: true });
      removeSignalListener = () => {
        externalSignal.removeEventListener('abort', onAbort);
      };
    }
  }

  const started: StartedService = Object.freeze({
    app: guardedApp,
    name: params.serviceName,
    stop,
  });

  STARTED_SERVICE_INTERNALS.set(started, {
    serviceId: params.serviceId,
    serviceName: params.serviceName,
    wrappedRouter,
    tracker,
  });

  return started;
}

async function runCleanupPhase(params: {
  readonly reason: ShutdownReason;
  readonly shutdownHooks: readonly ShutdownHook[];
  readonly cleanupTimeoutMs: number;
  readonly disposeDatabases: boolean;
  readonly databaseResources: Set<ServiceDatabaseResource>;
}): Promise<{ readonly timedOut: boolean; readonly hookErrors: string[] }> {
  const hookErrors: string[] = [];
  let timedOut = false;
  const startedAt = performance.now();

  for (let index = params.shutdownHooks.length - 1; index >= 0; index -= 1) {
    const hook = params.shutdownHooks[index];
    const budget = remainingMs(startedAt, params.cleanupTimeoutMs);
    if (budget <= 0) {
      timedOut = true;
      hookErrors.push('shutdown hook timed out');
      break;
    }
    const outcome = await waitWithTimeout(
      Promise.resolve().then(() => hook({ reason: params.reason })),
      budget,
    );
    if (outcome === 'timed-out') {
      timedOut = true;
      hookErrors.push('shutdown hook timed out');
      break;
    }
    if (outcome.status === 'failed') {
      hookErrors.push(normalizeErrorMessage(outcome.error));
    }
  }

  if (params.disposeDatabases && params.databaseResources.size > 0) {
    try {
      await disconnectServiceDatabases(params.databaseResources);
    } catch (error) {
      hookErrors.push(normalizeErrorMessage(error));
    }
  }

  return { timedOut, hookErrors };
}

function serviceStoppingResponse(serviceName: string): Response {
  return new Response(
    JSON.stringify({
      error: 'SERVICE_UNAVAILABLE',
      message: `Service "${serviceName}" is stopping or stopped`,
    }),
    {
      status: 503,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    },
  );
}

function normalizeTimeout(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function remainingMs(startedAt: number, timeoutMs: number): number {
  return Math.max(0, timeoutMs - (performance.now() - startedAt));
}

async function waitWithTimeout(
  promise: Promise<unknown>,
  timeoutMs: number,
): Promise<
  | 'timed-out'
  | { readonly status: 'completed' }
  | { readonly status: 'failed'; readonly error: unknown }
> {
  if (timeoutMs <= 0) return 'timed-out';
  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then(
        () => ({ status: 'completed' as const }),
        (error: unknown) => ({ status: 'failed' as const, error }),
      ),
      new Promise<'timed-out'>((resolve) => {
        timerId = setTimeout(() => resolve('timed-out'), timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
}

function normalizeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}
