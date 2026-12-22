/**
 * Internal database connectivity diagnostics for service startup.
 *
 * @module
 */

import { createServiceLogger, type Logger } from '@netscript/logger';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { env } from 'node:process';
import { isDbHealthPort } from '../primitives/health.ts';
import type { ServiceHealthDatabase } from '../types.ts';

type DbEngine = 'mysql' | 'postgres' | 'mssql';
type ConnectivityFailureReason = 'TCP_UNREACHABLE' | 'QUERY_FAILED';

/**
 * Outcome of resolving the configured database engine for the startup probe.
 *
 * - A {@linkcode DbEngine} means a TCP-reachable engine that should be probed.
 * - `'skip'` means the configured engine has no TCP endpoint to probe
 *   (e.g. `sqlite`, which is file-based) or is unrecognized; the probe is a
 *   no-op rather than falling back to MySQL.
 */
export type ProbeEngine = DbEngine | 'skip';

interface EngineConfig {
  displayName: string;
  defaultPort: number;
  uriEnv: string;
  connStringEnv: string;
  hostEnv: string;
  portEnv: string;
  databaseEnv: string;
  databaseAltEnv?: string;
  userEnv: string;
  tcpCheck: {
    command: string;
    dockerGrep: string;
    dockerRun: (port: number) => string;
    installUrl: string;
  };
  queryCheck: {
    loginCommand: (host: string, port: number) => string;
    listCommand: string;
    authHint: string;
  };
}

const DEFAULT_DB_ENGINE: DbEngine = 'mysql';
const LOCALHOST = 'localhost';
const LOCALHOST_IPV4 = '127.0.0.1';
const TCP_CHECK_TIMEOUT_MS = 3000;
const MAX_DATABASE_RETRIES = 3;
const DATABASE_RETRY_DELAY_MS = 2000;

const ENGINE_CONFIGS: Record<DbEngine, EngineConfig> = {
  mysql: {
    displayName: 'MySQL',
    defaultPort: 3306,
    uriEnv: 'MYSQLDB_URI',
    connStringEnv: 'ConnectionStrings__mysqldb',
    hostEnv: 'MYSQLDB_HOST',
    portEnv: 'MYSQLDB_PORT',
    databaseEnv: 'MYSQLDB_DATABASE',
    databaseAltEnv: 'MYSQLDB_DATABASENAME',
    userEnv: 'MYSQLDB_USER',
    tcpCheck: {
      command: 'mysqladmin ping',
      dockerGrep: 'mysql',
      dockerRun: (port: number) =>
        `docker run -d -p ${port}:3306 -e MYSQL_ALLOW_EMPTY_PASSWORD=yes mysql:8.4`,
      installUrl: 'https://dev.mysql.com/downloads/',
    },
    queryCheck: {
      loginCommand: (host: string, port: number) => `mysql -h ${host} -P ${port} -u root`,
      listCommand: 'mysql -e "SHOW DATABASES"',
      authHint: 'Check MySQL user grants and bind-address config',
    },
  },
  postgres: {
    displayName: 'PostgreSQL',
    defaultPort: 5432,
    uriEnv: 'POSTGRESDB_URI',
    connStringEnv: 'ConnectionStrings__postgresdb',
    hostEnv: 'POSTGRESDB_HOST',
    portEnv: 'POSTGRESDB_PORT',
    databaseEnv: 'POSTGRESDB_DATABASE',
    databaseAltEnv: 'POSTGRESDB_DATABASENAME',
    userEnv: 'POSTGRESDB_USER',
    tcpCheck: {
      command: 'pg_isready',
      dockerGrep: 'postgres',
      dockerRun: (port: number) =>
        `docker run -d -p ${port}:5432 -e POSTGRES_PASSWORD=postgres postgres:18`,
      installUrl: 'https://postgresql.org/download/windows/',
    },
    queryCheck: {
      loginCommand: (host: string, port: number) => `psql -h ${host} -p ${port} -U postgres`,
      listCommand: 'psql -l',
      authHint: 'Check pg_hba.conf allows password auth from localhost',
    },
  },
  mssql: {
    displayName: 'SQL Server',
    defaultPort: 1433,
    uriEnv: 'MSSQLDB_URI',
    connStringEnv: 'ConnectionStrings__mssqldb',
    hostEnv: 'MSSQLDB_HOST',
    portEnv: 'MSSQLDB_PORT',
    databaseEnv: 'MSSQLDB_DATABASE',
    databaseAltEnv: 'MSSQLDB_DATABASENAME',
    userEnv: 'MSSQLDB_USER',
    tcpCheck: {
      command: 'sqlcmd -Q "SELECT 1"',
      dockerGrep: 'mssql',
      dockerRun: (port: number) =>
        `docker run -d -p ${port}:1433 -e ACCEPT_EULA=Y -e SA_PASSWORD=YourStrong!Passw0rd mcr.microsoft.com/mssql/server:2025-latest`,
      installUrl: 'https://learn.microsoft.com/sql/database-engine/install-windows/',
    },
    queryCheck: {
      loginCommand: (host: string, port: number) => `sqlcmd -S ${host},${port} -U sa`,
      listCommand: 'sqlcmd -Q "SELECT name FROM sys.databases"',
      authHint: 'Check SQL Server authentication mode and user credentials',
    },
  },
};

/** Create a startup hook that verifies database connectivity. */
export function createDatabaseConnectivityStartupHook(options: {
  serviceName: string;
  database: ServiceHealthDatabase;
}): () => Promise<void> {
  return async () => {
    await verifyDatabaseConnectivity(options.serviceName, options.database);
  };
}

async function verifyDatabaseConnectivity(
  serviceName: string,
  database: ServiceHealthDatabase,
): Promise<void> {
  const logger = createServiceLogger(serviceName);

  if (isDbHealthPort(database)) {
    for (let attempt = 1; attempt <= MAX_DATABASE_RETRIES; attempt++) {
      const report = await database.checkHealth({ timeoutMs: TCP_CHECK_TIMEOUT_MS });
      if (report.healthy) {
        logger.info('Database connectivity verified', {
          service: serviceName,
          target: report.target,
          durationMs: report.durationMs,
        });
        return;
      }
      if (attempt < MAX_DATABASE_RETRIES) {
        logger.warn('Database health check failed; retrying', {
          service: serviceName,
          target: report.target,
          code: report.code,
          attempt,
          maxRetries: MAX_DATABASE_RETRIES,
          retryDelayMs: DATABASE_RETRY_DELAY_MS,
        });
        await delay(DATABASE_RETRY_DELAY_MS);
        continue;
      }
      throw new Error(`Database connectivity check failed (${report.code})`);
    }
    return;
  }

  const engine = resolveProbeEngine();
  if (engine === 'skip') {
    // The configured PrimaryDatabase engine has no TCP endpoint to probe
    // (e.g. sqlite, which is file-based) or is unrecognized. Skip the probe
    // instead of falling back to a spurious MySQL connectivity check (#175).
    logger.info('Skipping database connectivity probe for configured engine', {
      service: serviceName,
      provider: readConfiguredProvider() ?? '(not set)',
    });
    return;
  }

  const engineCfg = ENGINE_CONFIGS[engine];
  const { host, port } = resolveDatabaseEndpoint(engineCfg);

  logger.info(`Verifying ${engineCfg.displayName} connectivity`, {
    service: serviceName,
    host,
    port,
  });

  for (let attempt = 1; attempt <= MAX_DATABASE_RETRIES; attempt++) {
    const tcpReachable = await checkTcpPort(host, port, TCP_CHECK_TIMEOUT_MS);
    const isLastAttempt = attempt === MAX_DATABASE_RETRIES;

    if (!tcpReachable) {
      if (!isLastAttempt) {
        logger.warn(`${engineCfg.displayName} is not reachable; retrying`, {
          service: serviceName,
          host,
          port,
          attempt,
          maxRetries: MAX_DATABASE_RETRIES,
          retryDelayMs: DATABASE_RETRY_DELAY_MS,
        });
        await delay(DATABASE_RETRY_DELAY_MS);
        continue;
      }

      logConnectionDiagnostics(logger, serviceName, host, port, 'TCP_UNREACHABLE', engineCfg);
      return;
    }

    try {
      await database.$queryRaw`SELECT 1`;
      logger.info('Database connection verified', { service: serviceName, host, port });
      return;
    } catch (error) {
      const displayMessage = extractRootCause(error) ?? errorToMessage(error);
      if (!isLastAttempt) {
        logger.warn('Database query check failed; retrying', {
          service: serviceName,
          attempt,
          maxRetries: MAX_DATABASE_RETRIES,
          retryDelayMs: DATABASE_RETRY_DELAY_MS,
          error: displayMessage,
        });
        await delay(DATABASE_RETRY_DELAY_MS);
        continue;
      }

      logConnectionDiagnostics(
        logger,
        serviceName,
        host,
        port,
        'QUERY_FAILED',
        engineCfg,
        displayMessage,
      );

      if (error instanceof Error && error.stack) {
        logger.error('Database query failure stack', { stack: error.stack });
      }
    }
  }
}

/**
 * Read the configured database provider (the runtime projection of
 * `NetScript.PrimaryDatabase` / `Databases.active`).
 *
 * Services receive this as `DB_PROVIDER` (with `DATABASE_PROVIDER` as an alias)
 * in their environment, written from the configured provider during deployment.
 */
function readConfiguredProvider(): string | undefined {
  return env.DB_PROVIDER ?? env.DATABASE_PROVIDER;
}

/**
 * Resolve which engine the startup probe should target based on the configured
 * `PrimaryDatabase` provider.
 *
 * - Recognized TCP engines (`mysql`, `postgres`/`postgresql`, `mssql`/
 *   `sqlserver`) are probed.
 * - `sqlite` has no TCP endpoint, so the probe is skipped.
 * - An unset provider falls back to the legacy default (`mysql`) to preserve
 *   existing MySQL deployments that do not export the provider.
 * - Any other (unrecognized) value is skipped rather than probing MySQL, so a
 *   sqlite-configured service never logs a spurious MySQL `ERR`.
 *
 * Exported for unit testing.
 */
export function resolveProbeEngine(
  provider: string | null | undefined = readConfiguredProvider(),
): ProbeEngine {
  if (provider === undefined || provider === null || provider === '') {
    return DEFAULT_DB_ENGINE;
  }

  switch (provider.toLowerCase()) {
    case 'mysql':
      return 'mysql';
    case 'postgres':
    case 'postgresql':
      return 'postgres';
    case 'mssql':
    case 'sqlserver':
      return 'mssql';
    default:
      // sqlite and any unrecognized provider: no TCP endpoint to probe.
      return 'skip';
  }
}

function resolveDatabaseEndpoint(engineCfg: EngineConfig): { host: string; port: number } {
  const dbUri = env[engineCfg.uriEnv] ?? env[engineCfg.connStringEnv];
  let host = env[engineCfg.hostEnv] ?? LOCALHOST;
  let port = Number.parseInt(
    env[engineCfg.portEnv] ?? String(engineCfg.defaultPort),
    10,
  );

  if (dbUri) {
    try {
      const url = new URL(dbUri);
      host = url.hostname || host;
      port = Number.parseInt(url.port, 10) || port;
    } catch {
      // Environment fallbacks remain authoritative when URI parsing fails.
    }
  }

  return { host, port };
}

async function checkTcpPort(host: string, port: number, timeoutMs: number): Promise<boolean> {
  const resolvedHost = host === LOCALHOST ? LOCALHOST_IPV4 : host;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('TCP timeout')), timeoutMs);

  try {
    if (typeof globalThis.Deno?.connect !== 'function') {
      const socket = createConnection({ host: resolvedHost, port, signal: controller.signal });
      try {
        await once(socket, 'connect');
        return !controller.signal.aborted;
      } finally {
        socket.destroy();
      }
    }
    const conn = await Deno.connect({ hostname: resolvedHost, port, signal: controller.signal });
    try {
      return !controller.signal.aborted;
    } finally {
      conn.close();
    }
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function logConnectionDiagnostics(
  logger: Logger,
  serviceName: string,
  host: string,
  port: number,
  reason: ConnectivityFailureReason,
  engineCfg: EngineConfig,
  errorMessage?: string,
): void {
  logger.error(
    buildConnectionDiagnostics(serviceName, host, port, reason, engineCfg, errorMessage),
  );
}

function buildConnectionDiagnostics(
  serviceName: string,
  host: string,
  port: number,
  reason: ConnectivityFailureReason,
  cfg: EngineConfig,
  errorMessage?: string,
): string {
  const maskedUri = maskConnectionUri(env[cfg.uriEnv]);
  const databaseName = env[cfg.databaseEnv] ??
    (cfg.databaseAltEnv ? env[cfg.databaseAltEnv] : undefined) ??
    '(not set)';

  const lines = [
    '',
    '   ┌─────────────────────────────────────────────────────────────',
  ];

  if (reason === 'TCP_UNREACHABLE') {
    lines.push(
      `   │ [${serviceName}] ${cfg.displayName} is NOT reachable at ${host}:${port}`,
      '   │',
      '   │ The TCP port is not accepting connections. This means',
      `   │ ${cfg.displayName} is either not running or not listening on this`,
      '   │ host/port combination.',
    );
  } else {
    lines.push(
      `   │ [${serviceName}] ${cfg.displayName} is reachable at ${host}:${port}`,
      '   │    but database queries are failing.',
    );
    if (errorMessage) {
      lines.push(`   │ Error: ${errorMessage}`);
    }
    lines.push(
      '   │',
      '   │ Possible causes: wrong credentials, database does not exist,',
      `   │ Prisma schema mismatch, or ${cfg.queryCheck.authHint}.`,
    );
  }

  lines.push(
    '   ├─────────────────────────────────────────────────────────────',
    '   │ When running outside Aspire (e.g. Windows Services via Servy),',
    `   │ ${cfg.displayName} must be running independently. Aspire manages its`,
    `   │ own ${cfg.displayName} container only during \`aspire run\`.`,
    '   │',
    formatEnvLine(cfg.uriEnv, maskedUri),
    formatEnvLine(cfg.hostEnv, env[cfg.hostEnv] ?? '(not set)'),
    formatEnvLine(cfg.portEnv, env[cfg.portEnv] ?? '(not set)'),
    formatEnvLine(cfg.databaseEnv, databaseName),
    '   │',
    '   │ Quick checks:',
  );

  if (reason === 'TCP_UNREACHABLE') {
    lines.push(
      `   │   1. Is ${cfg.displayName} running? ${cfg.tcpCheck.command} -h ${host} -p ${port}`,
      `   │   2. If using Docker: docker ps | grep ${cfg.tcpCheck.dockerGrep}`,
      `   │   3. Start it: ${cfg.tcpCheck.dockerRun(port)}`,
      `   │   4. Or install: ${cfg.tcpCheck.installUrl}`,
    );
  } else {
    lines.push(
      `   │   1. Test login: ${cfg.queryCheck.loginCommand(host, port)}`,
      `   │   2. Check database exists: ${cfg.queryCheck.listCommand}`,
      '   │   3. Run migrations: deno task prisma:migrate',
      `   │   4. ${cfg.queryCheck.authHint}`,
    );
  }

  lines.push('   └─────────────────────────────────────────────────────────────', '');
  return lines.join('\n');
}

function maskConnectionUri(uri: string | undefined): string {
  if (!uri) return '(not set)';
  try {
    const parsed = new URL(uri);
    return `${parsed.protocol}//${parsed.username}:***@${parsed.hostname}:${parsed.port}${parsed.pathname}`;
  } catch {
    return '(unparseable)';
  }
}

function formatEnvLine(name: string, value: string): string {
  return `   │ ${name}:${' '.repeat(Math.max(1, 14 - name.length))}${value}`;
}

function extractRootCause(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;

  let current: unknown = error;
  let deepestCause: string | undefined;

  while (current instanceof Error) {
    const metadata = readErrorMetadata(current);
    deepestCause = metadata ?? deepestCause;

    const cause = current.cause;
    if (cause instanceof Error) {
      current = cause;
      if (cause.message && !cause.message.includes('invocation:')) {
        deepestCause = cause.message;
        const code = readErrorCode(cause);
        if (code) {
          deepestCause = `${code}: ${deepestCause}`;
        }
      }
    } else if (typeof current.cause === 'string' && current.cause) {
      deepestCause = current.cause;
      break;
    } else {
      break;
    }
  }

  return deepestCause;
}

function readErrorMetadata(error: Error): string | undefined {
  const meta = hasMeta(error) ? error.meta : undefined;
  if (!isRecord(meta)) return undefined;

  return typeof meta.cause === 'string' && meta.cause
    ? meta.cause
    : typeof meta.message === 'string' && meta.message
    ? meta.message
    : undefined;
}

function readErrorCode(error: Error): string | undefined {
  return hasCode(error) && typeof error.code === 'string' ? error.code : undefined;
}

function hasMeta(error: Error): error is Error & { readonly meta?: unknown } {
  return 'meta' in error;
}

function hasCode(error: Error): error is Error & { readonly code?: unknown } {
  return 'code' in error;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorToMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
