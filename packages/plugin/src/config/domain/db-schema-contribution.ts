/** Database schema file contributed by a plugin. */
export interface DbSchemaContribution {
  /** Path to the contributed schema file. */
  readonly path: string;
  /** Database engine targeted by the schema. */
  readonly engine?: 'postgres' | 'mysql' | 'mssql' | 'sqlite';
}

/** Database dialect targeted by a compiled Drizzle space contribution. */
export type DatabaseSpaceDialect = 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'turso';

/** Engine capability required by a contributed database space. */
export type DatabaseSpaceRequirement = 'rls' | 'cdc' | 'skipLocked';

/** Runtime configuration guard controlling whether a database space is included. */
export interface DatabaseSpaceCondition {
  /** Configuration or environment key evaluated by the host. */
  readonly configKey: string;
  /** Exact value that enables this space contribution. */
  readonly equals: string | boolean;
}

/** Package module and export reference for an auxiliary database hook or seed. */
export interface DatabaseSpaceModuleRef {
  /** Package or subpath specifier resolved by the host. */
  readonly module: string;
  /** Named export inside `module`. */
  readonly export: string;
}

/** Role-scoped SQL privilege grant required by a contributed space. */
export interface SpaceRoleGrant {
  /** Logical database principal granted the listed privileges. */
  readonly role: 'tenant_runtime' | 'service_runtime' | 'replication_reader';
  /** Table name within the contributed space. */
  readonly table: string;
  /** SQL DML privileges granted on `table`. */
  readonly privileges: readonly ('SELECT' | 'INSERT' | 'UPDATE' | 'DELETE')[];
}

/** Compiled Drizzle database space contributed by a plugin manifest. */
export interface DatabaseSpaceContribution {
  /** Unique space identifier (for example, `'ns_auth'` or `'ns_sagas'`). */
  readonly id: string;
  /** Target database dialect for this space binding. */
  readonly dialect: DatabaseSpaceDialect;
  /** Package subpath exporting the compiled space descriptor. */
  readonly module: string;
  /** Exported symbol name inside `module`. */
  readonly export: string;
  /** Optional configuration guard; omitted means the space is always active. */
  readonly when?: DatabaseSpaceCondition;
  /** Other space IDs that must migrate before this space. */
  readonly dependsOn?: readonly string[];
  /** Database engine capabilities required by this space. */
  readonly requires?: readonly DatabaseSpaceRequirement[];
  /** Cross-role table grants required when running with least-privilege principals. */
  readonly grants?: readonly SpaceRoleGrant[];
  /** Optional idempotent seed entrypoint for this space. */
  readonly seed?: DatabaseSpaceModuleRef;
}

/**
 * Evaluate whether a database space contribution is active under the given config map.
 *
 * Spaces without a `when` guard are always enabled. Boolean guards accept either a
 * boolean value or its `'true'` / `'false'` string representation.
 */
export function evaluateDatabaseSpaceCondition(
  contribution: Pick<DatabaseSpaceContribution, 'when'>,
  config: Readonly<Record<string, string | boolean | undefined>>,
): boolean {
  const guard = contribution.when;
  if (!guard) return true;
  const actual = config[guard.configKey];
  if (typeof guard.equals === 'boolean') {
    if (typeof actual === 'boolean') return actual === guard.equals;
    if (typeof actual === 'string') return actual.trim().toLowerCase() === String(guard.equals);
    return false;
  }
  return typeof actual === 'string' && actual.trim() === guard.equals;
}
