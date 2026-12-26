import { createNativePostgresPool } from '../adapters/postgres-pool.ts';
import { resolvePostgresConnection } from '../domain/capabilities.ts';
import { pgIdentifier, quoteIdent } from '../domain/identifiers.ts';
import { buildPrincipalProvisioningSql, TENANT_ROLE_NAME } from '../domain/principals.ts';

/** Options for provisioning isolated three-principal test roles on PostgreSQL 18. */
export interface TestPrincipalsOptions {
  /** Administrative connection URL pointing to the test database. */
  readonly adminUrl: string;
  /** Prefix for isolated role names. Defaults to `'ns_t'`. */
  readonly prefix?: string;
  /** Schemas to grant `USAGE` on. */
  readonly schemas: readonly string[];
  /** Tables to enable and force RLS on. */
  readonly rlsTables?: readonly { readonly schema: string; readonly table: string }[];
  /** Optional explicit per-table DML grants. */
  readonly tableGrants?: readonly {
    readonly schema: string;
    readonly table: string;
    readonly privileges: readonly ('SELECT' | 'INSERT' | 'UPDATE' | 'DELETE')[];
  }[];
  /** Optional shared tenant NOLOGIN role name. Defaults to `'netscript_app_tenant'`. */
  readonly tenantRole?: string;
}

/** Provisioned three-principal credentials and deterministic cleanup handle. */
export interface TestPrincipalsHandle extends AsyncDisposable {
  /** `migration_owner` connection URL (the administrative URL). */
  readonly migrationUrl: string;
  /** `tenant_runtime` connection URL (`NOSUPERUSER NOBYPASSRLS`). */
  readonly tenantRuntimeUrl: string;
  /** `replication_reader` connection URL (`REPLICATION`, `BYPASSRLS`, no DML). */
  readonly replicationReaderUrl: string;
  /** Physical login role name for `tenant_runtime`. */
  readonly tenantRuntimeRole: string;
  /** Physical login role name for `replication_reader`. */
  readonly replicationReaderRole: string;
  /** Physical NOLOGIN role name assumed via `SET LOCAL ROLE`. */
  readonly tenantRole: string;
  /** Drop the isolated login roles cleanly. Safe to call repeatedly. */
  cleanup(): Promise<void>;
}

function withCredentials(url: string, username: string, password: string): string {
  const parsed = new URL(url);
  parsed.username = encodeURIComponent(username);
  parsed.password = encodeURIComponent(password);
  return parsed.toString();
}

/**
 * Provision isolated per-run `tenant_runtime` (`NOSUPERUSER NOBYPASSRLS`) and
 * `replication_reader` (`REPLICATION`, `BYPASSRLS`) roles with random passwords and clean teardown.
 *
 * @param options Administrative URL, schemas, RLS tables and optional table grants.
 * @returns Role names, scoped connection URLs, and `cleanup()` / `[Symbol.asyncDispose]()`.
 * @example
 * ```ts
 * import { provisionTestPrincipals } from '@netscript/database-drizzle-postgres/testing';
 * async function setup(adminUrl: string) {
 *   return await provisionTestPrincipals({ adminUrl, schemas: ['orders'] });
 * }
 * ```
 */
export async function provisionTestPrincipals(
  options: TestPrincipalsOptions,
): Promise<TestPrincipalsHandle> {
  const adminUrl = resolvePostgresConnection(options.adminUrl, 'testing');
  const prefix = pgIdentifier(options.prefix ?? 'ns_t', 'prefix');
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 10);
  const tenantRole = pgIdentifier(options.tenantRole ?? TENANT_ROLE_NAME, 'tenantRole');
  const tenantRuntimeRole = pgIdentifier(
    `${prefix}_rt_${suffix}`.slice(0, 62),
    'tenantRuntimeRole',
  );
  const replicationReaderRole = pgIdentifier(
    `${prefix}_rep_${suffix}`.slice(0, 62),
    'replicationReaderRole',
  );
  const runtimePassword = crypto.randomUUID().replaceAll('-', '');
  const replicationPassword = crypto.randomUUID().replaceAll('-', '');

  const statements = buildPrincipalProvisioningSql({
    tenantRole,
    tenantRuntimeRole,
    replicationReaderRole,
    schemas: options.schemas,
    rlsTables: options.rlsTables,
    tableGrants: options.tableGrants,
    passwords: {
      tenantRuntime: runtimePassword,
      replicationReader: replicationPassword,
    },
  });

  const adminPool = createNativePostgresPool({ target: 'testing', url: adminUrl, max: 1 });
  const dbName = decodeURIComponent(new URL(adminUrl).pathname.replace(/^\//, '')) || 'postgres';
  try {
    const client = await adminPool.acquire();
    try {
      for (const stmt of statements) {
        await client.query(stmt);
      }
      await client.query(
        `GRANT CONNECT ON DATABASE ${quoteIdent(dbName, 'database')} TO ${
          quoteIdent(tenantRuntimeRole, 'role')
        }, ${quoteIdent(replicationReaderRole, 'role')}`,
      );
    } finally {
      adminPool.release(client);
    }
  } catch (error) {
    await adminPool.end();
    throw error;
  }

  let cleaned = false;
  async function cleanup(): Promise<void> {
    if (cleaned) return;
    cleaned = true;
    try {
      const client = await adminPool.acquire();
      try {
        for (const role of [tenantRuntimeRole, replicationReaderRole]) {
          const quoted = quoteIdent(role, 'role');
          await client.query(
            `SELECT pg_catalog.pg_terminate_backend(pid)
               FROM pg_catalog.pg_stat_activity
              WHERE usename = $1 AND pid <> pg_catalog.pg_backend_pid()`,
            [role],
          );
          await client.query(`DROP OWNED BY ${quoted}`).catch(() => {});
          await client.query(`DROP ROLE IF EXISTS ${quoted}`).catch(() => {});
        }
      } finally {
        adminPool.release(client);
      }
    } finally {
      await adminPool.end();
    }
  }

  return Object.freeze({
    migrationUrl: adminUrl,
    tenantRuntimeUrl: withCredentials(adminUrl, tenantRuntimeRole, runtimePassword),
    replicationReaderUrl: withCredentials(adminUrl, replicationReaderRole, replicationPassword),
    tenantRuntimeRole,
    replicationReaderRole,
    tenantRole,
    cleanup,
    [Symbol.asyncDispose]: cleanup,
  });
}
