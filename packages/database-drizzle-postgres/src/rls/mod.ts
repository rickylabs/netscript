/**
 * Three-principal PostgreSQL row-level security helpers and live catalog verifiers.
 *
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
 * @module
 */
export {
  buildPrincipalProvisioningSql,
  type PrincipalProvisioningOptions,
  TENANT_ROLE_NAME,
  TENANT_SETTING_KEY,
} from '../domain/principals.ts';
export {
  tenantColumn,
  type TenantColumnOptions,
  tenantIsolation,
  type TenantIsolationOptions,
} from './policy.ts';
export {
  type RlsVerificationOptions,
  type RlsVerificationReport,
  verifyRlsPrincipals,
} from './verify.ts';
