import { AsyncLocalStorage } from 'node:async_hooks';
import { DbError } from '@netscript/database/contracts';
import type { TursoMode, TursoSyncHandle, TursoSyncStatus } from '../domain/capabilities.ts';
import { mapTursoError, markTursoDriverError } from '../domain/errors.ts';
import type { TursoConnectionPort } from '../ports/connection.ts';

interface HttpStatusCaptureSlot {
  status?: number;
}

const httpStatusStore = new AsyncLocalStorage<HttpStatusCaptureSlot>();
let activeHttpCaptures = 0;
let baseFetch: typeof globalThis.fetch | undefined;
let wrappedFetch: typeof globalThis.fetch | undefined;

async function withCapturedHttpStatus<T>(work: () => Promise<T>): Promise<T> {
  const currentFetch = globalThis.fetch;
  if (activeHttpCaptures === 0) {
    baseFetch = currentFetch;
    wrappedFetch = async (input, init) => {
      const targetFetch = baseFetch!;
      const response = await targetFetch(input, init);
      const slot = httpStatusStore.getStore();
      if (slot && !response.ok) {
        slot.status = response.status;
      }
      return response;
    };
    globalThis.fetch = wrappedFetch;
  }
  activeHttpCaptures++;
  const slot: HttpStatusCaptureSlot = {};
  try {
    return await httpStatusStore.run(slot, work);
  } catch (error) {
    if (
      slot.status !== undefined &&
      typeof error === 'object' && error !== null &&
      Reflect.get(error, 'status') === undefined
    ) {
      try {
        Object.defineProperty(error, 'status', {
          value: slot.status,
          enumerable: false,
          configurable: true,
        });
      } catch {
        throw Object.assign(new Error('Turso HTTP error', { cause: error }), {
          status: slot.status,
        });
      }
    }
    throw error;
  } finally {
    activeHttpCaptures--;
    if (activeHttpCaptures === 0) {
      if (globalThis.fetch === wrappedFetch && baseFetch !== undefined) {
        globalThis.fetch = baseFetch;
      }
      baseFetch = undefined;
      wrappedFetch = undefined;
    }
  }
}

function normalizeParam(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function normalizeParams(params: readonly unknown[]): unknown[] {
  return params.map(normalizeParam);
}

interface RawTursoBackend {
  readonly mode: TursoMode;
  readonly sync?: TursoSyncHandle;
  all(sqlText: string, params: unknown[], rowMode: 'array' | 'object'): Promise<unknown[]>;
  get(
    sqlText: string,
    params: unknown[],
    rowMode: 'array' | 'object',
  ): Promise<unknown | undefined>;
  run(sqlText: string, params: unknown[]): Promise<unknown>;
  exec(sqlText: string): Promise<void>;
  close(): Promise<void>;
}

async function ensureParentDir(location: string): Promise<void> {
  if (location === ':memory:' || location.startsWith('file:')) return;
  const slash = Math.max(location.lastIndexOf('/'), location.lastIndexOf('\\'));
  if (slash <= 0) return;
  const dir = location.slice(0, slash);
  if (!dir || dir === '.' || /^[a-zA-Z]:$/.test(dir)) return;
  try {
    await Deno.mkdir(dir, { recursive: true });
  } catch {
    // Let the underlying Turso open surface missing-directory or permission errors.
  }
}

function raceWithAbort<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
  target: string,
): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) {
    work.catch(() => {});
    return Promise.reject(new DbError('db.connection.timeout', { target }));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new DbError('db.connection.timeout', { target }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

async function openLocalBackend(config: {
  readonly target: string;
  readonly location: string;
  readonly busyTimeoutMs?: number;
  readonly multiprocessWal?: boolean;
}): Promise<RawTursoBackend> {
  await ensureParentDir(config.location);
  const mod = await import('@tursodatabase/database');
  const isMemory = config.location === ':memory:';
  const opts: Parameters<typeof mod.connect>[1] = !isMemory && config.multiprocessWal !== false
    ? { experimental: ['multiprocess_wal'] }
    : undefined;
  const busyMs = Math.max(0, Math.floor(config.busyTimeoutMs ?? 5000));
  const deadline = Date.now() + Math.min(Math.max(busyMs, 250), 5000);
  let db!: Awaited<ReturnType<typeof mod.connect>>;
  for (let attempt = 0;; attempt++) {
    let opened: Awaited<ReturnType<typeof mod.connect>> | undefined;
    try {
      opened = await mod.connect(config.location, opts);
      await opened.exec(`PRAGMA busy_timeout = ${busyMs}`);
      await opened.exec('PRAGMA foreign_keys = ON');
      db = opened;
      break;
    } catch (error) {
      if (opened) await opened.close().catch(() => {});
      const msg = error instanceof Error ? error.message : String(error);
      if (!/busy|lock|wal|in use|temporarily unavailable/i.test(msg) || Date.now() >= deadline) {
        throw error;
      }
      await new Promise((r) => setTimeout(r, Math.min(25 * (attempt + 1), 150)));
    }
  }
  return {
    mode: 'Local',
    async all(sqlText, params, rowMode) {
      const stmt = await db.prepare(sqlText);
      if (rowMode === 'array') stmt.raw(true);
      return await stmt.all(...params);
    },
    async get(sqlText, params, rowMode) {
      const stmt = await db.prepare(sqlText);
      if (rowMode === 'array') stmt.raw(true);
      return await stmt.get(...params);
    },
    async run(sqlText, params) {
      const stmt = await db.prepare(sqlText);
      return await stmt.run(...params);
    },
    async exec(sqlText) {
      await db.exec(sqlText);
    },
    async close() {
      await db.close();
    },
  };
}

async function openSyncBackend(config: {
  readonly target: string;
  readonly location: string;
  readonly remoteUrl: string;
  readonly authToken?: string;
  readonly pullOnConnect?: boolean;
}): Promise<RawTursoBackend> {
  await ensureParentDir(config.location);
  const mod = await import('@tursodatabase/sync');
  const db = await mod.connect({
    path: config.location,
    url: config.remoteUrl,
    ...(config.authToken ? { authToken: config.authToken } : {}),
  });
  await db.exec('PRAGMA foreign_keys = ON');
  if (config.pullOnConnect) {
    await db.pull();
  }
  const sync: TursoSyncHandle = Object.freeze({
    async pull(): Promise<boolean> {
      try {
        return await db.pull();
      } catch (error) {
        throw mapTursoError(error, { target: config.target });
      }
    },
    async push(): Promise<void> {
      try {
        await db.push();
      } catch (error) {
        throw mapTursoError(error, { target: config.target });
      }
    },
    async status(): Promise<TursoSyncStatus> {
      try {
        const raw = await db.stats() as {
          cdcOperations?: number;
          mainWalSize?: number;
          revertWalSize?: number;
          revision?: string | null;
        };
        return Object.freeze({
          mode: 'Sync' as const,
          pendingOperations: Number(raw.cdcOperations ?? 0),
          mainWalSize: Number(raw.mainWalSize ?? 0),
          revertWalSize: Number(raw.revertWalSize ?? 0),
          lastRevision: raw.revision ?? null,
        });
      } catch (error) {
        throw mapTursoError(error, { target: config.target });
      }
    },
  });
  return {
    mode: 'Sync',
    sync,
    async all(sqlText, params, rowMode) {
      const stmt = await db.prepare(sqlText);
      if (rowMode === 'array' && typeof stmt.raw === 'function') stmt.raw(true);
      return await stmt.all(...params);
    },
    async get(sqlText, params, rowMode) {
      const stmt = await db.prepare(sqlText);
      if (rowMode === 'array' && typeof stmt.raw === 'function') stmt.raw(true);
      return await stmt.get(...params);
    },
    async run(sqlText, params) {
      const stmt = await db.prepare(sqlText);
      return await stmt.run(...params);
    },
    async exec(sqlText) {
      await db.exec(sqlText);
    },
    async close() {
      await db.close();
    },
  };
}

async function openExternalBackend(config: {
  readonly target: string;
  readonly location: string;
  readonly authToken?: string;
}): Promise<RawTursoBackend> {
  const mod = await import('@tursodatabase/serverless');
  const conn = mod.connect({
    url: config.location,
    ...(config.authToken ? { authToken: config.authToken } : {}),
  });
  return {
    mode: 'External',
    all(sqlText, params, rowMode) {
      return withCapturedHttpStatus(async () => {
        const stmt = await conn.prepare(sqlText);
        if (rowMode === 'array') stmt.raw(true);
        return await stmt.all(params);
      });
    },
    get(sqlText, params, rowMode) {
      return withCapturedHttpStatus(async () => {
        const stmt = await conn.prepare(sqlText);
        if (rowMode === 'array') stmt.raw(true);
        return await stmt.get(params);
      });
    },
    run(sqlText, params) {
      return withCapturedHttpStatus(async () => {
        const stmt = await conn.prepare(sqlText);
        return await stmt.run(params);
      });
    },
    exec(sqlText) {
      return withCapturedHttpStatus(() => conn.exec(sqlText));
    },
    async close() {
      await conn.close();
    },
  };
}

/**
 * Lazily load ONLY the Turso driver matching `config.mode` (`Local`, `Sync`, or zero-FFI
 * `External`) and wrap it in a FIFO async serialization queue.
 */
export async function openTursoConnection(config: {
  readonly target: string;
  readonly mode: TursoMode;
  readonly location: string;
  readonly remoteUrl?: string;
  readonly authToken?: string;
  readonly pullOnConnect?: boolean;
  readonly busyTimeoutMs?: number;
  readonly multiprocessWal?: boolean;
}): Promise<TursoConnectionPort> {
  let backend: RawTursoBackend;
  try {
    if (config.mode === 'External') {
      backend = await openExternalBackend(config);
    } else if (config.mode === 'Sync') {
      if (!config.remoteUrl) {
        throw new DbError('db.connection.unavailable', { target: config.target });
      }
      backend = await openSyncBackend({
        target: config.target,
        location: config.location,
        remoteUrl: config.remoteUrl,
        authToken: config.authToken,
        pullOnConnect: config.pullOnConnect,
      });
    } else {
      backend = await openLocalBackend(config);
    }
  } catch (error) {
    throw mapTursoError(error, { target: config.target });
  }

  let closed = false;
  let inTransaction = false;
  let queue: Promise<void> = Promise.resolve();
  const rawConnection = Object.freeze({ target: config.target, mode: config.mode });

  function assertOpen(): void {
    if (closed) {
      throw new DbError('db.connection.unavailable', { target: config.target });
    }
  }

  function enqueue<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new DbError('db.connection.timeout', { target: config.target }));
    }
    const previous = queue;
    let release!: () => void;
    queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = previous.then(async () => {
      try {
        if (signal?.aborted) {
          throw new DbError('db.connection.timeout', { target: config.target });
        }
        return await raceWithAbort(work(), signal, config.target);
      } finally {
        release();
      }
    });
    return raceWithAbort(run, signal, config.target);
  }

  async function runMapped<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    assertOpen();
    try {
      return await raceWithAbort(work(), signal, config.target);
    } catch (error) {
      markTursoDriverError(error);
      throw mapTursoError(error, { target: config.target });
    }
  }

  const exclusiveView: TursoConnectionPort = {
    mode: backend.mode,
    rawConnection,
    sync: backend.sync,
    get closed() {
      return closed;
    },
    get inTransaction() {
      return inTransaction;
    },
    set inTransaction(value: boolean) {
      inTransaction = value;
    },
    all(sqlText, params, rowMode = 'array', signal) {
      return runMapped(() => backend.all(sqlText, normalizeParams(params), rowMode), signal);
    },
    get(sqlText, params, rowMode = 'array', signal) {
      return runMapped(() => backend.get(sqlText, normalizeParams(params), rowMode), signal);
    },
    run(sqlText, params, signal) {
      return runMapped(() => backend.run(sqlText, normalizeParams(params)), signal);
    },
    exec(sqlText, signal) {
      return runMapped(() => backend.exec(sqlText), signal);
    },
    withExclusive<T>(
      work: (exclusive: TursoConnectionPort) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      return raceWithAbort(work(exclusiveView), signal, config.target);
    },
    async close() {
      if (!closed) {
        closed = true;
        inTransaction = false;
        try {
          await backend.close();
        } catch {
          // Idempotent close.
        }
      }
    },
  };

  const serializedSync: TursoSyncHandle | undefined = backend.sync
    ? Object.freeze({
      pull: () => enqueue(() => backend.sync!.pull()),
      push: () => enqueue(() => backend.sync!.push()),
      status: () => enqueue(() => backend.sync!.status()),
    })
    : undefined;

  return {
    mode: backend.mode,
    rawConnection,
    sync: serializedSync,
    get closed() {
      return closed;
    },
    get inTransaction() {
      return inTransaction;
    },
    set inTransaction(value: boolean) {
      inTransaction = value;
    },
    all(sqlText, params, rowMode = 'array', signal) {
      return enqueue(
        () => runMapped(() => backend.all(sqlText, normalizeParams(params), rowMode), signal),
        signal,
      );
    },
    get(sqlText, params, rowMode = 'array', signal) {
      return enqueue(
        () => runMapped(() => backend.get(sqlText, normalizeParams(params), rowMode), signal),
        signal,
      );
    },
    run(sqlText, params, signal) {
      return enqueue(
        () => runMapped(() => backend.run(sqlText, normalizeParams(params)), signal),
        signal,
      );
    },
    exec(sqlText, signal) {
      return enqueue(() => runMapped(() => backend.exec(sqlText), signal), signal);
    },
    withExclusive<T>(
      work: (exclusive: TursoConnectionPort) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      return enqueue(() => work(exclusiveView), signal);
    },
    close() {
      return enqueue(() => exclusiveView.close());
    },
  };
}
