/**
 * Dependency-free parsing of Aspire SQL Server settings.
 *
 * @example
 * ```ts
 * import { normalizeMssqlConnectionString } from '@netscript/database/connection-strings/mssql';
 * const settings = normalizeMssqlConnectionString('Server=tcp:db,1433;Initial Catalog=shop;UID=app;Pwd="a;b"');
 * ```
 * @module
 */
import { host, invalid, port, readSettings, required } from './ado-net.ts';
export { AdoNetConnectionStringSyntaxError } from './tokenize-ado-net.ts';

/** Connection settings for SQL Server authentication. Keep the result private. */
export interface MssqlConnectionSettings {
  /** Hostname or IP address. */
  readonly server: string;
  /** TCP port, defaulting to 1433. */
  readonly port: number;
  /** Database name. */
  readonly database: string;
  /** Login name. */
  readonly user: string;
  /** Unescaped password. */
  readonly password: string;
  /** Encryption and certificate policy. */
  readonly options: {
    /** Require encrypted transport by default. */
    readonly encrypt: boolean;
    /** Only trust a self-signed server certificate when requested. */
    readonly trustServerCertificate: boolean;
  };
}

const keys = new Map([
  ['data source', 'host'],
  ['initial catalog', 'database'],
  ['encrypt', 'encrypt'],
  ['trustservercertificate', 'trust'],
  ['trust server certificate', 'trust'],
]);

function flag(value: string): boolean {
  switch (value.toLowerCase()) {
    case 'true':
    case 'yes':
      return true;
    case 'false':
    case 'no':
      return false;
    default:
      return invalid();
  }
}

/**
 * Parse SQL Server settings. Accept an explicit Port or a comma-delimited port on Server.
 * @param input Aspire ADO.NET settings including the database, server, login and password.
 * @returns Validated settings with explicit encryption and certificate options.
 * @example
 * ```ts
 * import { normalizeMssqlConnectionString } from '@netscript/database/connection-strings/mssql';
 * const settings = normalizeMssqlConnectionString('Server=db;Database=shop;User ID=app;Password="a;b"');
 * ```
 */
export function normalizeMssqlConnectionString(input: string): MssqlConnectionSettings {
  const settings = readSettings(input, keys);
  const [server, inline, extra] = required(settings, 'host').replace(/^tcp:/i, '').split(',');
  if (!server || extra !== undefined || (inline !== undefined && settings.has('port'))) invalid();
  return {
    server: host(server),
    port: port(inline ?? settings.get('port') ?? '1433'),
    database: required(settings, 'database'),
    user: required(settings, 'user'),
    password: required(settings, 'password'),
    options: {
      encrypt: flag(settings.get('encrypt') ?? 'true'),
      trustServerCertificate: flag(settings.get('trust') ?? 'false'),
    },
  };
}
