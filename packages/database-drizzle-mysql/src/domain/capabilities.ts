import {
  type MysqlConnectionSettings,
  normalizeMysqlConnectionString,
} from '@netscript/database/connection-strings/mysql';
import { DbError } from '@netscript/database/contracts';
import { targetIdentifier } from './identifiers.ts';

/** Verified runtime capabilities of the MySQL 8.0/8.4 Drizzle adapter. */
export const mysqlCapabilities: {
  readonly dialect: 'mysql';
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
  dialect: 'mysql' as const,
  schemas: false,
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

const URI_SSL_MODES = new Map<string, NonNullable<MysqlConnectionSettings['sslMode']>>([
  ['disabled', 'disabled'],
  ['none', 'disabled'],
  ['false', 'disabled'],
  ['preferred', 'preferred'],
  ['required', 'required'],
  ['true', 'required'],
  ['verify_ca', 'verify-ca'],
  ['verify-ca', 'verify-ca'],
  ['verify_identity', 'verify-full'],
  ['verify-full', 'verify-full'],
  ['verifyfull', 'verify-full'],
]);

/** Parse either a `mysql://` URI or Aspire ADO.NET settings without echoing credentials. */
export function parseMysqlConnection(raw: string, target?: string): MysqlConnectionSettings {
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
  const parsed = URL.parse(trimmed);
  if (parsed && ['mysql:', 'mysql2:'].includes(parsed.protocol)) {
    if (!parsed.hostname) {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    const portNum = parsed.port ? Number(parsed.port) : 3306;
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    const sslParam = parsed.searchParams.get('ssl-mode') ?? parsed.searchParams.get('sslMode') ??
      parsed.searchParams.get('ssl');
    let sslMode: MysqlConnectionSettings['sslMode'] | undefined;
    if (sslParam !== null) {
      sslMode = URI_SSL_MODES.get(sslParam.toLowerCase());
      if (!sslMode) {
        throw new DbError('db.connection.unavailable', target ? { target } : undefined);
      }
    }
    return {
      host: parsed.hostname,
      port: portNum,
      database,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      ...(sslMode !== undefined ? { sslMode } : {}),
    };
  }
  try {
    return normalizeMysqlConnectionString(trimmed);
  } catch {
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
}

/**
 * Resolve a MySQL target connection string from Aspire's `ConnectionStrings__<target>`
 * environment variable without echoing credentials on failure.
 *
 * @param target Configured Aspire database resource name.
 * @returns A lazy connection resolver compatible with `mysql({ connection })`.
 * @example
 * ```ts
 * import { fromAspire, mysql } from '@netscript/database-drizzle-mysql';
 * const target = mysql({ connection: fromAspire('main') });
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
    // Validate syntax eagerly without leaking raw input.
    parseMysqlConnection(raw, safeTarget);
    return raw.trim();
  };
}

/** Resolve an explicit MySQL URI, Aspire ADO.NET string, or lazy resolver. */
export function resolveMysqlConnection(
  source: string | (() => string),
  target?: string,
): MysqlConnectionSettings {
  try {
    const raw = typeof source === 'function' ? source() : source;
    if (typeof raw !== 'string') {
      throw new DbError('db.connection.unavailable', target ? { target } : undefined);
    }
    return parseMysqlConnection(raw, target);
  } catch (error) {
    if (error instanceof DbError) throw error;
    throw new DbError('db.connection.unavailable', target ? { target } : undefined);
  }
}
