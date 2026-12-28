import { sql } from 'drizzle-orm';
import { pgPolicy, pgRole, text, uuid } from 'drizzle-orm/pg-core';
import { pgIdentifier, physicalName } from '../domain/identifiers.ts';
import { TENANT_ROLE_NAME, TENANT_SETTING_KEY } from '../domain/principals.ts';

/** Options for declaring a PostgreSQL tenant discriminator column. */
export interface TenantColumnOptions {
  /** Physical SQL column name. Defaults to `'tenant_id'`. */
  readonly columnName?: string;
  /** Column storage type (`'uuid'` default or `'text'`). */
  readonly type?: 'uuid' | 'text';
}

/** Options for generating a table's tenant isolation `pgPolicy`. */
export interface TenantIsolationOptions {
  /** Policy name in PostgreSQL. Defaults to `'ns_tenant_isolation'`. */
  readonly policyName?: string;
  /** Role targeted by the policy. Defaults to `'netscript_app_tenant'`. */
  readonly roleName?: string;
  /** Tenant column type (`'uuid'` default or `'text'`). */
  readonly type?: 'uuid' | 'text';
}

const defaultTenantRole = pgRole(TENANT_ROLE_NAME).existing();

/**
 * Declare an immutable `tenantId` column (`tenant_id NOT NULL DEFAULT current_setting(...)`)
 * suitable for composite primary keys `(tenant_id, id)` and PostgreSQL logical WAL routing.
 *
 * @param options Optional column name and storage type (`'uuid'` or `'text'`).
 * @returns A column record `{ tenantId }` to spread into `pgSchema(...).table(...)`.
 * @example
 * ```ts
 * import { tenantColumn } from '@netscript/database-drizzle-postgres/rls';
 * import { pgSchema, uuid } from 'drizzle-orm/pg-core';
 * const orders = pgSchema('orders').table('orders', { ...tenantColumn(), id: uuid('id').notNull() });
 * ```
 */
export function tenantColumn(
  options: TenantColumnOptions = {},
): {
  readonly tenantId:
    | ReturnType<(typeof import('drizzle-orm/pg-core'))['uuid']>
    | ReturnType<(typeof import('drizzle-orm/pg-core'))['text']>;
} {
  const columnName = physicalName(options.columnName ?? 'tenant_id', 'columnName');
  const kind = options.type ?? 'uuid';
  if (kind === 'text') {
    return {
      tenantId: text(columnName)
        .notNull()
        .default(sql`pg_catalog.current_setting(${TENANT_SETTING_KEY}, true)`),
    };
  }
  return {
    tenantId: uuid(columnName)
      .notNull()
      .default(sql`pg_catalog.current_setting(${TENANT_SETTING_KEY}, true)::uuid`),
  };
}

/**
 * Emit a Drizzle `pgPolicy` scoped to `netscript_app_tenant` enforcing both `USING` and
 * `WITH CHECK` equality against `current_setting('netscript.tenant_id', true)`.
 *
 * @param table Table columns object containing `tenantId`.
 * @param options Optional policy name, role name, and tenant ID type (`'uuid'` or `'text'`).
 * @returns A Drizzle `PgPolicy` to include in the table's extra-config array.
 * @example
 * ```ts
 * import { tenantColumn, tenantIsolation } from '@netscript/database-drizzle-postgres/rls';
 * import { pgSchema, primaryKey, uuid } from 'drizzle-orm/pg-core';
 * const orders = pgSchema('orders').table(
 *   'orders',
 *   { ...tenantColumn(), id: uuid('id').notNull() },
 *   (t) => [primaryKey({ columns: [t.tenantId, t.id] }), tenantIsolation(t)],
 * );
 * ```
 */
export function tenantIsolation(
  table: { readonly tenantId: InstanceType<(typeof import('drizzle-orm'))['Column']> },
  options: TenantIsolationOptions = {},
): InstanceType<(typeof import('drizzle-orm/pg-core'))['PgPolicy']> {
  const policyName = pgIdentifier(options.policyName ?? 'ns_tenant_isolation', 'policyName');
  const roleName = pgIdentifier(options.roleName ?? TENANT_ROLE_NAME, 'roleName');
  const role = roleName === TENANT_ROLE_NAME ? defaultTenantRole : pgRole(roleName).existing();
  const predicate = (options.type ?? 'uuid') === 'text'
    ? sql`${table.tenantId} = pg_catalog.current_setting(${TENANT_SETTING_KEY}, true)`
    : sql`${table.tenantId} = pg_catalog.current_setting(${TENANT_SETTING_KEY}, true)::uuid`;
  return pgPolicy(policyName, {
    as: 'permissive',
    for: 'all',
    to: role,
    using: predicate,
    withCheck: predicate,
  });
}
