/**
 * Package-private graceful shutdown coordination for service listeners.
 *
 * The public builder owns hook registration. The listener owns Deno's HTTP edge.
 * This coordinator owns the policy between them: idempotency, drain timeout
 * accounting, LIFO teardown hooks, and structured shutdown reports.
 *
 * @module
 */

import type {
  ShutdownHook,
  ShutdownHookOutcome,
  ShutdownReason,
  ShutdownReport,
} from '../types.ts';

/** Default graceful drain budget in milliseconds. */
export const DEFAULT_DRAIN_TIMEOUT_MS = 30_000;

/**
 * The Deno watcher gives the running code a 500 ms grace period after sending a stop signal before
 * reloading a changed file. Waiting until one second after the signal lets reloads replace the
 * isolate without killing the watcher, while still terminating the watcher on a real stop signal.
 */
const WATCHER_RELOAD_MS = 1_000;

/** Returns true when the process runs under a Deno watcher (`NETSCRIPT_WATCH_MODE=true`). */
function runsUnderWatcher(): boolean {
  const variable = 'NETSCRIPT_WATCH_MODE';
  return Deno.permissions.querySync({ name: 'env', variable }).state === 'granted' &&
    Deno.env.get(variable) === 'true';
}

/**
 * Ends the process after a stop signal has finished draining and cleaning up.
 *
 * Without `NETSCRIPT_WATCH_MODE=true`, exits immediately with `exitCode` so unwatched exit codes
 * and drain times are unchanged. Under `deno run --watch` or `--watch-hmr`, waits until at least
 * one second after `signalAt` so file-change reloads replace the isolate normally, then sends
 * `SIGKILL` to end the Deno watcher (which would otherwise outlive `Deno.exit` and wait for a
 * file change).
 */
export async function exitProcessAfterSignal(
  exitCode: number,
  signalAt: number | undefined,
): Promise<never> {
  if (signalAt !== undefined && runsUnderWatcher()) {
    const remaining = signalAt + WATCHER_RELOAD_MS - performance.now();
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    Deno.kill(Deno.pid, 'SIGKILL');
  }
  Deno.exit(exitCode);
}

/** Logs the structured summary for a completed service shutdown report. */
export function logShutdownReport(
  serviceLogger: {
    readonly warn: (message: string, payload: Record<string, unknown>) => void;
    readonly info: (message: string, payload: Record<string, unknown>) => void;
  },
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

interface ServiceShutdownCoordinatorOptions {
  readonly controller: AbortController;
  readonly shutdownServer: () => Promise<void>;
  readonly awaitServerFinished: () => Promise<void>;
  readonly hooks?: readonly ShutdownHook[];
  readonly cleanups?: readonly ShutdownHook[];
  readonly cleanupTimeoutMs?: number;
  readonly drainTimeoutMs?: number;
}

interface ShutdownBudget {
  readonly startedAt: number;
  readonly timeoutMs: number;
}

type StepResult<T> =
  | { readonly status: 'completed'; readonly value: T }
  | { readonly status: 'failed'; readonly error: unknown }
  | { readonly status: 'timed-out' };

/**
 * Coordinates graceful service shutdown under a bounded drain budget.
 *
 * @internal
 */
export class ServiceShutdownCoordinator {
  readonly #controller: AbortController;
  readonly #shutdownServer: () => Promise<void>;
  readonly #awaitServerFinished: () => Promise<void>;
  readonly #hooks: readonly ShutdownHook[];
  readonly #drainTimeoutMs: number;
  readonly #cleanups: readonly ShutdownHook[];
  readonly #cleanupTimeoutMs: number;
  #shutdownPromise: Promise<ShutdownReport> | undefined;

  constructor(options: ServiceShutdownCoordinatorOptions) {
    this.#controller = options.controller;
    this.#shutdownServer = options.shutdownServer;
    this.#awaitServerFinished = options.awaitServerFinished;
    this.#hooks = [...(options.hooks ?? [])];
    this.#drainTimeoutMs = normalizeDrainTimeout(options.drainTimeoutMs);
    this.#cleanups = [...(options.cleanups ?? [])];
    const reserve = options.cleanupTimeoutMs ?? Math.min(5_000, this.#drainTimeoutMs / 5);
    this.#cleanupTimeoutMs = Number.isFinite(reserve)
      ? Math.max(0, Math.min(reserve, this.#drainTimeoutMs))
      : Math.min(5_000, this.#drainTimeoutMs / 5);
  }

  /**
   * Runs graceful shutdown once and returns the same report to later callers.
   */
  runShutdown(
    reason: ShutdownReason,
    signal?: Deno.Signal,
  ): Promise<ShutdownReport> {
    this.#shutdownPromise ??= this.#runShutdown(reason, signal);
    return this.#shutdownPromise;
  }

  async #runShutdown(
    reason: ShutdownReason,
    signal?: Deno.Signal,
  ): Promise<ShutdownReport> {
    const cleanup = reason === 'signal' ? this.#cleanups : [];
    const totalBudget: ShutdownBudget = {
      startedAt: performance.now(),
      timeoutMs: this.#drainTimeoutMs,
    };
    const budget = {
      ...totalBudget,
      timeoutMs: this.#drainTimeoutMs - (cleanup.length ? this.#cleanupTimeoutMs : 0),
    };
    const hooks: ShutdownHookOutcome[] = [];
    let timedOut = false;

    if (!this.#controller.signal.aborted) {
      this.#controller.abort(reason);
    }

    const shutdownResult = await runWithinRemainingBudget(
      () => this.#shutdownServer(),
      budget,
    );
    timedOut = timedOut || shutdownResult.status === 'timed-out';
    if (shutdownResult.status === 'failed') {
      hooks.push({ ok: false, error: normalizeErrorMessage(shutdownResult.error) });
    }

    if (!timedOut) {
      for (let index = this.#hooks.length - 1; index >= 0; index -= 1) {
        const hook = this.#hooks[index];
        const hookResult = await runWithinRemainingBudget(
          async () => {
            await hook({ reason, signal });
          },
          budget,
        );

        if (hookResult.status === 'completed') {
          hooks.push({ ok: true });
          continue;
        }

        hooks.push({
          ok: false,
          error: hookResult.status === 'timed-out'
            ? 'shutdown hook timed out'
            : normalizeErrorMessage(hookResult.error),
        });

        if (hookResult.status === 'timed-out') {
          timedOut = true;
          break;
        }
      }
    }

    if (!timedOut) {
      const finishedResult = await runWithinRemainingBudget(
        () => this.#awaitServerFinished(),
        budget,
      );
      timedOut = timedOut || finishedResult.status === 'timed-out';
      if (finishedResult.status === 'failed') {
        hooks.push({ ok: false, error: normalizeErrorMessage(finishedResult.error) });
      }
    }

    // Invoke all owned cleanups in reverse registration order, independently of
    // work-drain success. A hung or failed cleanup cannot suppress another.
    const outcomes: ShutdownHookOutcome[] = cleanup.map(() => ({
      ok: false,
      error: 'resource cleanup timed out',
    }));
    const pending = [...cleanup].reverse().map((hook, index) =>
      Promise.resolve().then(() => hook({ reason, signal })).then(
        () => {
          outcomes[index] = { ok: true };
        },
        (error: unknown) => {
          outcomes[index] = { ok: false, error: normalizeErrorMessage(error) };
        },
      )
    );
    if (pending.length) {
      const result = await runWithinRemainingBudget(() => Promise.all(pending), totalBudget);
      timedOut = timedOut || result.status === 'timed-out';
      hooks.push(...outcomes);
    }
    return { reason, timedOut, hooks };
  }
}

function normalizeDrainTimeout(value: number | undefined): number {
  if (value === undefined) return DEFAULT_DRAIN_TIMEOUT_MS;
  if (!Number.isFinite(value) || value < 0) return DEFAULT_DRAIN_TIMEOUT_MS;
  return value;
}

async function runWithinRemainingBudget<T>(
  operation: () => Promise<T>,
  budget: ShutdownBudget,
): Promise<StepResult<T>> {
  const remainingMs = remainingBudgetMs(budget);
  if (remainingMs <= 0) return { status: 'timed-out' };

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation()
        .then((value): StepResult<T> => ({ status: 'completed', value }))
        .catch((error: unknown): StepResult<T> => ({ status: 'failed', error })),
      new Promise<StepResult<T>>((resolve) => {
        timeoutId = setTimeout(() => resolve({ status: 'timed-out' }), remainingMs);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

function remainingBudgetMs(budget: ShutdownBudget): number {
  return Math.max(0, budget.timeoutMs - (performance.now() - budget.startedAt));
}

function normalizeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
