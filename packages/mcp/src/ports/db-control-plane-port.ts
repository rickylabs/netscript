/** Static inventory summary for one Drizzle database space on disk. */
export interface DbSpaceSummary {
  /** Space directory identifier (for example `'main'` or `'auth'`). */
  readonly id: string;
  /** Whether `schema.ts` exists in this space directory. */
  readonly hasSchema: boolean;
  /** Whether `snapshot.json` exists in this space directory. */
  readonly hasSnapshot: boolean;
  /** Whether `migrations.generated.ts` exists in this space directory. */
  readonly hasMigrationsModule: boolean;
  /** Number of `migrations/<id>/migration.sql` files discovered in this space. */
  readonly migrationCount: number;
}

/** Static inventory summary for one configured database target. */
export interface DbTargetSummary {
  /** Configuration key from `appsettings.json` (for example `'Default'`). */
  readonly configKey: string;
  /** Logical database name. */
  readonly name: string;
  /** Configured database driver (`'drizzle'`, `'legacy-prisma'`, or `'unknown'`). */
  readonly driver: string;
  /** Configured SQL engine (`'postgres'`, `'sqlite'`, `'turso'`, `'mysql'`, `'mssql'`). */
  readonly engine: string;
  /** Credential-free physical target fingerprint derived from workspace config or runtime URL. */
  readonly physicalTarget: string;
  /** Whether three-principal `RoleScoped` mode is configured on this target. */
  readonly roleScoped: boolean;
  /** Ordered database spaces found for this target. */
  readonly spaces: readonly DbSpaceSummary[];
}

/** One pending migration item returned by `db plan`. */
export interface DbPlannedMigrationSummary {
  /** Owning database space identifier. */
  readonly spaceId: string;
  /** Deterministic migration identifier. */
  readonly id: string;
  /** SHA-256 checksum of the migration SQL. */
  readonly checksum: string;
  /** Number of SQL statements in this migration. */
  readonly statementCount: number;
}

/** Result returned by `DbControlPlanePort.plan`. */
export interface DbPlanSnapshot {
  /** Resolved target config key. */
  readonly target: string;
  /** Credential-free physical target fingerprint reported by the connecting runtime. */
  readonly physicalTarget: string;
  /** SHA-256 digest of the ordered pending migration plan (`planHash`). */
  readonly planHash: string;
  /** Baseline schema digest before applying pending migrations. */
  readonly baselineDigest: string;
  /** Ordered database space identifiers included in the plan. */
  readonly spaceIds: readonly string[];
  /** Ordered pending migration summaries. */
  readonly migrations: readonly DbPlannedMigrationSummary[];
  /** Combined ordered SQL text for pending migrations (unsanitized raw SQL; boundary wraps & sanitizes). */
  readonly sqlText: string;
}

/** Result returned by `DbControlPlanePort.check`. */
export interface DbCheckSnapshot {
  /** Resolved target config key. */
  readonly target: string;
  /** Credential-free physical target fingerprint. */
  readonly physicalTarget: string;
  /** Overall check status. */
  readonly status: 'pass' | 'fail';
  /** True when schema/snapshot/database drift was detected. */
  readonly driftDetected: boolean;
  /** Raw diagnostic output (sanitized & wrapped at the application boundary). */
  readonly diagnosticsText: string;
  /** Concise human-readable status summary. */
  readonly summary: string;
}

/** Result returned by `DbControlPlanePort.exportDdl`. */
export interface DbExportDdlSnapshot {
  /** Resolved target config key. */
  readonly target: string;
  /** Credential-free physical target fingerprint. */
  readonly physicalTarget: string;
  /** Included space identifiers. */
  readonly spaceIds: readonly string[];
  /** SHA-256 hex digest of the exported DDL text. */
  readonly ddlHash: string;
  /** Complete exported DDL text (boundary sanitizes, wraps, and cursor-pages). */
  readonly ddlText: string;
}

/** Result returned by `DbControlPlanePort.generate`. */
export interface DbGenerateResult {
  /** Resolved target config key. */
  readonly target: string;
  /** Credential-free physical target fingerprint. */
  readonly physicalTarget: string;
  /** Execution status. */
  readonly status: 'pass' | 'fail';
  /** Concise summary. */
  readonly summary: string;
  /** Sanitized bounded command output tail. */
  readonly outputTail: string;
}

/** Result returned by `DbControlPlanePort.migrate`. */
export interface DbMigrateResult {
  /** Resolved target config key. */
  readonly target: string;
  /** Credential-free physical target fingerprint. */
  readonly physicalTarget: string;
  /** Verified plan digest applied against the database. */
  readonly planHash: string;
  /** Execution status. */
  readonly status: 'pass' | 'fail';
  /** Number of migrations applied. */
  readonly appliedCount: number;
  /** Concise summary. */
  readonly summary: string;
  /** Sanitized bounded command output tail. */
  readonly outputTail: string;
}

/** Result returned by staging a `db pull` under confined scratch storage. */
export interface DbPullStageSnapshot {
  /** Resolved target config key. */
  readonly target: string;
  /** Credential-free physical target fingerprint. */
  readonly physicalTarget: string;
  /** Target space identifier. */
  readonly space: string;
  /** Validated single-segment staging identifier. */
  readonly stageId: string;
  /** Workspace-relative destination directory where approved files will install. */
  readonly destinationDir: string;
  /** SHA-256 digest over `(destinationDir, destinationBaselineHash, sorted (relPath, bytes))`. */
  readonly stagedDiffHash: string;
  /** Relative paths of all staged files. */
  readonly files: readonly string[];
  /** Unified reviewable diff text (boundary sanitizes, wraps, and cursor-pages). */
  readonly diffText: string;
}

/** Result returned after installing an approved staged `db pull`. */
export interface DbPullInstallResult {
  /** Resolved target config key. */
  readonly target: string;
  /** Credential-free physical target fingerprint. */
  readonly physicalTarget: string;
  /** Target space identifier. */
  readonly space: string;
  /** Consumed staging identifier. */
  readonly stageId: string;
  /** Workspace-relative destination directory written. */
  readonly destinationDir: string;
  /** Re-verified SHA-256 staged diff digest that matched approval and exact written bytes. */
  readonly stagedDiffHash: string;
  /** Relative paths installed into `destinationDir`. */
  readonly files: readonly string[];
}

/** Server-derived artifact metadata used to verify `confirm`-tier `execute_command` calls. */
export interface DbCommandArtifactContext {
  /** Credential-free physical target fingerprint. */
  readonly physicalTarget: string;
  /** Artifact category expected in the approval binding. */
  readonly artifactKind: 'planHash' | 'stagedDiffHash' | 'commandArgsHash';
  /** Server-derived SHA-256 artifact hash. */
  readonly artifactHash: string;
  /** Optional CLI flags injected by the server to bind runtime execution (for example `--expected-digest`). */
  readonly enforcedArgs?: readonly string[];
}

/** Port abstracting Drizzle workspace inspection, control-plane execution, and confined pull staging. */
export interface DbControlPlanePort {
  /** Resolved canonical project root bound to this MCP server. */
  readonly projectRoot: string;
  /** Statically inspect configured database targets and Drizzle spaces on disk. */
  inspectSpaces(input?: { readonly target?: string }): Promise<readonly DbTargetSummary[]>;
  /** Compute a read-only migration plan, `planHash`, and ordered SQL statements. */
  plan(input?: { readonly target?: string }): Promise<DbPlanSnapshot>;
  /** Run a read-only schema/migration drift check against the target. */
  check(input?: { readonly target?: string }): Promise<DbCheckSnapshot>;
  /** Statically export ordered migration DDL from workspace spaces. */
  exportDdl(input?: {
    readonly target?: string;
    readonly space?: string;
  }): Promise<DbExportDdlSnapshot>;
  /** Compute server-derived `commandArgsHash` and target fingerprint for `db generate`. */
  prepareGenerate(input: {
    readonly target?: string;
    readonly space?: string;
    readonly name?: string;
    readonly argsDigest: string;
  }): Promise<DbCommandArtifactContext>;
  /** Execute an approved `db generate` operation. */
  generate(input: {
    readonly target?: string;
    readonly name?: string;
    readonly expectedTarget: string;
  }): Promise<DbGenerateResult>;
  /** Execute an approved `db migrate` operation pinned to `expectedDigest` and `expectedTarget`. */
  migrate(input: {
    readonly target?: string;
    readonly expectedDigest: string;
    readonly expectedTarget: string;
  }): Promise<DbMigrateResult>;
  /** Stage `db pull` output inside `.netscript/scratch/db-pull/<stageId>/` without writing workspace files. */
  stagePull(input: {
    readonly target?: string;
    readonly space?: string;
    readonly stageId?: string;
  }): Promise<DbPullStageSnapshot>;
  /** Inspect an already staged pull and recompute `stagedDiffHash` from current disk state. */
  inspectStagedPull(input: {
    readonly stageId: string;
    readonly target?: string;
    readonly space?: string;
  }): Promise<DbPullStageSnapshot>;
  /** Verify `expectedDiffHash` against exact in-memory staged bytes + destination baseline and install atomically. */
  installStagedPull(input: {
    readonly stageId: string;
    readonly target?: string;
    readonly space?: string;
    readonly expectedDiffHash: string;
  }): Promise<DbPullInstallResult>;
  /** Compute server-derived artifact binding for a `confirm`-tier CLI command invoked via `execute_command`. */
  deriveCommandArtifact(input: {
    readonly path: readonly string[];
    readonly args: readonly string[];
    readonly argsDigest: string;
  }): Promise<DbCommandArtifactContext>;
}
