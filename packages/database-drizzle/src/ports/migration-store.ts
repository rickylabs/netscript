import type { ConcurrentIndexStatement } from '../domain/migration-mode.ts';

/** Version and namespace requirements for a PostgreSQL extension. */
export interface ExtensionRequirement {
  /** Extension identifier. */
  readonly name: string;
  /** Exact version if the application pins one. */
  readonly version?: string;
  /** Required physical namespace, if pinned. */
  readonly schema?: string;
}

/** Operator approval is separate from a space declaration. */
export interface ApprovedExtension extends ExtensionRequirement {
  /** Only accept an existing installation when true. */
  readonly preProvisioned?: boolean;
}

/** Read-only migration projection of a validated space. */
export interface MigrationSpace {
  /** Logical database space. */
  readonly id: string;
  /** Physical schema. */
  readonly namespace: string;
  /** Physical engine, checked before using the PostgreSQL lexer. */
  readonly dialect: string;
  /** True for the single adopted public schema. */
  readonly adoptPublic?: boolean;
  /** All dependencies must be selected. */
  readonly dependsOn: readonly string[];
  /** Required extensions for this schema. */
  readonly extensions: readonly ExtensionRequirement[];
  /** Authoritative journal order with immutable UTF-8 content digests. */
  readonly migrations: readonly {
    readonly id: string;
    readonly sql: string;
    readonly digest: string;
  }[];
}

/** Physical schema snapshot. Missing journals read as an empty list without creating a table. */
export interface MigrationState {
  /** Adapter's SHA-256 fingerprint of the live catalog. */
  readonly catalogDigest: string;
  /** Whether the registered schema matches the catalog. */
  readonly matchesSchema: boolean;
  /** Ordered entries from this schema's __ns_migrations. */
  readonly journal: readonly {
    readonly id: string;
    readonly digest: string;
    readonly appliedAt: string;
  }[];
}

/** One exact installation under the migration owner. */
export interface ExtensionInstall {
  /** Extension name. */
  readonly name: string;
  /** Exact selected version. */
  readonly version: string;
  /** Exact physical namespace. */
  readonly schema: string;
}

/** Live installed or available extension returned by the migration principal. */
export interface ExtensionState {
  /** Exact installed or proposed version. */
  readonly version: string;
  /** Actual namespace or intended namespace for a new installation. */
  readonly schema: string;
  /** Whether the extension already exists. */
  readonly installed: boolean;
  /** Verified usage or installation privileges as appropriate. */
  readonly permitted: boolean;
}

/** Read-only target access for planning, verification and recovery. */
export interface MigrationReader {
  /** Inspect a physical schema and journal without changing either. */
  inspect(namespace: string): Promise<MigrationState>;
  /** Resolve a requirement against the target. Return undefined when unavailable. */
  extension(requirement: ExtensionRequirement): Promise<ExtensionState | undefined>;
}

/** Execution permitted only for the lifetime of the target lock. */
export interface MigrationSession extends MigrationReader {
  /** Quote identifiers, restrict search_path and provision exactly the approved version. */
  install(extension: ExtensionInstall, signal?: AbortSignal): Promise<void>;
  /** Execute the statements and append ID, digest and timestamp in one atomic commit
   * on transactional-DDL engines (PostgreSQL, SQL Server, SQLite, Turso).
   * On non-transactional-DDL engines (MySQL, where DDL commits implicitly), adapters
   * persist a `pending` journal row before DDL, mark it `applied` on completion, and
   * leave the `pending` row + throw `db.tx.unknown_commit_outcome` on mid-step failure
   * so subsequent `inspect` calls refuse further applies until explicit recovery.
   * A step with `concurrent` runs its statement outside a transaction. The journal entry
   * follows after the store has checked that the index is complete. Resolve with
   * `already-built` when an earlier run had built the index and only the entry was missing.
   * Resolve only after acknowledgment. Reject uncertain outcomes with db.tx.unknown_commit_outcome.
   */
  commit(step: MigrationStep, signal?: AbortSignal): Promise<void | 'already-built'>;
}

/** A validated statement list from the local bundle. */
export interface MigrationStep {
  /** Physical namespace owning the journal. */
  readonly namespace: string;
  /** Local journal ID. */
  readonly id: string;
  /** Verified normalized SQL digest. */
  readonly digest: string;
  /** Complete ordered statements for a single migration. */
  readonly statements: readonly string[];
  /** Set when the only statement runs outside a transaction. PostgreSQL only. */
  readonly concurrent?: ConcurrentIndexStatement;
}

/** Target-bound storage implementation. */
export interface MigrationStore extends MigrationReader {
  /** Explicit logical target. */
  readonly target: string;
  /** Serialize against other migrators and always release the lock on exit. */
  withLock<T>(work: (session: MigrationSession) => Promise<T>, signal?: AbortSignal): Promise<T>;
}

/** Application registration used to create one target's migration port. */
export interface MigrationRegistration {
  /** Explicit target that must match the store. */
  readonly target: string;
  /** Spaces already validated at the composition root. */
  readonly spaces: readonly MigrationSpace[];
  /** Operator-controlled extension allowlist. */
  readonly approvedExtensions?: readonly ApprovedExtension[];
  /** Adapter providing durable target I/O. */
  readonly store: MigrationStore;
}
