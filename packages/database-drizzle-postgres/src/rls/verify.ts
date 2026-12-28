import { DbError } from '@netscript/database/contracts';
import { pgIdentifier, physicalName, targetIdentifier } from '../domain/identifiers.ts';
import { TENANT_ROLE_NAME } from '../domain/principals.ts';

/** Targets, roles and relations audited by `verifyRlsPrincipals`. */
export interface RlsVerificationOptions {
  /** Logical target identifier for diagnostics. */
  readonly target: string;
  /** Login role name for tenant traffic (must be `NOSUPERUSER NOBYPASSRLS` with `SET` membership). */
  readonly tenantRuntimeRole: string;
  /** Tenant NOLOGIN role name. Defaults to `'netscript_app_tenant'`. */
  readonly tenantRole?: string;
  /** Tables required to enforce `ENABLE` + `FORCE ROW LEVEL SECURITY` with a `tenantRole` policy. */
  readonly rlsTables: readonly { readonly schema: string; readonly table: string }[];
  /** Regular PostgreSQL views required to set `security_invoker=true` in `pg_class.reloptions`. */
  readonly views?: readonly { readonly schema: string; readonly view: string }[];
  /** Cross-tenant materialized views prohibited from granting `SELECT` to tenant roles. */
  readonly crossTenantMaterializedViews?: readonly {
    readonly schema: string;
    readonly view: string;
  }[];
  /** Throw `DbError('db.rls.denied')` on any failure. Defaults to `true`. */
  readonly throwOnFailure?: boolean;
}

/** Structured catalog verification report returned by `verifyRlsPrincipals`. */
export interface RlsVerificationReport {
  /** True only when every principal, RLS table, view and materialized view check passed. */
  readonly ok: boolean;
  /** Logical target identifier. */
  readonly target: string;
  /** Ordered machine-readable failure findings (empty when `ok === true`). */
  readonly violations: readonly string[];
}

/**
 * Inspect live PostgreSQL `pg_catalog` state to prove three-principal fail-closed isolation:
 * 1. `tenantRuntimeRole` is `NOT rolsuper`, `NOT rolbypassrls`, cannot assume or administer any
 *    `rolsuper` or `rolbypassrls` role via `SET ROLE` or `ADMIN OPTION`, and holds `SET` membership
 *    in a `NOSUPERUSER NOBYPASSRLS` `tenantRole`.
 * 2. Every RLS table enforces `relrowsecurity = true`, `relforcerowsecurity = true`, and an active policy for `tenantRole`.
 * 3. Every regular view explicitly sets `security_invoker=true` in `pg_class.reloptions` (rejecting `NULL`, absent, or `false`).
 * 4. Every cross-tenant materialized view denies `SELECT` to both `tenantRuntimeRole` and `tenantRole`.
 *
 * @param querier Read-only PostgreSQL query runner (e.g. a checked-out `PostgresClientPort` or `Connection`).
 * @param options Principal names, RLS tables, regular views and cross-tenant materialized views to verify.
 * @returns A frozen `RlsVerificationReport`; throws `DbError('db.rls.denied')` when `ok` is false unless `throwOnFailure: false`.
 * @example
 * ```ts
 * import { verifyRlsPrincipals } from '@netscript/database-drizzle-postgres/rls';
 * async function check(querier: { query<R = Record<string, unknown>>(s: string, p?: readonly unknown[]): Promise<{ readonly rows: readonly R[] }> }) {
 *   return await verifyRlsPrincipals(querier, {
 *     target: 'main',
 *     tenantRuntimeRole: 'app_runtime',
 *     rlsTables: [{ schema: 'orders', table: 'orders' }],
 *   });
 * }
 * ```
 */
export async function verifyRlsPrincipals(
  querier: {
    query<Row = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
      options?: { readonly mode?: 'object' },
    ): Promise<{ readonly rows: readonly Row[] }>;
  },
  options: RlsVerificationOptions,
): Promise<RlsVerificationReport> {
  const target = targetIdentifier(options.target);
  const runtimeRole = pgIdentifier(options.tenantRuntimeRole, 'tenantRuntimeRole');
  const tenantRole = pgIdentifier(options.tenantRole ?? TENANT_ROLE_NAME, 'tenantRole');
  const violations: string[] = [];

  // 1. Verify runtime principal is NOSUPERUSER NOBYPASSRLS, cannot SET ROLE to a privileged role,
  //    and has SET membership in a non-privileged tenantRole.
  const roleRes = await querier.query<{
    readonly runtime_exists: boolean;
    readonly rolsuper: boolean | null;
    readonly rolbypassrls: boolean | null;
    readonly tenant_role_oid: number | null;
    readonly tenant_rolsuper: boolean | null;
    readonly tenant_rolbypassrls: boolean | null;
    readonly has_set_membership: boolean;
    readonly can_set_privileged_role: boolean;
  }>(
    `SELECT
       (rt.oid IS NOT NULL) AS runtime_exists,
       rt.rolsuper,
       rt.rolbypassrls,
       tr.oid::int AS tenant_role_oid,
       tr.rolsuper AS tenant_rolsuper,
       tr.rolbypassrls AS tenant_rolbypassrls,
       EXISTS(
         SELECT 1
           FROM pg_catalog.pg_auth_members m
          WHERE m.roleid = tr.oid
            AND m.member = rt.oid
            AND m.set_option = true
       ) AS has_set_membership,
       EXISTS(
         SELECT 1
           FROM pg_catalog.pg_roles priv
          WHERE rt.oid IS NOT NULL
            AND priv.oid <> rt.oid
            AND (priv.rolsuper OR priv.rolbypassrls)
            AND (
              pg_catalog.pg_has_role(rt.oid, priv.oid, 'SET')
              OR pg_catalog.pg_has_role(rt.oid, priv.oid, 'MEMBER WITH ADMIN OPTION')
            )
       ) AS can_set_privileged_role
     FROM (SELECT 1) AS one
     LEFT JOIN pg_catalog.pg_roles rt ON rt.rolname = $1
     LEFT JOIN pg_catalog.pg_roles tr ON tr.rolname = $2`,
    [runtimeRole, tenantRole],
    { mode: 'object' },
  );
  const roleRow = roleRes.rows[0];
  if (!roleRow?.runtime_exists) {
    violations.push(`principal:${runtimeRole}:missing`);
  } else {
    if (roleRow.rolsuper) violations.push(`principal:${runtimeRole}:superuser`);
    if (roleRow.rolbypassrls) violations.push(`principal:${runtimeRole}:bypassrls`);
    if (roleRow.can_set_privileged_role) {
      violations.push(`principal:${runtimeRole}:can_set_privileged_role`);
    }
    if (!roleRow.tenant_role_oid) violations.push(`principal:${tenantRole}:missing`);
    else {
      if (roleRow.tenant_rolsuper) violations.push(`principal:${tenantRole}:superuser`);
      if (roleRow.tenant_rolbypassrls) violations.push(`principal:${tenantRole}:bypassrls`);
      if (!roleRow.has_set_membership) {
        violations.push(`principal:${runtimeRole}:missing_set_membership:${tenantRole}`);
      }
    }
  }

  // 2. Verify FORCE ROW LEVEL SECURITY and active policy targeting tenantRole.
  for (const entry of options.rlsTables) {
    const schema = pgIdentifier(entry.schema, 'schema');
    const table = physicalName(entry.table, 'table');
    const res = await querier.query<{
      readonly relrowsecurity: boolean;
      readonly relforcerowsecurity: boolean;
      readonly has_tenant_policy: boolean;
    }>(
      `SELECT c.relrowsecurity,
              c.relforcerowsecurity,
              EXISTS(
                SELECT 1
                  FROM pg_catalog.pg_policy p
                  JOIN pg_catalog.pg_roles tr ON tr.rolname = $3
                 WHERE p.polrelid = c.oid
                   AND tr.oid = ANY(p.polroles)
              ) AS has_tenant_policy
         FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p')`,
      [schema, table, tenantRole],
      { mode: 'object' },
    );
    const row = res.rows[0];
    if (!row) {
      violations.push(`rls_table:${schema}.${table}:missing`);
    } else {
      if (!row.relrowsecurity) violations.push(`rls_table:${schema}.${table}:rls_disabled`);
      if (!row.relforcerowsecurity) violations.push(`rls_table:${schema}.${table}:rls_not_forced`);
      if (!row.has_tenant_policy) {
        violations.push(`rls_table:${schema}.${table}:missing_tenant_policy`);
      }
    }
  }

  // 3. Verify regular views explicitly set security_invoker=true (reject NULL, absent, or false).
  for (const entry of options.views ?? []) {
    const schema = pgIdentifier(entry.schema, 'schema');
    const view = physicalName(entry.view, 'view');
    const res = await querier.query<{
      readonly has_invoker: boolean;
    }>(
      `SELECT (c.reloptions IS NOT NULL AND 'security_invoker=true' = ANY(c.reloptions)) AS has_invoker
         FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind = 'v'`,
      [schema, view],
      { mode: 'object' },
    );
    const row = res.rows[0];
    if (!row) {
      violations.push(`view:${schema}.${view}:missing`);
    } else if (!row.has_invoker) {
      violations.push(`view:${schema}.${view}:missing_security_invoker`);
    }
  }

  // 4. Verify cross-tenant materialized views grant NO SELECT privilege to runtime or tenant roles.
  for (const entry of options.crossTenantMaterializedViews ?? []) {
    const schema = pgIdentifier(entry.schema, 'schema');
    const view = physicalName(entry.view, 'view');
    const res = await querier.query<{
      readonly runtime_select: boolean;
      readonly tenant_select: boolean;
    }>(
      `SELECT pg_catalog.has_table_privilege($3, c.oid, 'SELECT') AS runtime_select,
              pg_catalog.has_table_privilege($4, c.oid, 'SELECT') AS tenant_select
         FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind = 'm'`,
      [schema, view, runtimeRole, tenantRole],
      { mode: 'object' },
    );
    const row = res.rows[0];
    if (!row) {
      violations.push(`matview:${schema}.${view}:missing`);
    } else {
      if (row.runtime_select) violations.push(`matview:${schema}.${view}:runtime_select_granted`);
      if (row.tenant_select) violations.push(`matview:${schema}.${view}:tenant_select_granted`);
    }
  }

  const report: RlsVerificationReport = Object.freeze({
    ok: violations.length === 0,
    target,
    violations: Object.freeze(violations),
  });
  if (!report.ok && options.throwOnFailure !== false) {
    throw new DbError('db.rls.denied', { target });
  }
  return report;
}
