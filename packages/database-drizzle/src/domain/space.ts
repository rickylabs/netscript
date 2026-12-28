import type { PgExtension } from './extension.ts';
import type { ViewDescriptor } from './view.ts';

/** Engines with a supported space ownership model. */
export type SpaceDialect = 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'turso';

/** One bundled journal entry. The digest covers the SQL after line-ending normalization. */
export interface SpaceMigration {
  /** Unique local step identifier. */
  readonly id: string;
  /** Statement source bundled as a string. */
  readonly sql: string;
  /** Lower-case SHA-256 in hexadecimal. */
  readonly digest: string;
}

/** Schema and policy supplied by a space author. */
export interface SpaceOptions<S extends object = object> {
  /** Exported tables, relations and other schema values. */
  readonly schema: S;
  /** Physical engine. Defaults to PostgreSQL. */
  readonly dialect?: SpaceDialect;
  /** Bind one explicitly adopted PostgreSQL space to public. */
  readonly adoptPublic?: boolean;
  /**
   * Tables in `public` that other software owns. `netscript db check --live` ignores them. Any other
   * table without a definition in `schema` counts as a difference. Only for an adopted space.
   */
  readonly unmanagedTables?: readonly string[];
  /** Required spaces on the same target. */
  readonly dependsOn?: readonly string[];
  /** Require row-level security from the target. */
  readonly rls?: { readonly enabled: boolean };
  /** Ordered journal entries with bundled SQL. */
  readonly migrations?: readonly SpaceMigration[];
  /** Required extensions. Installation needs separate target approval. */
  readonly extensions?: readonly PgExtension[];
  /** Declared views on this target. */
  readonly views?: readonly ViewDescriptor[];
  /** Database trigger names for prefix validation. */
  readonly triggers?: readonly string[];
}

/** Validated ownership metadata for one space. */
export interface DbSpaceDescriptor<S extends object = object> extends SpaceOptions<S> {
  /** Stable ID for dependency and journal resolution. */
  readonly id: string;
  /** Physical engine. */
  readonly dialect: SpaceDialect;
  /** Owned schema name or physical prefix. */
  readonly namespace: string;
  /** Direct dependencies only. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly SpaceMigration[];
  /** Required extensions. */
  readonly extensions: readonly PgExtension[];
  /** Registered view projections. */
  readonly views: readonly ViewDescriptor[];
}
