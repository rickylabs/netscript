/** Supervision of the sibling Web Workers owned by a service listener. @module */

const SUPERVISED = '#netscript-cluster-v1';
const WORKER_NAME = 'netscript:cluster:';
const STARTUP_MS = 10_000;
const PROBE_INTERVAL_MS = 1_000;
const PROBE_TIMEOUT_MS = 3_000;

interface ClusterReply {
  readonly type?: unknown;
  readonly workerIndex?: unknown;
  readonly probe?: unknown;
}

type Phase = 'starting' | 'running' | 'draining' | 'stopped';

/** One primary owns all siblings. A failed sibling takes the entire group out of service. */
export class ClusterListeners {
  readonly #workers = new Map<number, Worker>();
  readonly #ready = Promise.withResolvers<void>();
  readonly #drained = Promise.withResolvers<void>();
  readonly #gate?: Int32Array;
  readonly workerUrl: string | URL;
  readonly #count: number;
  readonly #onFailure: (workerIndex: number, error: Error) => void;
  #phase: Phase = 'starting';
  #pending = new Set<number>();
  #probe = 0;
  #timer?: ReturnType<typeof setTimeout>;

  constructor(
    workerUrl: string | URL,
    count: number,
    onFailure: (workerIndex: number, error: Error) => void,
  ) {
    const name: unknown = Reflect.get(globalThis, 'name');
    if (
      'WorkerGlobalScope' in globalThis && typeof name === 'string' && name.startsWith(WORKER_NAME)
    ) {
      throw new Error(
        '[netscript.service] A cluster sibling cannot spawn siblings. Omit cluster.workerUrl in the worker.',
      );
    }
    const url = String(workerUrl);
    const fragment = url.indexOf('#');
    if (fragment >= 0 && url.slice(fragment) === SUPERVISED) {
      this.#gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
      this.workerUrl = url.slice(0, fragment);
    } else {
      this.workerUrl = workerUrl;
    }
    this.#count = count;
    this.#onFailure = onFailure;
  }

  get accepting(): boolean {
    return this.#phase === 'running';
  }

  start({ hostname, port }: Deno.NetAddr): Promise<void> {
    for (let workerIndex = 1; workerIndex < this.#count; workerIndex++) {
      try {
        // The compiler recognizes .workerUrl forwarding without requiring
        // a dynamic worker declaration on every service that imports us.
        const worker = new Worker(this.workerUrl, {
          type: 'module',
          name: WORKER_NAME + workerIndex,
        });
        this.#workers.set(workerIndex, worker);
        worker.addEventListener('error', (event) => {
          event.preventDefault();
          this.#fail(workerIndex, event.message || 'worker error');
        });
        worker.addEventListener('messageerror', () => {
          this.#fail(workerIndex, 'unreadable message');
        });
        worker.addEventListener('message', (event: MessageEvent<ClusterReply>) => {
          this.#receive(workerIndex, event.data);
        });
        if (this.#gate) this.#pending.add(workerIndex);
        worker.postMessage({
          type: 'netscript:cluster:listen',
          workerIndex,
          workers: this.#count,
          hostname,
          port,
          reusePort: true,
          ...(this.#gate ? { accepting: this.#gate } : {}),
        });
      } catch (error) {
        this.#fail(workerIndex, String(error));
        return this.#ready.promise;
      }
    }
    if (this.#gate) {
      this.#deadline(STARTUP_MS, 'startup timed out waiting for netscript:cluster:ready');
    } else {
      // Existing modules only implement listen and shutdown.
      this.#phase = 'running';
      this.#ready.resolve();
    }
    return this.#ready.promise;
  }

  #receive(index: number, reply: ClusterReply): void {
    if (this.#phase === 'draining') {
      if (reply?.type === 'netscript:cluster:shutdown-complete') this.#finish(index);
      return;
    }
    if (!this.#gate || this.#phase === 'stopped') return;
    if (reply?.type === 'netscript:cluster:shutdown-complete') {
      this.#fail(index, 'unexpected shutdown');
      return;
    }
    if (this.#probe === 0) {
      if (reply?.type !== 'netscript:cluster:ready') return;
    } else if (reply?.type !== 'netscript:cluster:pong' || reply.probe !== this.#probe) {
      return;
    }
    if (reply.workerIndex !== index) {
      this.#fail(index, 'workerIndex mismatch in cluster reply');
      return;
    }
    if (!this.#pending.delete(index) || this.#pending.size) return;
    clearTimeout(this.#timer);
    if (this.#probe === 0) {
      // Recheck even the first worker to bind before opening the common gate.
      this.#ping();
      return;
    }
    if (this.#phase === 'starting') {
      this.#phase = 'running';
      Atomics.store(this.#gate, 0, 1);
      this.#ready.resolve();
    }
    this.#timer = setTimeout(() => this.#ping(), PROBE_INTERVAL_MS);
  }

  #ping(): void {
    this.#probe++;
    this.#pending = new Set(this.#workers.keys());
    this.#deadline(PROBE_TIMEOUT_MS, 'liveness timeout waiting for netscript:cluster:pong');
    for (const [workerIndex, worker] of this.#workers) {
      try {
        worker.postMessage({ type: 'netscript:cluster:ping', workerIndex, probe: this.#probe });
      } catch (error) {
        this.#fail(workerIndex, String(error));
        return;
      }
    }
  }

  #deadline(ms: number, reason: string): void {
    this.#timer = setTimeout(() => {
      const missing = this.#pending.values().next();
      if (!missing.done) this.#fail(missing.value, reason);
    }, ms);
  }

  #fail(index: number, reason: string): void {
    if (this.#phase === 'stopped') return;
    if (this.#phase === 'draining') {
      this.#finish(index);
      return;
    }
    const error = new Error(
      `[netscript.service] Cluster worker ${index} failed while ${this.#phase}: ${reason}. ` +
        'Check cluster.workerUrl, worker inclusion, --unstable-net and the listener protocol.',
    );
    if (this.#phase === 'starting') {
      this.terminate();
      this.#ready.reject(error);
      return;
    }
    this.#closeGate();
    this.#finish(index);
    this.#onFailure(index, error);
  }

  #closeGate(): void {
    if (this.#gate) Atomics.store(this.#gate, 0, 0);
    clearTimeout(this.#timer);
    this.#phase = 'draining';
  }

  drain(timeoutMs: number): Promise<void> {
    if (this.#phase === 'stopped') return this.#drained.promise;
    if (this.#phase === 'starting') {
      this.#ready.reject(new Error('[netscript.service] Cluster shutdown during worker startup.'));
    }
    this.#closeGate();
    for (const [index, worker] of this.#workers) {
      try {
        worker.postMessage({ type: 'netscript:cluster:shutdown', drainTimeoutMs: timeoutMs });
      } catch {
        this.#finish(index);
      }
    }
    if (!this.#workers.size || timeoutMs === 0) this.terminate();
    else this.#timer = setTimeout(() => this.terminate(), timeoutMs);
    return this.#drained.promise;
  }

  #finish(index: number): void {
    const worker = this.#workers.get(index);
    if (!worker) return;
    this.#workers.delete(index);
    try {
      worker.terminate();
    } catch {
      // A worker that closed itself may already be gone.
    }
    if (!this.#workers.size && this.#phase === 'draining') {
      clearTimeout(this.#timer);
      this.#phase = 'stopped';
      this.#drained.resolve();
    }
  }

  terminate(): void {
    this.#closeGate();
    for (const index of this.#workers.keys()) this.#finish(index);
    this.#phase = 'stopped';
    this.#drained.resolve();
  }
}
