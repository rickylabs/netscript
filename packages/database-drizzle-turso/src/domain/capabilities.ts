import { DbError } from '@netscript/database/contracts';
import { targetIdentifier } from './identifiers.ts';

/** Supported Turso runtime topology modes. */
export type TursoMode = 'Local' | 'Sync' | 'External';

/** Explicit synchronization policy for Turso `Mode: 'Sync'` targets. */
export interface TursoSyncPolicy {
  /** Remote sync server or Turso Cloud URL (`http://`, `https://`, or `libsql://`). */
  readonly remoteUrl: string | (() => string);
  /** Optional auth token or lazy resolver for the remote primary. */
  readonly authToken?: string | (() => string | undefined);
  /** Optional startup pull toggle. Defaults to `false` (explicit pull/push). */
  readonly pullOnConnect?: boolean;
}

/** Snapshot of local replica sync state returned by `TursoSyncHandle.status()`. */
export interface TursoSyncStatus {
  /** Whether the target operates in Sync mode. */
  readonly mode: 'Sync';
  /** Number of local write operations pending push to the remote primary. */
  readonly pendingOperations: number;
  /** Size of the local WAL file in bytes. */
  readonly mainWalSize: number;
  /** Size of the revert WAL file in bytes. */
  readonly revertWalSize: number;
  /** Highest known revision token reported by the sync engine, or `null`. */
  readonly lastRevision: string | null;
}

/** Explicit sync lifecycle controller exposed on `Sync`-mode database handles. */
export interface TursoSyncHandle {
  /** Pull committed remote changes into the local replica. Returns `true` when updates were applied. */
  pull(): Promise<boolean>;
  /** Push pending local writes to the remote primary. */
  push(): Promise<void>;
  /** Inspect pending operation counts and revision metadata without mutating state. */
  status(): Promise<TursoSyncStatus>;
}

/** Verified runtime capabilities of the Turso Drizzle adapter. */
export const tursoCapabilities: {
  readonly dialect: 'turso';
  readonly schemas: boolean;
  readonly rls: boolean;
  readonly cdc: boolean;
  readonly batchSingleRtt: boolean;
  readonly pipeline: boolean;
  readonly parallel: boolean;
  readonly returning: boolean;
  readonly skipLocked: boolean;
  readonly effectDriver: boolean;
  readonly embeddedSync: boolean;
} = Object.freeze({
  dialect: 'turso' as const,
  schemas: false,
  rls: false,
  cdc: false,
  batchSingleRtt: false,
  pipeline: false,
  parallel: false,
  returning: true,
  skipLocked: false,
  effectDriver: false,
  embeddedSync: true,
});

/** Refuse unsupported WASM Turso drivers or URIs fail-closed. */
export function assertNotWasmDriver(
  driver: string | undefined,
  location: string | undefined,
  target?: string,
): void {
  if (
    (driver !== undefined && /wasm/i.test(driver)) ||
    (location !== undefined && /^wasm:/i.test(location.trim()))
  ) {
    throw new DbError('db.capability.unsupported', target ? { target } : undefined);
  }
}

/** Normalize a local SQLite/Turso file path or `:memory:` location. */
export function normalizeTursoLocalPath(raw: string, target?: string): string {
  const trimmed = raw.trim();
  assertNotWasmDriver(undefined, trimmed, target);
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
  if (trimmed === ':memory:' || trimmed === 'file::memory:') return ':memory:';
  const adoMatch = trimmed.match(/^(?:data\s+source|filename)\s*=\s*([^;]+)/i);
  const candidate = adoMatch ? adoMatch[1]!.trim() : trimmed;
  if (candidate === ':memory:') return ':memory:';
  if (candidate.startsWith('file:')) {
    const rest = candidate.slice('file:'.length);
    if (!rest) throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    if (rest.startsWith('//')) {
      try {
        return decodeURIComponent(new URL(candidate).pathname);
      } catch {
        throw new DbError('db.connection.unavailable', target ? { target } : undefined);
      }
    }
    return rest.split('?')[0]!;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^[a-z]:[\\/]/i.test(candidate)) {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
  return candidate;
}

/** Normalize a remote Turso/libSQL HTTP, HTTPS, WS, WSS, or libsql URL. */
export function normalizeTursoRemoteUrl(raw: string, target?: string): string {
  const trimmed = raw.trim();
  assertNotWasmDriver(undefined, trimmed, target);
  if (!trimmed || /[\s\r\n\0]/.test(trimmed)) {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
  const parsed = URL.parse(trimmed);
  if (
    !parsed || !['libsql:', 'https:', 'http:', 'wss:', 'ws:'].includes(parsed.protocol) ||
    !parsed.hostname
  ) {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
  return trimmed;
}

/**
 * Resolve a Turso target connection string from Aspire's `ConnectionStrings__<target>`
 * environment variable without echoing credentials or paths on failure.
 *
 * @param target Configured Aspire database resource name.
 * @returns A lazy connection resolver compatible with `turso({ connection })`.
 * @example
 * ```ts
 * import { fromAspire, turso } from '@netscript/database-drizzle-turso';
 * const target = turso({ mode: 'External', connection: fromAspire('main') });
 * ```
 */
export function fromAspire(target: string): () => string {
  const safeTarget = targetIdentifier(target);
  const envKey = `ConnectionStrings__${safeTarget}`;
  return () => {
    const raw = Deno.env.get(envKey);
    if (!raw || !raw.trim()) {
      throw new DbError('db.connection.unavailable', { target: safeTarget });
    }
    return raw.trim();
  };
}

/** Resolve a lazy or eager string without leaking secrets on failure. */
export function resolveRequiredString(
  source: string | (() => string),
  target?: string,
): string {
  try {
    const value = typeof source === 'function' ? source() : source;
    if (typeof value !== 'string' || !value.trim()) {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    return value.trim();
  } catch (error) {
    if (error instanceof DbError) throw error;
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
}

/** Resolve an optional auth token without leaking secrets on failure. */
export function resolveOptionalToken(
  source: string | (() => string | undefined) | undefined,
): string | undefined {
  if (source === undefined) return undefined;
  const value = typeof source === 'function' ? source() : source;
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
