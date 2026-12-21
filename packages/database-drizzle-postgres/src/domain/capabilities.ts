import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { DbError } from '@netscript/database/contracts';
import { targetIdentifier } from './identifiers.ts';

/** Verified runtime capabilities of the pure-TS PostgreSQL 18 Drizzle adapter. */
export const postgresCapabilities: {
  readonly dialect: 'postgres';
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
  dialect: 'postgres' as const,
  schemas: true,
  rls: true,
  cdc: true,
  batchSingleRtt: true,
  pipeline: true,
  parallel: true,
  returning: true,
  skipLocked: true,
  effectDriver: true,
  embeddedSync: false,
});

/**
 * Resolve a PostgreSQL target connection string from Aspire's `ConnectionStrings__<target>`
 * environment variable and normalize ADO.NET key/value syntax without echoing credentials.
 *
 * @param target Configured Aspire database resource name.
 * @returns A lazy connection resolver compatible with `postgres({ connection })`.
 * @example
 * ```ts
 * import { fromAspire, postgres } from '@netscript/database-drizzle-postgres';
 * const target = postgres({ connection: fromAspire('main') });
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
    try {
      return normalizePostgresConnectionString(raw.trim());
    } catch {
      throw new DbError('db.connection.unavailable', { target: safeTarget });
    }
  };
}

/** Normalize an explicit PostgreSQL URI or ADO.NET string without leaking credentials on failure. */
export function resolvePostgresConnection(
  source: string | (() => string),
  target?: string,
): string {
  try {
    const raw = typeof source === 'function' ? source() : source;
    if (typeof raw !== 'string' || !raw.trim()) {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    return normalizePostgresConnectionString(raw.trim());
  } catch (error) {
    if (error instanceof DbError) throw error;
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
}
