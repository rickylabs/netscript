import { pgIdentifier, quoteIdent, quoteLiteral } from './identifiers.ts';

/** Canonical NOLOGIN role assumed via `SET LOCAL ROLE` for tenant queries. */
export const TENANT_ROLE_NAME = 'netscript_app_tenant';

/** Canonical transaction-local GUC holding the verified tenant identifier. */
export const TENANT_SETTING_KEY = 'netscript.tenant_id';

/** Options for generating three-principal PostgreSQL provisioning DDL. */
export interface PrincipalProvisioningOptions {
  /** Login role name for tenant application traffic (`NOSUPERUSER NOBYPASSRLS`). */
  readonly tenantRuntimeRole: string;
  /** Optional login role name for PostgreSQL logical replication (`REPLICATION`). */
  readonly replicationReaderRole?: string;
  /** Optional cluster tenant NOLOGIN role name. Defaults to `netscript_app_tenant`. */
  readonly tenantRole?: string;
  /** Schemas granted `USAGE` and DML privileges to `tenantRuntimeRole` and `tenantRole`. */
  readonly schemas: readonly string[];
  /** Fully qualified `schema.table` names enabling and forcing row-level security. */
  readonly rlsTables?: readonly { readonly schema: string; readonly table: string }[];
  /** Optional per-table explicit DML grants for `tenantRuntimeRole` / `tenantRole`. */
  readonly tableGrants?: readonly {
    readonly schema: string;
    readonly table: string;
    readonly privileges: readonly ('SELECT' | 'INSERT' | 'UPDATE' | 'DELETE')[];
  }[];
  /** Optional passwords to assign or rotate on login roles during provisioning. */
  readonly passwords?: {
    readonly tenantRuntime?: string;
    readonly replicationReader?: string;
  };
}

const ALLOWED_PRIVILEGES = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE']);

function roleBlocks(role: string, createClause: string, password?: string): readonly string[] {
  const quoted = quoteIdent(role, 'role');
  const literal = quoteLiteral(pgIdentifier(role, 'role'));
  const statements = [
    [
      `DO $ns_role$ BEGIN`,
      `  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${literal}) THEN`,
      `    CREATE ROLE ${quoted} ${createClause};`,
      `  ELSE`,
      `    ALTER ROLE ${quoted} ${createClause};`,
      `  END IF;`,
      `END $ns_role$;`,
    ].join('\n'),
  ];
  if (password !== undefined) {
    statements.push(`ALTER ROLE ${quoted} WITH PASSWORD ${quoteLiteral(password)};`);
  }
  return statements;
}

/**
 * Build idempotent, identifier-quoted SQL statements that provision the three-principal
 * PostgreSQL security boundary (`netscript_app_tenant`, `tenant_runtime`, optional
 * `replication_reader`, schema/table grants, and `ENABLE` + `FORCE ROW LEVEL SECURITY`).
 *
 * @param options Principal names, schemas, RLS tables and optional password rotations.
 * @returns Ordered SQL statements executed by `migration_owner`.
 * @example
 * ```ts
 * import { buildPrincipalProvisioningSql } from '@netscript/database-drizzle-postgres/rls';
 * const statements = buildPrincipalProvisioningSql({
 *   tenantRuntimeRole: 'app_runtime',
 *   schemas: ['orders'],
 *   rlsTables: [{ schema: 'orders', table: 'orders' }],
 * });
 * ```
 */
export function buildPrincipalProvisioningSql(
  options: PrincipalProvisioningOptions,
): readonly string[] {
  const tenantRole = pgIdentifier(options.tenantRole ?? TENANT_ROLE_NAME, 'tenantRole');
  const runtimeRole = pgIdentifier(options.tenantRuntimeRole, 'tenantRuntimeRole');
  const replicationRole = options.replicationReaderRole === undefined
    ? undefined
    : pgIdentifier(options.replicationReaderRole, 'replicationReaderRole');

  const statements: string[] = [
    ...roleBlocks(
      tenantRole,
      'NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',
    ),
    ...roleBlocks(
      runtimeRole,
      'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',
      options.passwords?.tenantRuntime,
    ),
    `GRANT ${quoteIdent(tenantRole, 'role')} TO ${quoteIdent(runtimeRole, 'role')} WITH SET TRUE;`,
  ];

  if (replicationRole) {
    statements.push(
      ...roleBlocks(
        replicationRole,
        'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT REPLICATION NOBYPASSRLS',
        options.passwords?.replicationReader,
      ),
    );
  }

  for (const schemaName of options.schemas) {
    const schema = quoteIdent(schemaName, 'schema');
    statements.push(`CREATE SCHEMA IF NOT EXISTS ${schema};`);
    statements.push(
      `GRANT USAGE ON SCHEMA ${schema} TO ${quoteIdent(runtimeRole, 'role')}, ${
        quoteIdent(tenantRole, 'role')
      };`,
    );
    if (replicationRole) {
      statements.push(`GRANT USAGE ON SCHEMA ${schema} TO ${quoteIdent(replicationRole, 'role')};`);
    }
  }

  for (const grant of options.tableGrants ?? []) {
    if (!grant.privileges.length || grant.privileges.some((p) => !ALLOWED_PRIVILEGES.has(p))) {
      throw new TypeError('Invalid table privilege grant.');
    }
    const qualified = `${quoteIdent(grant.schema, 'schema')}.${quoteIdent(grant.table, 'table')}`;
    const privs = Array.from(new Set(grant.privileges)).join(', ');
    statements.push(
      `GRANT ${privs} ON TABLE ${qualified} TO ${quoteIdent(runtimeRole, 'role')}, ${
        quoteIdent(tenantRole, 'role')
      };`,
    );
  }

  for (const target of options.rlsTables ?? []) {
    const qualified = `${quoteIdent(target.schema, 'schema')}.${quoteIdent(target.table, 'table')}`;
    statements.push(`ALTER TABLE ${qualified} ENABLE ROW LEVEL SECURITY;`);
    statements.push(`ALTER TABLE ${qualified} FORCE ROW LEVEL SECURITY;`);
  }

  return Object.freeze(statements);
}
