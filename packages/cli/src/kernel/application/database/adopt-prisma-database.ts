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
  CatalogDifference,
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

/** Reason that stops the command before its first change. */
export interface AdoptBlocker {
  /** Space that cannot be adopted. Absent for a reason that concerns the whole database. */
  readonly space?: string;
  readonly table?: string;
  /** What stops the command, and what to do about it. */
  readonly message: string;
}

/** Event trigger of the database that runs for the statements of this command. */
export interface AdoptEventTrigger {
  readonly name: string;
  /** Event, such as `ddl_command_end`. */
  readonly event: string;
  readonly function: string;
}

/** Column, index or constraint of a plugin table that the space does not define. */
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
  /** Definitions of an adopted space that the statements replace, because the plugin has others. */
  readonly differences?: readonly CatalogDifference[];
  /** Definitions that the space does not have and that stay on its tables. */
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
  /** Other reasons that stop the command. */
  readonly blockers: readonly AdoptBlocker[];
  /** Event triggers that run for each statement, also for the ones of this report. */
  readonly eventTriggers: readonly AdoptEventTrigger[];
  /** What the locks mean for the application, and the work that makes them last. */
  readonly lockNotice: string;
}

/** Summary emitted after Phase 1 commits all ready plugin spaces. */
export interface AdoptExecutionResult {
  readonly target: string;
  readonly adoptedSpaces: readonly string[];
  readonly skippedSpaces: readonly string[];
}

/** The database or a file changed after the plan was made. */
export class AdoptPlanChangedError extends Error {
  /** Name what changed. */
  constructor(readonly change: string) {
    super(`${change} changed after the plan was made. Run the command again.`);
    this.name = 'AdoptPlanChangedError';
  }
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
  /** Prisma files that changed after they were converted. They stay until a person removes them. */
  readonly filesKept: readonly string[];
  readonly baseline?: AdoptBaseline;
}

/** Structured outcome of `adoptPrismaDatabase`. */
export interface AdoptPrismaDatabaseResult {
  readonly ok: boolean;
  readonly exitCode: DbCliExitCode;
  readonly stage: 'preflight_failed' | 'dry_run' | 'aborted' | 'plan_changed' | 'completed';
  /** Reason of the stage `plan_changed`, or what is left to do. */
  readonly message?: string;
  readonly target: string;
  readonly preflight: AdoptPreflightReport;
  /** Plan of the application schema. Absent with `skipWorkspaceCutover`. */
  readonly schema?: AdoptSchemaPlan;
  readonly execution?: AdoptExecutionResult;
  readonly workspaceCutover?: AdoptWorkspaceCutover;
}

/** Whether the run would write to the database or to the workspace. */
function hasPendingWork(preflight: AdoptPreflightReport, schema?: AdoptSchemaPlan): boolean {
  return preflight.spaces.some(({ status }) => status === 'ready') ||
    schema?.baseline?.status === 'recorded' ||
    schema?.changes.some(({ action }) => action !== 'keep') === true;
}

/** Execute the 3-phase Prisma -> Drizzle PG 18 adoption pipeline. */
export async function adoptPrismaDatabase(
  request: AdoptPrismaDatabaseRequest,
  ports: AdoptPrismaDatabasePorts,
): Promise<AdoptPrismaDatabaseResult> {
  const { target, ownerUrl, projectRoot } = request;
  const preflight = await ports.preflight({ target, ownerUrl });
  const workspace: AdoptWorkspaceRequest = {
    projectRoot,
    target,
    ownerUrl,
    pluginTables: preflight.spaces.flatMap(({ tablesInPublic, tablesInTargetSchema }) => [
      ...tablesInPublic,
      ...tablesInTargetSchema,
    ]),
  };
  let draft = request.skipWorkspaceCutover ? undefined : await ports.draftWorkspace(workspace);
  const planned = { target, preflight, ...(draft ? { schema: draft.plan } : {}) };
  const stop = (
    exitCode: DbCliExitCode,
    stage: AdoptPrismaDatabaseResult['stage'],
    message?: string,
  ): AdoptPrismaDatabaseResult => ({
    ok: exitCode === DB_CLI_EXIT_CODES.OK,
    exitCode,
    stage,
    ...(message === undefined ? {} : { message }),
    ...planned,
  });

  if (!preflight.ok || draft?.plan.ok === false) {
    return stop(DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR, 'preflight_failed');
  }
  if (request.dryRun) return stop(DB_CLI_EXIT_CODES.OK, 'dry_run');

  let execution: AdoptExecutionResult | undefined;
  try {
    if (!request.yes && hasPendingWork(preflight, draft?.plan)) {
      if (!(await ports.confirm(preflight, draft?.plan))) {
        return stop(DB_CLI_EXIT_CODES.CONFIRMATION_ABORTED, 'aborted');
      }
      // A person can take a while to answer, so the files and the tables are read again.
      const current = draft && await ports.draftWorkspace(workspace);
      if (JSON.stringify(current?.plan) !== JSON.stringify(draft?.plan)) {
        throw new AdoptPlanChangedError('The workspace or the database');
      }
      draft = current;
    }
    execution = await ports.executeSpaces({ target, ownerUrl, preflight });
    const workspaceCutover = draft
      ? await ports.applyWorkspace(workspace, draft)
      : { filesWritten: [], filesRemoved: [], filesKept: [] };
    const result = { ...planned, execution, workspaceCutover };
    if (workspaceCutover.filesKept.length === 0) {
      return { ok: true, exitCode: DB_CLI_EXIT_CODES.OK, stage: 'completed', ...result };
    }
    return {
      ok: false,
      exitCode: DB_CLI_EXIT_CODES.FINDINGS,
      stage: 'completed',
      message: 'Some Prisma files changed after they were converted, so they are still there. ' +
        'Copy the changes to the space "public", delete the files and run the command again.',
      ...result,
    };
  } catch (error) {
    if (!(error instanceof AdoptPlanChangedError)) throw error;
    return {
      ...stop(DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR, 'plan_changed', error.message),
      ...(execution && { execution }),
    };
  }
}
