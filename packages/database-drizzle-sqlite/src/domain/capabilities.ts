import { DbError } from '@netscript/database/contracts';
import { targetIdentifier } from './identifiers.ts';

/** Verified runtime capabilities of the zero-FFI `node:sqlite` Drizzle adapter. */
export const sqliteCapabilities: {
  readonly dialect: 'sqlite';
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
  dialect: 'sqlite' as const,
  schemas: false,
  rls: false,
  cdc: false,
  batchSingleRtt: false,
  pipeline: false,
  parallel: false,
  returning: true,
  skipLocked: false,
  effectDriver: false,
  embeddedSync: false,
});

/** Normalize a SQLite file path, `:memory:`, or `file:` URL into a `node:sqlite` location. */
export function normalizeSqliteLocation(raw: string, target?: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
  if (trimmed === ':memory:' || trimmed === 'file::memory:') return ':memory:';
  // Accept Aspire ADO.NET Data Source=... format as well as file: URLs and raw paths.
  const adoMatch = trimmed.match(/^(?:data\s+source|filename)\s*=\s*([^;]+)/i);
  const candidate = adoMatch ? adoMatch[1]!.trim() : trimmed;
  if (candidate === ':memory:') return ':memory:';
  if (candidate.startsWith('file:')) {
    const rest = candidate.slice('file:'.length);
    if (!rest) {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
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

/**
 * Resolve a SQLite target location from Aspire's `ConnectionStrings__<target>`
 * environment variable without echoing filesystem paths on failure.
 *
 * @param target Configured Aspire database resource name.
 * @returns A lazy location resolver compatible with `sqlite({ connection })`.
 * @example
 * ```ts
 * import { fromAspire, sqlite } from '@netscript/database-drizzle-sqlite';
 * const target = sqlite({ connection: fromAspire('main') });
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
    return normalizeSqliteLocation(raw, safeTarget);
  };
}

/** Resolve an explicit SQLite path, `file:` URL, or lazy resolver. */
export function resolveSqliteLocation(
  source: string | (() => string),
  target?: string,
): string {
  try {
    const raw = typeof source === 'function' ? source() : source;
    if (typeof raw !== 'string') {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    return normalizeSqliteLocation(raw, target);
  } catch (error) {
    if (error instanceof DbError) throw error;
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
}
