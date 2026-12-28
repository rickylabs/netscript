import { DbError } from '@netscript/database/contracts';
import type { CommitResult } from '@netscript/database/driver';
import type { TursoMode, TursoSyncHandle, TursoSyncStatus } from '../domain/capabilities.ts';
import { createTursoErrors, isTursoRefusal, type TursoErrors } from '../domain/errors.ts';
import type { TursoCallOptions, TursoConnectionPort } from '../ports/connection.ts';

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

/** Wait for `work` until `signal` aborts, then reject with the reason of the signal. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    work.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

function connectionClosed(): Error {
  return Object.assign(new Error('The database is closed.'), { code: 'STREAM_CLOSED' });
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
}, errors: TursoErrors): Promise<RawTursoBackend> {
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
        throw errors.translate(error, { phase: 'query' });
      }
    },
    async push(): Promise<void> {
      try {
        await db.push();
      } catch (error) {
        throw errors.translate(error, { phase: 'query' });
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
        throw errors.translate(error, { phase: 'query' });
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
  readonly errors?: TursoErrors;
}): Promise<TursoConnectionPort> {
  const errors = config.errors ?? createTursoErrors(config.target, config.mode);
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
      }, errors);
    } else {
      backend = await openLocalBackend(config);
    }
  } catch (error) {
    throw errors.translate(error, { phase: 'acquire' });
  }

  let closed = false;
  let inTransaction = false;
  let queue: Promise<void> = Promise.resolve();
  const rawConnection = Object.freeze({ target: config.target, mode: config.mode });

  /** The one place where an error of a statement gets its translation. */
  async function send<T>(work: () => Promise<T>, options: TursoCallOptions = {}): Promise<T> {
    const { signal, space, phase = 'query' } = options;
    try {
      signal?.throwIfAborted();
      if (closed) throw connectionClosed();
      return await untilAborted(work(), signal);
    } catch (error) {
      throw errors.translate(error, { phase, space, signal });
    }
  }

  async function commit(site: Omit<TursoCallOptions, 'phase'> = {}): Promise<CommitResult> {
    const { signal } = site;
    if (closed || signal?.aborted) {
      const reason = signal?.aborted ? signal.reason : connectionClosed();
      return errors.commitFailed('not_sent', reason, site);
    }
    try {
      // The engine in this process always answers. A remote answer can stay out for long.
      await untilAborted(backend.exec('COMMIT'), backend.mode === 'External' ? signal : undefined);
      return { outcome: 'committed' };
    } catch (error) {
      const refused = isTursoRefusal(error, backend.mode);
      // The engine confirms a rollback only while the transaction is still open.
      const undone = refused && await backend.exec('ROLLBACK').then(() => true, () => false);
      return errors.commitFailed(undone ? 'refused' : 'unknown', error, site);
    } finally {
      inTransaction = false;
    }
  }

  /** Wait for the connection. The next caller gets it when `work` has ended. */
  async function alone<T>(work: () => Promise<T>, options: TursoCallOptions = {}): Promise<T> {
    const previous = queue;
    const { promise, resolve: release } = Promise.withResolvers<void>();
    queue = previous.then(() => promise);
    try {
      await untilAborted(previous, options.signal);
    } catch (error) {
      release();
      const { signal, space } = options;
      throw errors.translate(error, { phase: 'acquire', space, signal });
    }
    try {
      return await work();
    } finally {
      release();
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
    all: (sqlText, params, rowMode = 'array', options) =>
      send(() => backend.all(sqlText, normalizeParams(params), rowMode), options),
    get: (sqlText, params, rowMode = 'array', options) =>
      send(() => backend.get(sqlText, normalizeParams(params), rowMode), options),
    run: (sqlText, params, options) =>
      send(() => backend.run(sqlText, normalizeParams(params)), options),
    exec: (sqlText, options) => send(() => backend.exec(sqlText), options),
    commit,
    withExclusive: (work) => work(exclusiveView),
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
      pull: () => alone(() => backend.sync!.pull()),
      push: () => alone(() => backend.sync!.push()),
      status: () => alone(() => backend.sync!.status()),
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
    all: (sqlText, params, rowMode, options) =>
      alone(() => exclusiveView.all(sqlText, params, rowMode, options), options),
    get: (sqlText, params, rowMode, options) =>
      alone(() => exclusiveView.get(sqlText, params, rowMode, options), options),
    run: (sqlText, params, options) =>
      alone(() => exclusiveView.run(sqlText, params, options), options),
    exec: (sqlText, options) => alone(() => exclusiveView.exec(sqlText, options), options),
    commit: (options) => alone(() => commit(options)),
    withExclusive: (work, options) => alone(() => work(exclusiveView), options),
    close: () => alone(() => exclusiveView.close()),
  };
}
