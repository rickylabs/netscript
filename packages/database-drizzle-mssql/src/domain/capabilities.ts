import {
  type MssqlConnectionSettings,
  normalizeMssqlConnectionString,
} from '@netscript/database/connection-strings/mssql';
import { DbError } from '@netscript/database/contracts';
import { targetIdentifier } from './identifiers.ts';

/** Verified runtime capabilities of the SQL Server 2022+ Drizzle adapter. */
export const mssqlCapabilities: {
  readonly dialect: 'mssql';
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
  dialect: 'mssql' as const,
  schemas: true,
  rls: false,
  cdc: false,
  batchSingleRtt: false,
  pipeline: false,
  parallel: false,
  returning: false,
  skipLocked: true,
  effectDriver: false,
  embeddedSync: false,
});

function parseBoolParam(value: string | null, fallback: boolean): boolean {
  if (value === null) return fallback;
  const lower = value.toLowerCase();
  if (lower === 'true' || lower === 'yes' || lower === '1') return true;
  if (lower === 'false' || lower === 'no' || lower === '0') return false;
  throw new TypeError('Invalid boolean parameter.');
}

/** Parse either an Aspire ADO.NET connection string or `mssql://` / `sqlserver://` URI. */
export function parseMssqlConnection(raw: string, target?: string): MssqlConnectionSettings {
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
  const parsed = URL.parse(trimmed);
  if (parsed && ['mssql:', 'sqlserver:'].includes(parsed.protocol)) {
    if (!parsed.hostname) {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    const portNum = parsed.port ? Number(parsed.port) : 1433;
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'master';
    try {
      const encrypt = parseBoolParam(parsed.searchParams.get('encrypt'), true);
      const trustServerCertificate = parseBoolParam(
        parsed.searchParams.get('trustServerCertificate') ??
          parsed.searchParams.get('TrustServerCertificate'),
        false,
      );
      return {
        server: parsed.hostname,
        port: portNum,
        database,
        user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password),
        options: { encrypt, trustServerCertificate },
      };
    } catch {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
  }
  try {
    return normalizeMssqlConnectionString(trimmed);
  } catch {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
}

/**
 * Resolve a SQL Server target connection string from Aspire's `ConnectionStrings__<target>`
 * environment variable without echoing credentials on failure.
 *
 * @param target Configured Aspire database resource name.
 * @returns A lazy connection resolver compatible with `mssql({ connection })`.
 * @example
 * ```ts
 * import { fromAspire, mssql } from '@netscript/database-drizzle-mssql';
 * const target = mssql({ connection: fromAspire('main') });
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
    parseMssqlConnection(raw, safeTarget);
    return raw.trim();
  };
}

/** Resolve an explicit SQL Server ADO.NET string, URI, or lazy resolver. */
export function resolveMssqlConnection(
  source: string | (() => string),
  target?: string,
): MssqlConnectionSettings {
  try {
    const raw = typeof source === 'function' ? source() : source;
    if (typeof raw !== 'string') {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    return parseMssqlConnection(raw, target);
  } catch (error) {
    if (error instanceof DbError) throw error;
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
}
