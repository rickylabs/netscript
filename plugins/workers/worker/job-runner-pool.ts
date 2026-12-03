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
  corrupted: boolean;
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
  readonly #activeJobs = new Set<(reason: unknown) => void>();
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

  private attachWorkerErrorListener(slot: IsolateSlot, worker: Worker): void {
    worker.addEventListener('error', (event: ErrorEvent) => {
      if (slot.worker === worker) {
        slot.corrupted = true;
      }
      event.preventDefault?.();
    });
  }

  private replaceSlotWorker(slot: IsolateSlot): void {
    if (!this.#workerUrl) {
      throw new Error('Cannot spawn worker isolate without workerUrl.');
    }
    const worker = new Worker(this.#workerUrl, { type: 'module' });
    slot.worker = worker;
    slot.corrupted = false;
    this.attachWorkerErrorListener(slot, worker);
  }

  private spawnSlot(): IsolateSlot {
    if (!this.#workerUrl) {
      throw new Error('Cannot spawn worker isolate without workerUrl.');
    }
    const worker = new Worker(this.#workerUrl, { type: 'module' });
    const slot: IsolateSlot = {
      worker,
      busy: false,
      corrupted: false,
    };
    this.attachWorkerErrorListener(slot, worker);
    return slot;
  }

  initialize(): Promise<void> {
    if (this.#initialized) {
      return Promise.resolve();
    }
    if (this.usesIsolatePool && this.#slots.length === 0) {
      const spawned: IsolateSlot[] = [];
      try {
        for (let index = 0; index < this.#poolSize; index += 1) {
          spawned.push(this.spawnSlot());
        }
        this.#slots.push(...spawned);
      } catch (error) {
        for (const slot of spawned) {
          try {
            slot.worker.terminate();
          } catch {
            // Best-effort cleanup of partially spawned worker isolate.
          }
        }
        return Promise.reject(error);
      }
    }
    this.#initialized = true;
    return Promise.resolve();
  }

  private tryAcquireSlotSync(): IsolateSlot | undefined {
    for (let index = this.#slots.length - 1; index >= 0; index -= 1) {
      const slot = this.#slots[index];
      if (!slot.busy) {
        if (slot.corrupted) {
          try {
            slot.worker.terminate();
          } catch {
            // Best-effort cleanup of corrupted worker isolate.
          }
          try {
            this.replaceSlotWorker(slot);
          } catch (error) {
            this.#slots.splice(index, 1);
            if (this.#slots.length === 0) {
              while (this.#waiters.length > 0) {
                this.#waiters.shift()?.reject(error);
              }
            }
            throw error;
          }
        }
        slot.busy = true;
        return slot;
      }
    }
    return undefined;
  }

  private acquireSlot(signal?: AbortSignal): Promise<IsolateSlot> {
    signal?.throwIfAborted();
    if (this.#slots.length === 0) {
      return Promise.reject(new Error('WorkerPool has no active worker slots.'));
    }
    let immediate: IsolateSlot | undefined;
    try {
      immediate = this.tryAcquireSlotSync();
    } catch (error) {
      return Promise.reject(error);
    }
    if (immediate) {
      return Promise.resolve(immediate);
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
        slot.corrupted = true;
        return;
      }
      try {
        this.replaceSlotWorker(slot);
      } catch (error) {
        const slotIndex = this.#slots.indexOf(slot);
        if (slotIndex !== -1) {
          this.#slots.splice(slotIndex, 1);
        }
        slot.busy = false;
        slot.corrupted = true;
        if (this.#slots.length === 0) {
          while (this.#waiters.length > 0) {
            this.#waiters.shift()?.reject(error);
          }
        }
        return;
      }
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
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }

    const runWithSlot = (slot: IsolateSlot): Promise<JobResult<unknown>> => {
      if (signal?.aborted) {
        this.releaseSlot(slot, false);
        return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      }
      if (!this.#initialized) {
        this.releaseSlot(slot, false);
        return Promise.reject(new Error('WorkerPool shut down.'));
      }
      const relay = createOutboundRelay(progressSink);
      return new Promise<JobResult<unknown>>((resolve, reject) => {
        let settled = false;
        let abortRequested = false;
        let abortTimer: ReturnType<typeof setTimeout> | undefined;

        const abortOnShutdown = (reason: unknown): void => {
          finishError(reason, false);
        };
        this.#activeJobs.add(abortOnShutdown);

        const cleanup = (): void => {
          this.#activeJobs.delete(abortOnShutdown);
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
          try {
            resolve(result);
          } finally {
            this.releaseSlot(slot, replaceWorker);
          }
        };

        const finishError = (error: unknown, replaceWorker = false): void => {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            reject(error);
          } finally {
            this.releaseSlot(slot, replaceWorker);
          }
        };

        const onMessage = (event: MessageEvent<WorkerOutboundMessage>): void => {
          const outbound = event.data;
          if (!outbound || outbound.executionId !== executionId) {
            return;
          }
          if (outbound.type === 'complete' || outbound.type === 'error') {
            if (abortRequested || signal?.aborted) {
              finishError(signal?.reason ?? new DOMException('Aborted', 'AbortError'), true);
              return;
            }
            void relay.consumeOutbound(outbound).then(
              (terminal) => {
                if (abortRequested || signal?.aborted) {
                  finishError(signal?.reason ?? new DOMException('Aborted', 'AbortError'), true);
                  return;
                }
                finishSuccess(terminal!);
              },
              (err) => {
                if (abortRequested || signal?.aborted) {
                  finishError(signal?.reason ?? new DOMException('Aborted', 'AbortError'), true);
                  return;
                }
                finishError(err);
              },
            );
            return;
          }
          void relay.consumeOutbound(outbound);
        };

        const onError = (event: ErrorEvent): void => {
          event.preventDefault?.();
          slot.corrupted = true;
          finishError(
            event.error instanceof Error ? event.error : new Error(event.message || 'Worker error'),
            true,
          );
        };

        const onMessageError = (): void => {
          finishError(new Error('Failed to deserialize worker isolate message.'), true);
        };

        const onAbort = (): void => {
          abortRequested = true;
          try {
            const terminateMsg: WorkerInboundMessage = { type: 'terminate', reason: 'aborted' };
            slot.worker.postMessage(terminateMsg);
          } catch {
            // Worker already closed.
          }
          abortTimer = setTimeout(() => {
            finishError(signal?.reason ?? new DOMException('Aborted', 'AbortError'), true);
          }, this.#abortGracePeriodMs);
        };

        slot.worker.addEventListener('message', onMessage);
        slot.worker.addEventListener('error', onError);
        slot.worker.addEventListener('messageerror', onMessageError);
        if (signal) {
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
        try {
          slot.worker.postMessage(inbound);
        } catch (error) {
          finishError(error, false);
        }
      });
    };

    if (this.#slots.length === 0) {
      return Promise.reject(new Error('WorkerPool has no active worker slots.'));
    }
    let immediateSlot: IsolateSlot | undefined;
    try {
      immediateSlot = this.tryAcquireSlotSync();
    } catch (error) {
      return Promise.reject(error);
    }
    if (immediateSlot) {
      return runWithSlot(immediateSlot);
    }
    return this.acquireSlot(signal).then((slot) => runWithSlot(slot));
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
    const shutdownError = new Error('WorkerPool shut down.');
    while (this.#waiters.length > 0) {
      this.#waiters.shift()?.reject(shutdownError);
    }
    for (const abortJob of [...this.#activeJobs]) {
      abortJob(shutdownError);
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
