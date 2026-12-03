import {
  InProcessJobRunner,
  type JobDefinition,
  type JobMessage,
  type JobResult,
  type StaticJobRegistry,
  type WorkerInboundMessage,
  type WorkerOutboundMessage,
} from '@netscript/plugin-workers-core/runtime';

/** Options for the plugin-layer job runner pool. */
export type WorkerPoolOptions = Readonly<{
  /** Number of concurrent Web Worker isolates when `workerUrl` is set (default: `1` / in-process). */
  poolSize?: number;
  registry?: StaticJobRegistry;
  /** Module URL executed by spawned Web Worker isolates when `poolSize > 1`. */
  workerUrl?: string | URL;
  /** Cleanup wait after abort; defaults to 5,000 ms within the Worker total stop budget. */
  abortGracePeriodMs?: number;
}>;

type ProgressSink = (
  percent: number,
  message?: string,
) => Promise<void>;

interface IsolateSlot {
  worker: Worker;
  busy: boolean;
}

interface OutboundRelay {
  consumeOutbound: (outbound: WorkerOutboundMessage) => Promise<JobResult<unknown> | undefined>;
  rethrowProgressFailure: () => void;
}

function createOutboundRelay(progressSink: ProgressSink): OutboundRelay {
  let progressTail: Promise<void> = Promise.resolve();
  let progressFailure: Readonly<{ error: unknown }> | undefined;

  return {
    consumeOutbound(outbound: WorkerOutboundMessage): Promise<JobResult<unknown> | undefined> {
      switch (outbound.type) {
        case 'progress': {
          progressTail = progressTail.then(async () => {
            if (progressFailure) return;
            try {
              await progressSink(outbound.percent, outbound.message);
            } catch (error) {
              progressFailure = { error };
            }
          });
          const reported = progressTail.then(() => {
            if (progressFailure) throw progressFailure.error;
            return undefined;
          });
          // A handler may omit `await`; terminal drain still observes the failure.
          void reported.catch(() => undefined);
          return reported;
        }
        case 'complete':
          return progressTail.then(() => {
            if (progressFailure) throw progressFailure.error;
            return outbound.result;
          });
        case 'error':
          return progressTail.then(() => {
            if (progressFailure) throw progressFailure.error;
            return outbound.data === undefined
              ? { success: false, error: outbound.error }
              : { success: false, error: outbound.error, data: outbound.data };
          });
        case 'log':
          console[outbound.level](outbound.message, outbound.data ?? '');
          return Promise.resolve(undefined);
      }

      const exhaustive: never = outbound;
      return Promise.reject(
        new Error(`Unsupported worker outbound message: ${String(exhaustive)}`),
      );
    },
    rethrowProgressFailure(): void {
      if (progressFailure) {
        throw progressFailure.error;
      }
    },
  };
}

function serializeJobDefinition(
  jobDef: JobDefinition,
): JobDefinition<string, unknown, unknown> {
  const safe: Record<string, unknown> = { id: jobDef.id };
  for (const [key, value] of Object.entries(jobDef)) {
    if (typeof value === 'function' || typeof value === 'symbol') {
      continue;
    }
    if (key === 'payloadSchema' || key === 'inputSchema' || key === 'outputSchema') {
      continue;
    }
    safe[key] = value;
  }
  return safe as JobDefinition<string, unknown, unknown>;
}

/** Plugin-layer job runner pool supporting in-process fallback and real Web Worker isolates. */
export class WorkerPool {
  readonly #runner: InProcessJobRunner;
  readonly #poolSize: number;
  readonly #workerUrl?: string | URL;
  readonly #abortGracePeriodMs: number;
  readonly #slots: IsolateSlot[] = [];
  readonly #waiters: Array<{
    readonly resolve: (slot: IsolateSlot) => void;
    readonly reject: (reason: unknown) => void;
  }> = [];
  #initialized = false;

  constructor(options: WorkerPoolOptions = {}) {
    this.#poolSize = options.poolSize ?? 1;
    if (!Number.isInteger(this.#poolSize) || this.#poolSize < 1) {
      throw new RangeError(`WorkerPool poolSize must be a positive integer, got ${this.#poolSize}`);
    }
    this.#workerUrl = options.workerUrl;
    this.#abortGracePeriodMs = options.abortGracePeriodMs ?? 5_000;
    this.#runner = new InProcessJobRunner({
      fallbackToDynamicImport: true,
      registry: options.registry,
      abortGracePeriodMs: options.abortGracePeriodMs,
    });
  }

  private get usesIsolatePool(): boolean {
    return this.#poolSize > 1 && this.#workerUrl !== undefined;
  }

  private spawnSlot(): IsolateSlot {
    if (!this.#workerUrl) {
      throw new Error('Cannot spawn worker isolate without workerUrl.');
    }
    return {
      worker: new Worker(this.#workerUrl, { type: 'module' }),
      busy: false,
    };
  }

  initialize(): Promise<void> {
    if (this.#initialized) {
      return Promise.resolve();
    }
    this.#initialized = true;
    if (this.usesIsolatePool && this.#slots.length === 0) {
      for (let index = 0; index < this.#poolSize; index += 1) {
        this.#slots.push(this.spawnSlot());
      }
    }
    return Promise.resolve();
  }

  private acquireSlot(signal?: AbortSignal): Promise<IsolateSlot> {
    signal?.throwIfAborted();
    for (const slot of this.#slots) {
      if (!slot.busy) {
        slot.busy = true;
        return Promise.resolve(slot);
      }
    }
    return new Promise<IsolateSlot>((resolve, reject) => {
      const waiter = {
        resolve: (slot: IsolateSlot) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(slot);
        },
        reject: (reason: unknown) => {
          signal?.removeEventListener('abort', onAbort);
          reject(reason);
        },
      };
      const onAbort = (): void => {
        const index = this.#waiters.indexOf(waiter);
        if (index !== -1) {
          this.#waiters.splice(index, 1);
        }
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#waiters.push(waiter);
    });
  }

  private releaseSlot(slot: IsolateSlot, replaceWorker = false): void {
    if (replaceWorker) {
      try {
        slot.worker.terminate();
      } catch {
        // Best-effort cleanup of corrupted worker isolate.
      }
      if (!this.#initialized) {
        slot.busy = false;
        return;
      }
      slot.worker = this.spawnSlot().worker;
    }

    const next = this.#waiters.shift();
    if (next && this.#initialized) {
      slot.busy = true;
      next.resolve(slot);
      return;
    }
    slot.busy = false;
    if (next) {
      next.reject(new Error('WorkerPool shut down before job slot became available.'));
    }
  }

  private executeInIsolate(
    message: JobMessage,
    jobDef: JobDefinition,
    executionId: string,
    progressSink: ProgressSink,
    signal?: AbortSignal,
  ): Promise<JobResult<unknown>> {
    return this.acquireSlot(signal).then((slot) => {
      const relay = createOutboundRelay(progressSink);
      return new Promise<JobResult<unknown>>((resolve, reject) => {
        let settled = false;
        let abortTimer: ReturnType<typeof setTimeout> | undefined;

        const cleanup = (): void => {
          slot.worker.removeEventListener('message', onMessage);
          slot.worker.removeEventListener('error', onError);
          slot.worker.removeEventListener('messageerror', onMessageError);
          signal?.removeEventListener('abort', onAbort);
          if (abortTimer !== undefined) {
            clearTimeout(abortTimer);
            abortTimer = undefined;
          }
        };

        const finishSuccess = (result: JobResult<unknown>, replaceWorker = false): void => {
          if (settled) return;
          settled = true;
          cleanup();
          this.releaseSlot(slot, replaceWorker);
          resolve(result);
        };

        const finishError = (error: unknown, replaceWorker = false): void => {
          if (settled) return;
          settled = true;
          cleanup();
          this.releaseSlot(slot, replaceWorker);
          reject(error);
        };

        const onMessage = (event: MessageEvent<WorkerOutboundMessage>): void => {
          const outbound = event.data;
          if (!outbound || outbound.executionId !== executionId) {
            return;
          }
          if (outbound.type === 'complete' || outbound.type === 'error') {
            void relay.consumeOutbound(outbound).then(
              (terminal) => finishSuccess(terminal!),
              (err) => finishError(err),
            );
            return;
          }
          void relay.consumeOutbound(outbound);
        };

        const onError = (event: ErrorEvent): void => {
          finishError(
            event.error instanceof Error ? event.error : new Error(event.message || 'Worker error'),
            true,
          );
        };

        const onMessageError = (): void => {
          finishError(new Error('Failed to deserialize worker isolate message.'), true);
        };

        const onAbort = (): void => {
          try {
            const terminateMsg: WorkerInboundMessage = { type: 'terminate', reason: 'aborted' };
            slot.worker.postMessage(terminateMsg);
          } catch {
            // Worker already closed.
          }
          abortTimer = setTimeout(() => {
            finishError(signal?.reason ?? new DOMException('Aborted', 'AbortError'), true);
          }, Math.min(this.#abortGracePeriodMs, 50));
        };

        slot.worker.addEventListener('message', onMessage);
        slot.worker.addEventListener('error', onError);
        slot.worker.addEventListener('messageerror', onMessageError);
        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
        }

        const inbound: WorkerInboundMessage = {
          type: 'execute',
          jobId: message.jobId,
          executionId,
          topic: message.topic,
          attempt: typeof message.attempt === 'number' ? message.attempt : 1,
          jobDefinition: serializeJobDefinition(jobDef),
          payload: message.payload,
          ...(message.traceparent !== undefined
            ? {
              traceContext: {
                traceparent: message.traceparent,
                ...(message.tracestate !== undefined ? { tracestate: message.tracestate } : {}),
              },
            }
            : {}),
        };
        slot.worker.postMessage(inbound);
      });
    });
  }

  async executeJob(
    message: JobMessage,
    jobDef: JobDefinition,
    executionId: string,
    progressSink: ProgressSink,
    signal?: AbortSignal,
  ): Promise<JobResult<unknown>> {
    signal?.throwIfAborted();
    if (!this.#initialized) {
      throw new Error('WorkerPool not initialized. Call initialize() first.');
    }
    if (this.usesIsolatePool) {
      return await this.executeInIsolate(message, jobDef, executionId, progressSink, signal);
    }

    const relay = createOutboundRelay(progressSink);
    const startedAt = performance.now();
    const result = await this.#runner.dispatch(jobDef, {
      id: jobDef.id,
      job: jobDef,
      payload: message.payload,
      signal,
      correlationId: message.correlationId,
      traceparent: message.traceparent,
      tracestate: message.tracestate,
      reportProgress: (percent, progressMessage) => {
        const reported = relay.consumeOutbound({
          type: 'progress',
          executionId,
          jobId: message.jobId,
          percent,
          message: progressMessage,
        }).then(() => undefined);
        void reported.catch(() => undefined);
        return reported;
      },
    });

    const duration = performance.now() - startedAt;
    if (result.success) {
      const terminal = await relay.consumeOutbound({
        type: 'complete',
        executionId,
        jobId: message.jobId,
        result,
        duration,
      });
      return terminal!;
    }

    const terminal = await relay.consumeOutbound({
      type: 'error',
      executionId,
      jobId: message.jobId,
      error: result.error,
      data: result.data,
      duration,
    });
    return terminal!;
  }

  async shutdown(): Promise<void> {
    this.#initialized = false;
    while (this.#waiters.length > 0) {
      this.#waiters.shift()?.reject(new Error('WorkerPool shut down.'));
    }
    for (const slot of this.#slots.splice(0, this.#slots.length)) {
      try {
        slot.worker.postMessage({ type: 'terminate', reason: 'worker-pool shutdown' });
      } catch {
        // Ignore closed worker.
      }
      slot.worker.terminate();
    }
    await this.#runner.stop('worker-pool shutdown');
  }
}

/** Create a plugin-layer job runner pool. */
export function createWorkerPool(options?: WorkerPoolOptions): WorkerPool {
  return new WorkerPool(options);
}
