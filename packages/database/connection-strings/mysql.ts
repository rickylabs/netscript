/**
 * Dependency-free parsing of Aspire MySQL settings.
 *
 * @example
 * ```ts
 * import { normalizeMysqlConnectionString } from '@netscript/database/connection-strings/mysql';
 * const settings = normalizeMysqlConnectionString('Server=db;Database=shop;UID=app;Pwd="a;b"');
 * ```
 * @module
 */
import { host, invalid, port, readSettings, required } from './ado-net.ts';
export { AdoNetConnectionStringSyntaxError } from './tokenize-ado-net.ts';

/** ADO.NET connection settings for one MySQL server. Keep the result private. */
export interface MysqlConnectionSettings {
  /** Hostname or IP address. */
  readonly host: string;
  /** TCP port, defaulting to 3306. */
  readonly port: number;
  /** Database name. */
  readonly database: string;
  /** Login name. */
  readonly user: string;
  /** Unescaped password. */
  readonly password: string;
  /** Explicit TLS policy, if provided. Adapters must enforce it or refuse the connection. */
  readonly sslMode?: 'disabled' | 'preferred' | 'required' | 'verify-ca' | 'verify-full';
}

const keys = new Map([['sslmode', 'sslMode'], ['ssl mode', 'sslMode']]);
const modes = new Map<string, NonNullable<MysqlConnectionSettings['sslMode']>>([
  ['disabled', 'disabled'],
  ['none', 'disabled'],
  ['preferred', 'preferred'],
  ['required', 'required'],
  ['verifyca', 'verify-ca'],
  ['verifyfull', 'verify-full'],
]);

/**
 * Parse a single-host MySQL connection string and preserve its TLS policy.
 * @param input Aspire ADO.NET settings including the database, host, login and password.
 * @returns Validated settings with canonical names. Errors omit the input.
 * @example
 * ```ts
 * import { normalizeMysqlConnectionString } from '@netscript/database/connection-strings/mysql';
 * const settings = normalizeMysqlConnectionString('Server=db;Database=shop;UID=app;Pwd="a;b";SslMode=VerifyFull');
 * ```
 */
export function normalizeMysqlConnectionString(input: string): MysqlConnectionSettings {
  const settings = readSettings(input, keys);
  const policy = settings.get('sslMode');
  const sslMode = policy === undefined ? undefined : modes.get(policy.toLowerCase()) ?? invalid();
  return {
    host: host(required(settings, 'host')),
    port: port(settings.get('port') ?? '3306'),
    database: required(settings, 'database'),
    user: required(settings, 'user'),
    password: required(settings, 'password'),
    ...(sslMode === undefined ? {} : { sslMode }),
  };
}
