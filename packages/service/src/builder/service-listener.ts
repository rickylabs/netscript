/**
 * HTTP listener mechanics for the service builder.
 *
 * Owns the `Deno.serve` lifecycle: port and bind-hostname resolution, abort-signal
 * bridging, the startup log banner, and the `stop()` teardown contract. Kept
 * separate from the builder class so the listener concern can evolve (e.g. TLS,
 * clustering) without touching the fluent API.
 *
 * Per-request cancellation note (Deno 2.9, denoland/deno#29111): the request
 * handler returns the app's response directly so per-request teardown happens on
 * the handler's return path, not via a side-effecting `request.signal` listener
 * installed here. The oRPC runtime still observes `request.signal` for genuine
 * client-disconnect cancellation; to avoid Deno's legacy abort-on-success
 * deprecation warning while preserving that cancellation, scaffolded services run
 * with `--unstable-no-legacy-abort` (see the generated service `deno.json`
 * tasks). The listener itself never depends on the signal firing on success.
 *
 * @module
 */

import { createServiceLogger } from '@netscript/logger';
import { closeKv } from '@netscript/kv';
import type {
  RunningService,
  RunningServiceAddress,
  ServeOptions,
  ServiceApp,
  ServiceTlsOptions,
  ShutdownHook,
  ShutdownReport,
} from '../types.ts';
import {
  computeSafeConcurrencyLimit,
  createOverloadResponse,
  isEmfileError,
  raiseNofileLimit,
  readNofileLimits,
} from './runtime-limits.ts';
import { ServiceShutdownCoordinator } from './service-shutdown.ts';

const POSIX_SHUTDOWN_SIGNALS = ['SIGINT', 'SIGTERM'] as const;
const WINDOWS_SHUTDOWN_SIGNALS = ['SIGINT', 'SIGBREAK'] as const;

/** Env var naming a PEM certificate file used when `ServeOptions.tls` is absent. */
const TLS_CERT_FILE_ENV = 'NETSCRIPT_TLS_CERT_FILE';

/** Env var naming a PEM private-key file used when `ServeOptions.tls` is absent. */
const TLS_KEY_FILE_ENV = 'NETSCRIPT_TLS_KEY_FILE';

/**
 * Resolves TLS material from the passed serve options, else from the
 * `NETSCRIPT_TLS_CERT_FILE` / `NETSCRIPT_TLS_KEY_FILE` env pair.
 *
 * The env fallback only activates when **both** variables are set, in which case
 * the referenced PEM files are read synchronously (services already hold
 * `--allow-read`/`--allow-env`). Returns `undefined` when no TLS is configured,
 * preserving the plain HTTP/1.1 default.
 *
 * @param options - Serve options that may carry inline `tls` material.
 * @returns Resolved cert/key PEM strings, or `undefined` for plain HTTP.
 */
export function resolveTlsConfig(options?: ServeOptions): ServiceTlsOptions | undefined {
  if (options?.tls) {
    return { cert: options.tls.cert, key: options.tls.key };
  }

  const certFile = Deno.env.get(TLS_CERT_FILE_ENV);
  const keyFile = Deno.env.get(TLS_KEY_FILE_ENV);
  if (certFile && keyFile) {
    return {
      cert: Deno.readTextFileSync(certFile),
      key: Deno.readTextFileSync(keyFile),
    };
  }

  return undefined;
}

/**
 * Resolves and validates opt-in `ServeOptions.cluster` (`reusePort`) settings.
 *
 * @throws {RangeError} When `cluster.workers` is not a positive safe integer.
 * @throws {Error} When `cluster.workers > 1` is requested on Windows.
 */
export function resolveClusterConfig(options?: ServeOptions): {
  readonly workers: number;
  readonly reusePort: boolean;
  readonly workerUrl?: string | URL;
} | undefined {
  const cluster = options?.cluster;
  if (!cluster) {
    return undefined;
  }
  if (!Number.isSafeInteger(cluster.workers) || cluster.workers < 1) {
    throw new RangeError(
      `[netscript.service] ServeOptions.cluster.workers must be a positive integer, got ${cluster.workers}.`,
    );
  }
  if (cluster.workers <= 1) {
    return {
      workers: 1,
      reusePort: false,
      ...(cluster.workerUrl !== undefined ? { workerUrl: cluster.workerUrl } : {}),
    };
  }
  if (Deno.build.os === 'windows') {
    throw new Error(
      '[netscript.service] ServeOptions.cluster requires POSIX SO_REUSEPORT support and is not supported on Windows.',
    );
  }
  return {
    workers: cluster.workers,
    reusePort: true,
    ...(cluster.workerUrl !== undefined ? { workerUrl: cluster.workerUrl } : {}),
  };
}

type RegisteredSignal =
  | (typeof POSIX_SHUTDOWN_SIGNALS)[number]
  | (typeof WINDOWS_SHUTDOWN_SIGNALS)[number];

/**
 * Starts a `Deno.serve` listener for a built service app.
 *
 * @param app - The built service app (provides `fetch`).
 * @param serviceName - Service name used for the startup log banner.
 * @param defaultPort - Port to use when `options.port` is absent.
 * @param options - Serve options (port, bind hostname, external abort signal, TLS).
 * @returns The running service handle with address and `stop()`.
 */
export function startServiceListener(
  app: ServiceApp,
  serviceName: string,
  defaultPort: number,
  options?: ServeOptions,
  shutdownHooks: readonly ShutdownHook[] = [],
  processCleanupHooks: readonly ShutdownHook[] = [],
  captureServerSpan?: (request: Request) => void,
): RunningService {
  const serviceLogger = createServiceLogger(serviceName);
  const port = options?.port ?? defaultPort;
  const hostname = options?.hostname;
  const tls = resolveTlsConfig(options);
  const cluster = resolveClusterConfig(options);
  const scheme = tls ? 'https' : 'http';
  const controller = new AbortController();
  const nofileStatus = options?.raiseNofileLimit === false
    ? {
      platform: Deno.build.os,
      ...readNofileLimits(),
      raised: false,
    }
    : raiseNofileLimit();
  if (nofileStatus.raised) {
    serviceLogger.info('Raised RLIMIT_NOFILE soft limit', {
      service: serviceName,
      previousSoftLimit: nofileStatus.previousSoftLimit,
      softLimit: nofileStatus.softLimit,
      hardLimit: nofileStatus.hardLimit,
    });
  } else if (Number.isFinite(nofileStatus.softLimit) && nofileStatus.softLimit < 4096) {
    serviceLogger.warn('Low RLIMIT_NOFILE detected; defensive 503 load-shedding active', {
      service: serviceName,
      softLimit: nofileStatus.softLimit,
      hardLimit: nofileStatus.hardLimit,
      reason: nofileStatus.reason,
    });
  }
  const maxConcurrentRequests = computeSafeConcurrencyLimit(
    nofileStatus,
    options?.maxConcurrentRequests,
  );
  let activeRequests = 0;

  const registeredSignals: Array<{
    readonly signal: RegisteredSignal;
    readonly handler: () => void;
  }> = [];
  const clusterWorkers: Worker[] = [];
  let removeExternalAbortListener: (() => void) | undefined;
  let listenersRemoved = false;
  let shutdownLogged = false;

  const onListen = ({ hostname, port }: Deno.NetAddr): void => {
    serviceLogger.info('Service listening', {
      service: serviceName,
      ...(cluster ? { clusterWorkers: cluster.workers, reusePort: cluster.reusePort } : {}),
      ...buildListenerBanner(scheme, { hostname, port }),
    });
  };
  const isHealthProbePath = (url: string): boolean => {
    const schemeIdx = url.indexOf('://');
    const pathStart = schemeIdx >= 0 ? url.indexOf('/', schemeIdx + 3) : url.indexOf('/');
    if (pathStart < 0) return false;
    const queryIdx = url.indexOf('?', pathStart);
    const pathname = queryIdx >= 0 ? url.slice(pathStart, queryIdx) : url.slice(pathStart);
    return pathname === '/health' || pathname === '/health/live';
  };
  const handler = (request: Request, info: Deno.ServeHandlerInfo): Response | Promise<Response> => {
    if (activeRequests >= maxConcurrentRequests && !isHealthProbePath(request.url)) {
      return createOverloadResponse(
        'OVERLOAD_SHEDDING',
        `Active request limit (${maxConcurrentRequests}) reached; retry shortly`,
      );
    }
    activeRequests++;
    let activeSlotHeld = true;
    const releaseSlot = (): void => {
      if (!activeSlotHeld) return;
      activeSlotHeld = false;
      activeRequests--;
    };
    const hasCompletedHook = typeof info?.completed?.then === 'function';
    if (hasCompletedHook) {
      void info.completed.then(releaseSlot, releaseSlot);
    }

    let transferredOwnership = false;
    try {
      captureServerSpan?.(request);
      const response = app.fetch(request, {
        remoteAddr: info.remoteAddr,
        shutdownSignal: controller.signal,
      });
      if (response instanceof Promise) {
        transferredOwnership = true;
        return response.then(
          (resolved) => {
            if (!hasCompletedHook) releaseSlot();
            return resolved;
          },
          (error: unknown) => {
            releaseSlot();
            if (isEmfileError(error)) {
              serviceLogger.warn('Shedding request after EMFILE error', {
                service: serviceName,
              });
              return createOverloadResponse(
                'FD_EXHAUSTION',
                'Service temporarily unavailable due to file descriptor exhaustion; retry shortly',
              );
            }
            throw error;
          },
        );
      }
      if (hasCompletedHook) {
        transferredOwnership = true;
      }
      return response;
    } catch (error: unknown) {
      if (isEmfileError(error)) {
        serviceLogger.warn('Shedding request after EMFILE error', {
          service: serviceName,
        });
        if (hasCompletedHook) {
          transferredOwnership = true;
        }
        return createOverloadResponse(
          'FD_EXHAUSTION',
          'Service temporarily unavailable due to file descriptor exhaustion; retry shortly',
        );
      }
      releaseSlot();
      throw error;
    } finally {
      if (!transferredOwnership) {
        releaseSlot();
      }
    }
  };

  const serveOptions: Deno.ServeTcpOptions & { reusePort?: boolean } = {
    hostname,
    port,
    onListen,
    ...(tls ? { cert: tls.cert, key: tls.key } : {}),
    ...(cluster?.reusePort ? { reusePort: true } : {}),
  };

  let server: ReturnType<typeof Deno.serve> | undefined;
  try {
    // Passing `cert`/`key` makes Deno serve HTTPS and auto-negotiate HTTP/2 via
    // ALPN; the plain-TCP branch keeps the unchanged HTTP/1.1 default.
    server = Deno.serve(serveOptions, handler);
    if (cluster?.workerUrl !== undefined && cluster.workers > 1) {
      for (let workerIndex = 1; workerIndex < cluster.workers; workerIndex += 1) {
        const sibling = new Worker(cluster.workerUrl, { type: 'module' });
        clusterWorkers.push(sibling);
        sibling.postMessage({
          type: 'netscript:cluster:listen',
          workerIndex,
          workers: cluster.workers,
          hostname: server.addr.hostname,
          port: server.addr.port,
          reusePort: true,
        });
      }
    }
  } catch (error) {
    for (const sibling of clusterWorkers) {
      sibling.terminate();
    }
    void server?.shutdown().catch(() => {});
    const message = error instanceof Error ? error.message : String(error);
    if (
      cluster?.reusePort && (message.includes('--unstable-net') || message.includes('reusePort'))
    ) {
      throw new Error(
        `[netscript.service] ServeOptions.cluster ({ workers: ${cluster.workers} }) uses Deno.serve({ reusePort: true }), which requires running with --unstable-net (and deno compile --include <worker> when cluster.workerUrl is set). Underlying error: ${message}`,
        { cause: error },
      );
    }
    throw error;
  }

  const terminateClusterWorkers = (): void => {
    while (clusterWorkers.length > 0) {
      clusterWorkers.pop()?.terminate();
    }
  };

  const clusterDrainTimeoutMs = Math.max(0, options?.drainTimeoutMs ?? 5_000);
  const drainClusterWorkers = async (): Promise<void> => {
    const workersToDrain = clusterWorkers.splice(0, clusterWorkers.length);
    if (workersToDrain.length === 0) return;
    await Promise.all(
      workersToDrain.map((worker) =>
        new Promise<void>((resolve) => {
          let settled = false;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const finish = (): void => {
            if (settled) return;
            settled = true;
            worker.removeEventListener('message', onMessage);
            worker.removeEventListener('error', onError);
            if (timer !== undefined) {
              clearTimeout(timer);
              timer = undefined;
            }
            try {
              worker.terminate();
            } catch {
              // Ignore already-closed worker.
            }
            resolve();
          };
          const onMessage = (event: MessageEvent<unknown>): void => {
            const data = event.data;
            if (
              typeof data === 'object' &&
              data !== null &&
              'type' in data &&
              (data as { type?: unknown }).type === 'netscript:cluster:shutdown-complete'
            ) {
              finish();
            }
          };
          const onError = (event: ErrorEvent): void => {
            event.preventDefault?.();
            finish();
          };
          if (clusterDrainTimeoutMs > 0) {
            timer = setTimeout(finish, clusterDrainTimeoutMs);
          }
          worker.addEventListener('message', onMessage);
          worker.addEventListener('error', onError);
          try {
            worker.postMessage({
              type: 'netscript:cluster:shutdown',
              drainTimeoutMs: clusterDrainTimeoutMs,
            });
            if (clusterDrainTimeoutMs === 0) {
              finish();
            }
          } catch {
            finish();
          }
        })
      ),
    );
  };

  const removeListeners = (): void => {
    if (listenersRemoved) return;
    listenersRemoved = true;
    removeExternalAbortListener?.();
    for (const { signal, handler } of registeredSignals) {
      Deno.removeSignalListener(signal, handler);
    }
  };

  const coordinator = new ServiceShutdownCoordinator({
    controller,
    shutdownServer: async () => {
      await Promise.all([drainClusterWorkers(), server.shutdown()]);
    },
    awaitServerFinished: async () => {
      await server.finished;
    },
    hooks: shutdownHooks,
    drainTimeoutMs: options?.drainTimeoutMs,
    cleanupTimeoutMs: options?.cleanupTimeoutMs,
    cleanups: options?.exitOnSignal === false ? [terminateClusterWorkers] : [
      terminateClusterWorkers,
      ...processCleanupHooks,
      ...(options?.onCleanup ?? []),
      () => closeKv(),
    ],
  });

  const stopWithReport = async (
    reason: 'manual' | 'signal',
    signal?: Deno.Signal,
  ): Promise<ShutdownReport> => {
    try {
      return await coordinator.runShutdown(reason, signal);
    } finally {
      removeListeners();
    }
  };

  const stopAndLog = async (reason: 'manual' | 'signal', signal?: Deno.Signal): Promise<void> => {
    const report = await stopWithReport(reason, signal);
    if (!shutdownLogged) {
      shutdownLogged = true;
      logShutdownReport(serviceLogger, serviceName, report);
    }
    if (reason === 'signal' && options?.exitOnSignal !== false) {
      Deno.exit(report.timedOut ? 2 : report.hooks.some((hook) => !hook.ok) ? 1 : 0);
    }
  };

  if (options?.signal?.aborted) {
    queueMicrotask(() => {
      void stopAndLog('manual').catch((error: unknown) => {
        serviceLogger.error('Service shutdown failed', { service: serviceName, error });
      });
    });
  } else if (options?.signal) {
    const abortListener = (): void => {
      void stopAndLog('manual').catch((error: unknown) => {
        serviceLogger.error('Service shutdown failed', { service: serviceName, error });
      });
    };
    options.signal.addEventListener('abort', abortListener, { once: true });
    removeExternalAbortListener = () => {
      options.signal?.removeEventListener('abort', abortListener);
    };
  }

  if (options?.handleSignals !== false) {
    for (const signal of shutdownSignalsForCurrentPlatform()) {
      const handler = (): void => {
        void stopAndLog('signal', signal).catch((error: unknown) => {
          serviceLogger.error('Service shutdown failed', {
            service: serviceName,
            signal,
            error,
          });
          if (options?.exitOnSignal !== false) Deno.exit(1);
        });
      };
      Deno.addSignalListener(signal, handler);
      registeredSignals.push({ signal, handler });
    }
  }

  return {
    app,
    addr: toRunningServiceAddress(server.addr),
    stop: async () => {
      await stopAndLog('manual');
    },
  };
}

/** URL scheme used in the startup banner and endpoint links. */
export type ListenerScheme = 'http' | 'https';

/**
 * Builds the startup-banner endpoint URLs for a listening address.
 *
 * The scheme is `https` whenever TLS is active (see {@link resolveTlsConfig}) and
 * `http` otherwise, so the logged docs/openapi/health links always match the
 * transport the listener actually speaks.
 *
 * @param scheme - `https` when the listener serves TLS, else `http`.
 * @param addr - Listening hostname and port.
 * @returns Origin plus the docs, openapi, and health endpoint URLs.
 */
export function buildListenerBanner(
  scheme: ListenerScheme,
  addr: Pick<Deno.NetAddr, 'hostname' | 'port'>,
): {
  readonly origin: string;
  readonly docs: string;
  readonly openapi: string;
  readonly health: string;
} {
  const origin = `${scheme}://${addr.hostname}:${addr.port}`;
  return {
    origin,
    docs: `${origin}/api/docs`,
    openapi: `${origin}/api/openapi.json`,
    health: `${origin}/health`,
  };
}

function toRunningServiceAddress(addr: Deno.NetAddr): RunningServiceAddress {
  return {
    hostname: addr.hostname,
    port: addr.port,
    transport: addr.transport === 'tcp' ? 'tcp' : 'unix',
  };
}

/** Returns the OS signals this listener can register on the current platform. */
export function shutdownSignalsForCurrentPlatform(): readonly RegisteredSignal[] {
  return Deno.build.os === 'windows' ? WINDOWS_SHUTDOWN_SIGNALS : POSIX_SHUTDOWN_SIGNALS;
}

function logShutdownReport(
  serviceLogger: ReturnType<typeof createServiceLogger>,
  serviceName: string,
  report: ShutdownReport,
): void {
  const failedHooks = report.hooks.filter((hook) => !hook.ok);
  const payload = {
    service: serviceName,
    reason: report.reason,
    timedOut: report.timedOut,
    hookCount: report.hooks.length,
    failedHookCount: failedHooks.length,
    hookErrors: failedHooks.map((hook) => hook.error ?? 'unknown shutdown hook failure'),
  };

  if (report.timedOut || failedHooks.length > 0) {
    serviceLogger.warn('Service shutdown completed with issues', payload);
    return;
  }

  serviceLogger.info('Service shutdown completed', payload);
}
