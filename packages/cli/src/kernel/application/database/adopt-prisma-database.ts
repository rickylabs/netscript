/**
 * @module kernel/application/database/adopt-prisma-database
 *
 * Application use case for `netscript db adopt`:
 * Phase 0 plans the plugin spaces and the workspace without a change (exit 2 when one of them
 * cannot be adopted in full) ->
 * presentation confirmation callback (exit 3 on decline) ->
 * Phase 1 per-space atomic adoption with idempotent resume ->
 * Phase 2 workspace file cutover (strictly after all DB spaces commit).
 */

import { DB_CLI_EXIT_CODES, type DbCliExitCode } from '../../domain/errors/db-cli-exit-codes.ts';
import type {
  AdoptBaseline,
  AdoptSchemaPlan,
  AdoptWorkspaceDraft,
  AdoptWorkspaceRequest,
} from './adopt-schema-plan.ts';

/** Single CHECK constraint violation detected during Phase 0 read-only preflight. */
export interface AdoptCheckViolation {
  readonly space: string;
  readonly table: string;
  readonly constraint: string;
  readonly offendingRows: number;
}

/** Unknown column detected on a plugin table during Phase 0 preflight. */
export interface AdoptUnknownColumn {
  readonly space: string;
  readonly table: string;
  readonly column: string;
}

/** Incompatible column type detected during Phase 0 preflight. */
export interface AdoptIncompatibleColumn {
  readonly space: string;
  readonly table: string;
  readonly column: string;
  readonly actualType: string;
  readonly expectedType: string;
}

/** Table that is in `public` and also in the schema of its space. */
export interface AdoptDuplicateTable {
  readonly space: string;
  readonly table: string;
}

/** Index or constraint of a plugin table that the space does not define. */
export interface AdoptExtraDefinition {
  readonly table: string;
  /** Kind and name, such as `index "a_b_idx"`. */
  readonly definition: string;
  /** Text of the definition in the database. */
  readonly text: string;
}

/** Per-space plan computed during Phase 0 preflight. */
export interface AdoptSpacePlan {
  readonly spaceId: 'ns_auth' | 'ns_sagas' | 'ns_workers' | 'ns_triggers';
  readonly status: 'ready' | 'already_adopted' | 'not_present';
  readonly tablesInPublic: readonly string[];
  readonly tablesInTargetSchema: readonly string[];
  readonly w5OnlyTablesToCreate: readonly string[];
  readonly canonicalDigest: string;
  readonly plannedSql: readonly string[];
  /** Ordered migration IDs still pending application/baselining for this space. */
  readonly pendingMigrationIds?: readonly string[];
  /** Indexes and constraints that the space does not define and that stay on its tables. */
  readonly keptDefinitions?: readonly AdoptExtraDefinition[];
  /** Indexes and constraints that go together with a column that the space does not have. */
  readonly droppedDefinitions?: readonly AdoptExtraDefinition[];
}

/** Complete Phase 0 read-only preflight report. */
export interface AdoptPreflightReport {
  readonly ok: boolean;
  readonly target: string;
  readonly spaces: readonly AdoptSpacePlan[];
  readonly unknownColumns: readonly AdoptUnknownColumn[];
  readonly incompatibleColumns: readonly AdoptIncompatibleColumn[];
  readonly checkViolations: readonly AdoptCheckViolation[];
  readonly duplicateTables: readonly AdoptDuplicateTable[];
  readonly lockNotice: string;
}

/** Summary emitted after Phase 1 commits all ready plugin spaces. */
export interface AdoptExecutionResult {
  readonly target: string;
  readonly adoptedSpaces: readonly string[];
  readonly skippedSpaces: readonly string[];
}

/** Request for `adoptPrismaDatabase`. */
export interface AdoptPrismaDatabaseRequest {
  readonly projectRoot: string;
  readonly target: string;
  readonly ownerUrl: string;
  readonly dryRun?: boolean;
  readonly yes?: boolean;
  readonly skipWorkspaceCutover?: boolean;
}

/** Ports injected into `adoptPrismaDatabase` (zero direct `Deno.*`, `@cliffy/*`, or adapters). */
export interface AdoptPrismaDatabasePorts {
  readonly preflight: (input: {
    readonly target: string;
    readonly ownerUrl: string;
  }) => Promise<AdoptPreflightReport>;
  /** Prepare the workspace change with the text of every file. Nothing is written. */
  readonly draftWorkspace: (request: AdoptWorkspaceRequest) => Promise<AdoptWorkspaceDraft>;
  readonly confirm: (
    preflight: AdoptPreflightReport,
    schema?: AdoptSchemaPlan,
  ) => Promise<boolean>;
  readonly executeSpaces: (input: {
    readonly target: string;
    readonly ownerUrl: string;
    readonly preflight: AdoptPreflightReport;
  }) => Promise<AdoptExecutionResult>;
  /** Write the prepared files, and remove the Prisma files last. */
  readonly applyWorkspace: (
    request: AdoptWorkspaceRequest,
    draft: AdoptWorkspaceDraft,
  ) => Promise<AdoptWorkspaceCutover>;
}

/** Files and journal entry of Phase 2. */
export interface AdoptWorkspaceCutover {
  readonly filesWritten: readonly string[];
  readonly filesRemoved: readonly string[];
  readonly baseline?: AdoptBaseline;
}

/** Structured outcome of `adoptPrismaDatabase`. */
export interface AdoptPrismaDatabaseResult {
  readonly ok: boolean;
  readonly exitCode: DbCliExitCode;
  readonly stage: 'preflight_failed' | 'dry_run' | 'aborted' | 'completed';
  readonly target: string;
  readonly preflight: AdoptPreflightReport;
  /** Plan of the application schema. Absent with `skipWorkspaceCutover`. */
  readonly schema?: AdoptSchemaPlan;
  readonly execution?: AdoptExecutionResult;
  readonly workspaceCutover?: AdoptWorkspaceCutover;
}

/** Execute the 3-phase Prisma -> Drizzle PG 18 adoption pipeline. */
export async function adoptPrismaDatabase(
  request: AdoptPrismaDatabaseRequest,
  ports: AdoptPrismaDatabasePorts,
): Promise<AdoptPrismaDatabaseResult> {
  const { target, ownerUrl, projectRoot } = request;
  const workspace: AdoptWorkspaceRequest = { projectRoot, target, ownerUrl };
  const preflight = await ports.preflight({ target, ownerUrl });
  const draft = request.skipWorkspaceCutover ? undefined : await ports.draftWorkspace(workspace);
  const planned = { target, preflight, ...(draft ? { schema: draft.plan } : {}) };

  if (!preflight.ok || draft?.plan.ok === false) {
    return {
      ok: false,
      exitCode: DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR,
      stage: 'preflight_failed',
      ...planned,
    };
  }
  if (request.dryRun) {
    return { ok: true, exitCode: DB_CLI_EXIT_CODES.OK, stage: 'dry_run', ...planned };
  }
  if (!request.yes && !(await ports.confirm(preflight, draft?.plan))) {
    return {
      ok: false,
      exitCode: DB_CLI_EXIT_CODES.CONFIRMATION_ABORTED,
      stage: 'aborted',
      ...planned,
    };
  }

  const execution = await ports.executeSpaces({ target, ownerUrl, preflight });
  const workspaceCutover = draft
    ? await ports.applyWorkspace(workspace, draft)
    : { filesWritten: [], filesRemoved: [] };
  return {
    ok: true,
    exitCode: DB_CLI_EXIT_CODES.OK,
    stage: 'completed',
    ...planned,
    execution,
    workspaceCutover,
  };
}
