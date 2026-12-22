import { DbError } from '@netscript/database/contracts';
import type { TursoMode, TursoSyncHandle, TursoSyncStatus } from '../domain/capabilities.ts';
import { mapTursoError } from '../domain/errors.ts';
import type { TursoConnectionPort } from '../ports/connection.ts';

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

async function openLocalBackend(config: {
  readonly target: string;
  readonly location: string;
  readonly busyTimeoutMs?: number;
  readonly multiprocessWal?: boolean;
}): Promise<RawTursoBackend> {
  const mod = await import('@tursodatabase/database');
  const isMemory = config.location === ':memory:';
  const opts = !isMemory && config.multiprocessWal !== false
    ? { experimental: ['multiprocess_wal'] as string[] }
    : undefined;
  // deno-lint-ignore no-explicit-any
  const db = await mod.connect(config.location, opts as any);
  const busyMs = Math.max(0, Math.floor(config.busyTimeoutMs ?? 5000));
  await db.exec(`PRAGMA busy_timeout = ${busyMs}`);
  await db.exec('PRAGMA foreign_keys = ON');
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
    async all(sqlText, params, rowMode) {
      const stmt = await conn.prepare(sqlText);
      if (rowMode === 'array') stmt.raw(true);
      return await stmt.all(params);
    },
    async get(sqlText, params, rowMode) {
      const stmt = await conn.prepare(sqlText);
      if (rowMode === 'array') stmt.raw(true);
      return await stmt.get(params);
    },
    async run(sqlText, params) {
      const stmt = await conn.prepare(sqlText);
      return await stmt.run(params);
    },
    async exec(sqlText) {
      await conn.exec(sqlText);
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
    return previous.then(async () => {
      try {
        if (signal?.aborted) {
          throw new DbError('db.connection.timeout', { target: config.target });
        }
        return await work();
      } finally {
        release();
      }
    });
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
    all(sqlText, params, rowMode = 'array') {
      assertOpen();
      return backend.all(sqlText, normalizeParams(params), rowMode);
    },
    get(sqlText, params, rowMode = 'array') {
      assertOpen();
      return backend.get(sqlText, normalizeParams(params), rowMode);
    },
    run(sqlText, params) {
      assertOpen();
      return backend.run(sqlText, normalizeParams(params));
    },
    exec(sqlText) {
      assertOpen();
      return backend.exec(sqlText);
    },
    withExclusive<T>(work: (exclusive: TursoConnectionPort) => Promise<T>): Promise<T> {
      return work(exclusiveView);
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
    all(sqlText, params, rowMode = 'array') {
      return enqueue(() => {
        assertOpen();
        return backend.all(sqlText, normalizeParams(params), rowMode);
      });
    },
    get(sqlText, params, rowMode = 'array') {
      return enqueue(() => {
        assertOpen();
        return backend.get(sqlText, normalizeParams(params), rowMode);
      });
    },
    run(sqlText, params) {
      return enqueue(() => {
        assertOpen();
        return backend.run(sqlText, normalizeParams(params));
      });
    },
    exec(sqlText) {
      return enqueue(() => {
        assertOpen();
        return backend.exec(sqlText);
      });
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
