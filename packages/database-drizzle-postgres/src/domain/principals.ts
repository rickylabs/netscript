import { pgIdentifier, quoteIdent, quoteLiteral, quotePhysicalName } from './identifiers.ts';

/** Canonical NOLOGIN role assumed via `SET LOCAL ROLE` for tenant queries. */
export const TENANT_ROLE_NAME = 'netscript_app_tenant';

/** Canonical transaction-local GUC holding the verified tenant identifier. */
export const TENANT_SETTING_KEY = 'netscript.tenant_id';

/** Options for generating three-principal PostgreSQL provisioning DDL. */
export interface PrincipalProvisioningOptions {
  /** Login role name for tenant application traffic (`NOSUPERUSER NOBYPASSRLS`). */
  readonly tenantRuntimeRole: string;
  /** Optional login role name for PostgreSQL logical replication (`REPLICATION`, `BYPASSRLS`). */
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

function nonPrivilegedRoleBlocks(
  role: string,
  login: boolean,
  password?: string,
): readonly string[] {
  const safeRole = pgIdentifier(role, 'role');
  const quoted = quoteIdent(safeRole, 'role');
  const literal = quoteLiteral(safeRole);
  const loginKeyword = login ? 'LOGIN' : 'NOLOGIN';
  const loginMismatch = login ? 'NOT r.rolcanlogin' : 'r.rolcanlogin';
  const statements = [
    [
      `DO $ns_role$`,
      `DECLARE`,
      `  r pg_catalog.pg_roles%ROWTYPE;`,
      `BEGIN`,
      `  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = ${literal}) THEN`,
      `    BEGIN`,
      `      CREATE ROLE ${quoted} ${loginKeyword} NOCREATEDB NOCREATEROLE NOINHERIT;`,
      `    EXCEPTION WHEN duplicate_object OR unique_violation THEN`,
      `      NULL;`,
      `    END;`,
      `  END IF;`,
      `  SELECT * INTO STRICT r FROM pg_catalog.pg_roles WHERE rolname = ${literal};`,
      `  IF ${loginMismatch} THEN ALTER ROLE ${quoted} ${loginKeyword}; END IF;`,
      `  IF r.rolcreatedb THEN ALTER ROLE ${quoted} NOCREATEDB; END IF;`,
      `  IF r.rolcreaterole THEN ALTER ROLE ${quoted} NOCREATEROLE; END IF;`,
      `  IF r.rolinherit THEN ALTER ROLE ${quoted} NOINHERIT; END IF;`,
      `  IF r.rolsuper THEN ALTER ROLE ${quoted} NOSUPERUSER; END IF;`,
      `  IF r.rolbypassrls THEN ALTER ROLE ${quoted} NOBYPASSRLS; END IF;`,
      `  IF r.rolreplication THEN ALTER ROLE ${quoted} NOREPLICATION; END IF;`,
      `END $ns_role$;`,
    ].join('\n'),
  ];
  if (password !== undefined) {
    statements.push(`ALTER ROLE ${quoted} WITH PASSWORD ${quoteLiteral(password)};`);
  }
  return statements;
}

function replicationReaderRoleBlocks(role: string, password?: string): readonly string[] {
  const safeRole = pgIdentifier(role, 'role');
  const quoted = quoteIdent(safeRole, 'role');
  const literal = quoteLiteral(safeRole);
  const statements = [
    [
      `DO $ns_role$`,
      `DECLARE`,
      `  r pg_catalog.pg_roles%ROWTYPE;`,
      `  has_rds_repl boolean;`,
      `BEGIN`,
      `  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = ${literal}) THEN`,
      `    BEGIN`,
      `      CREATE ROLE ${quoted} LOGIN NOCREATEDB NOCREATEROLE NOINHERIT;`,
      `    EXCEPTION WHEN duplicate_object OR unique_violation THEN`,
      `      NULL;`,
      `    END;`,
      `  END IF;`,
      `  SELECT * INTO STRICT r FROM pg_catalog.pg_roles WHERE rolname = ${literal};`,
      `  IF NOT r.rolcanlogin THEN ALTER ROLE ${quoted} LOGIN; END IF;`,
      `  IF r.rolcreatedb THEN ALTER ROLE ${quoted} NOCREATEDB; END IF;`,
      `  IF r.rolcreaterole THEN ALTER ROLE ${quoted} NOCREATEROLE; END IF;`,
      `  IF r.rolinherit THEN ALTER ROLE ${quoted} NOINHERIT; END IF;`,
      `  IF r.rolsuper THEN ALTER ROLE ${quoted} NOSUPERUSER; END IF;`,
      `  has_rds_repl := EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rds_replication')`,
      `    AND pg_catalog.pg_has_role(r.oid, 'rds_replication', 'USAGE');`,
      `  IF NOT r.rolreplication AND NOT has_rds_repl THEN`,
      `    BEGIN`,
      `      ALTER ROLE ${quoted} REPLICATION;`,
      `    EXCEPTION WHEN insufficient_privilege THEN`,
      `      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rds_replication') THEN`,
      `        BEGIN`,
      `          EXECUTE format('GRANT rds_replication TO %I WITH INHERIT TRUE', ${literal});`,
      `        EXCEPTION WHEN insufficient_privilege THEN`,
      `          RAISE WARNING 'netscript: could not grant REPLICATION or rds_replication to %; logical CDC requires REPLICATION (or rds_replication on AWS RDS).', ${literal};`,
      `        END;`,
      `      ELSE`,
      `        RAISE WARNING 'netscript: could not grant REPLICATION to %; grant REPLICATION manually before starting CDC.', ${literal};`,
      `      END IF;`,
      `    END;`,
      `  END IF;`,
      `  IF NOT r.rolbypassrls THEN`,
      `    BEGIN`,
      `      ALTER ROLE ${quoted} BYPASSRLS;`,
      `    EXCEPTION WHEN insufficient_privilege THEN`,
      `      RAISE WARNING 'netscript: could not grant BYPASSRLS to %; CDC initialSnapshot: true on RLS-enabled tables will fail closed with db.rls.snapshot_filtered until BYPASSRLS is granted.', ${literal};`,
      `    END;`,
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

  if (tenantRole === runtimeRole) {
    throw new TypeError(
      `tenantRole and tenantRuntimeRole must be distinct roles (both resolved to '${tenantRole}').`,
    );
  }
  if (
    replicationRole !== undefined &&
    (replicationRole === tenantRole || replicationRole === runtimeRole)
  ) {
    throw new TypeError(
      `replicationReaderRole must be distinct from tenantRole and tenantRuntimeRole (got '${replicationRole}').`,
    );
  }

  const statements: string[] = [
    ...nonPrivilegedRoleBlocks(tenantRole, false),
    ...nonPrivilegedRoleBlocks(runtimeRole, true, options.passwords?.tenantRuntime),
    `GRANT ${quoteIdent(tenantRole, 'role')} TO ${quoteIdent(runtimeRole, 'role')} WITH SET TRUE;`,
  ];

  if (replicationRole) {
    statements.push(
      ...replicationReaderRoleBlocks(replicationRole, options.passwords?.replicationReader),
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
    const qualified = `${quoteIdent(grant.schema, 'schema')}.${
      quotePhysicalName(grant.table, 'table')
    }`;
    const privs = Array.from(new Set(grant.privileges)).join(', ');
    statements.push(
      `GRANT ${privs} ON TABLE ${qualified} TO ${quoteIdent(runtimeRole, 'role')}, ${
        quoteIdent(tenantRole, 'role')
      };`,
    );
  }

  for (const target of options.rlsTables ?? []) {
    const qualified = `${quoteIdent(target.schema, 'schema')}.${
      quotePhysicalName(target.table, 'table')
    }`;
    statements.push(`ALTER TABLE ${qualified} ENABLE ROW LEVEL SECURITY;`);
    statements.push(`ALTER TABLE ${qualified} FORCE ROW LEVEL SECURITY;`);
  }

  return Object.freeze(statements);
}
