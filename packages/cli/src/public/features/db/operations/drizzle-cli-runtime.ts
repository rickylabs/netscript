/**
 * @module public/features/db/operations/drizzle-cli-runtime
 *
 * Thin presentation wiring connecting Drizzle PG 18 Cliffy commands to
 * kernel use cases and structured JSON/human output (zero direct `Deno.*`).
 */

import { DbError } from '@netscript/database/contracts';
import {
  type DrizzleDbVerb,
  runDrizzleDbOperation,
  type RunDrizzleDbOperationResult,
} from '../../../../kernel/application/database/run-drizzle-db-operation.ts';
import {
  adoptPrismaDatabase,
  type AdoptPrismaDatabaseResult,
} from '../../../../kernel/application/database/adopt-prisma-database.ts';
import {
  type AdoptPreflightReport,
  executeAdoptSpaces,
  performAdoptWorkspaceCutover,
  preflightAdoptDatabase,
} from '../../../../kernel/adapters/database/drizzle/adopt-reconciler.ts';
import {
  readDrizzleCliContext,
  runDrizzleCheck,
  runDrizzleDtoEmit,
  runDrizzleGenerate,
  runDrizzleMigrate,
  runDrizzlePlan,
  runDrizzlePull,
  runDrizzlePush,
  runDrizzleReset,
  startPgWebResource,
} from '../../../../kernel/adapters/database/drizzle/control-plane-adapter.ts';
import {
  diagnoseDrizzleTarget,
  provisionScopedRoles,
  runWorkspaceSeed,
} from '../../../../kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
import {
  DB_CLI_EXIT_CODES,
  DbCliExitError,
} from '../../../../kernel/domain/errors/db-cli-exit-codes.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';

/** Execute a Drizzle PG 18 CLI verb and emit JSON or human output cleanly. */
export async function executeDrizzleCliVerb(options: {
  readonly verb: DrizzleDbVerb;
  readonly projectRoot: string;
  readonly target?: string;
  readonly spaceId?: string;
  readonly live?: boolean;
  readonly tool?: string;
  readonly url?: string;
  readonly json?: boolean;
  readonly autoSeed?: 'on-empty' | 'manual';
  readonly includePluginSpaces?: readonly string[];
}): Promise<RunDrizzleDbOperationResult> {
  const ctx = await readDrizzleCliContext({
    projectRoot: options.projectRoot,
    target: options.target,
    url: options.url,
  });

  const result = await runDrizzleDbOperation(
    {
      verb: options.verb,
      projectRoot: ctx.projectRoot,
      target: ctx.target,
      workspaceDir: ctx.workspaceDir,
      spaceId: options.spaceId,
      live: options.live,
      tool: options.tool,
      autoSeed: options.autoSeed ?? ctx.autoSeed,
      roleScoped: ctx.roleScoped,
      cdcEnabled: ctx.cdcEnabled,
      includePluginSpaces: options.includePluginSpaces,
      connectionUrl: ctx.connectionUrl,
      runtimePassword: ctx.runtimePassword,
      cdcPassword: ctx.cdcPassword,
      defaultTableName: ctx.defaultTableName,
      env: ctx.env,
    },
    {
      plan: runDrizzlePlan,
      generate: runDrizzleGenerate,
      migrate: runDrizzleMigrate,
      reset: runDrizzleReset,
      push: runDrizzlePush,
      check: runDrizzleCheck,
      pull: runDrizzlePull,
      dtoEmit: runDrizzleDtoEmit,
      provisionRoles: provisionScopedRoles,
      seed: runWorkspaceSeed,
      doctor: diagnoseDrizzleTarget,
      startPgWeb: startPgWebResource,
    },
  );

  emitStructuredResult(result, options.json === true);
  return result;
}

/** Execute `netscript db adopt` with presentation confirmation callback. */
export async function executeDrizzleAdoptCli(options: {
  readonly projectRoot: string;
  readonly target?: string;
  readonly url?: string;
  readonly dryRun?: boolean;
  readonly yes?: boolean;
  readonly skipWorkspaceCutover?: boolean;
  readonly json?: boolean;
  readonly confirm: (preflight: AdoptPreflightReport) => Promise<boolean>;
}): Promise<AdoptPrismaDatabaseResult> {
  const ctx = await readDrizzleCliContext({
    projectRoot: options.projectRoot,
    target: options.target,
    url: options.url,
  });
  if (!ctx.connectionUrl) {
    throw new DbError('db.connection.unavailable', { target: ctx.target });
  }

  const result = await adoptPrismaDatabase(
    {
      projectRoot: ctx.projectRoot,
      target: ctx.target,
      ownerUrl: ctx.connectionUrl,
      dryRun: options.dryRun,
      yes: options.yes,
      skipWorkspaceCutover: options.skipWorkspaceCutover,
    },
    {
      preflight: preflightAdoptDatabase,
      confirm: options.confirm,
      executeSpaces: executeAdoptSpaces,
      cutoverWorkspace: performAdoptWorkspaceCutover,
    },
  );

  emitStructuredResult(result, options.json === true);
  return result;
}

/** Emit strictly one JSON document when `--json` is set, or pretty text, raising exit code if non-zero. */
export function emitStructuredResult(
  result: { readonly ok: boolean; readonly exitCode: 0 | 1 | 2 | 3 | 4 },
  json: boolean,
): void {
  outputText(json ? JSON.stringify(result) : JSON.stringify(result, null, 2));
  if (result.exitCode !== DB_CLI_EXIT_CODES.OK) {
    throw new DbCliExitError(
      result.exitCode,
      `Database command exited with code ${result.exitCode}`,
      { silent: json },
    );
  }
}
