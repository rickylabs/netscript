/**
 * @module public/features/db/operations/drizzle-cli-runtime
 *
 * Thin presentation wiring connecting Drizzle PG 18 Cliffy commands to
 * kernel use cases, `--mode auto|aspire|direct` AppHost detection, and
 * structured JSON/human output (zero direct `Deno.*`).
 */

import { join, resolve } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import {
  type DrizzleDbVerb,
  runDrizzleDbOperation,
  type RunDrizzleDbOperationResult,
} from '../../../../kernel/application/database/run-drizzle-db-operation.ts';
import {
  adoptPrismaDatabase,
  type AdoptPrismaDatabasePorts,
  type AdoptPrismaDatabaseResult,
} from '../../../../kernel/application/database/adopt-prisma-database.ts';
import {
  executeAdoptSpaces,
  preflightAdoptDatabase,
} from '../../../../kernel/adapters/database/drizzle/adopt-reconciler.ts';
import {
  applyAdoptWorkspace,
  draftAdoptWorkspace,
} from '../../../../kernel/adapters/database/adoption/workspace/adopt-workspace.ts';
import {
  confineStageDirInsideScratch,
  readDrizzleCliContext,
  readProcessEnv,
  runDrizzleCheck,
  runDrizzleDtoEmit,
  runDrizzleGenerate,
  runDrizzleMigrate,
  runDrizzlePlan,
  runDrizzlePull,
  runDrizzlePush,
  runDrizzleReset,
  runDrizzleSync,
  startPgWebResource,
} from '../../../../kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { assertGovernedDbPolicy, isGovernedDbPolicyActive } from './governed-db-policy.ts';
import {
  diagnoseDrizzleTarget,
  provisionScopedRoles,
  runWorkspaceSeed,
} from '../../../../kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
import { DenoAspireCommandExecutor } from '../../../../kernel/adapters/database/operations/aspire-command-executor.ts';
import { findRunningAppHost } from '../../../../kernel/adapters/database/operations/operation-runner-helpers.ts';
import { DbOperationRunner } from '../../../../kernel/adapters/database/operations/operation-runner.ts';
import type { DbExecutionMode } from '../../../../kernel/adapters/database/operations/select-operation-executor.ts';
import { DbWorkspaceResolver } from '../../../../kernel/adapters/database/workspace-resolver.ts';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { SCAFFOLD_DIRS } from '../../../../kernel/constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../../../kernel/constants/scaffold/scaffold-files.ts';
import type { DbOperation } from '../../../../kernel/domain/db-engine.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import {
  DB_CLI_EXIT_CODES,
  DbCliExitError,
} from '../../../../kernel/domain/errors/db-cli-exit-codes.ts';
import {
  outputText,
  outputWarning,
} from '../../../../kernel/presentation/output/default-output.ts';

const ASPIRE_SUPPORTED_DRIZZLE_VERBS = new Set<DrizzleDbVerb>([
  'plan',
  'generate',
  'migrate',
  'check',
  'status',
  'seed',
  'reset',
  'pull',
  'doctor',
]);

/** Probe whether this project's Aspire AppHost is currently running (non-mutating). */
export async function isProjectAppHostRunning(
  projectRoot: string,
  probe?: (apphostPath: string) => Promise<boolean>,
): Promise<boolean> {
  const apphostPath = join(
    resolve(projectRoot),
    SCAFFOLD_DIRS.ASPIRE_TS,
    SCAFFOLD_FILES.APPHOST_MTS,
  );
  if (probe) return await probe(apphostPath);
  const fs = new DenoFileSystem();
  if (!(await fs.exists(apphostPath))) return false;
  try {
    const executor = new DenoAspireCommandExecutor();
    const out = await executor.output([
      'ps',
      '--format',
      'Json',
      '--non-interactive',
      '--nologo',
    ], {
      cwd: resolve(projectRoot),
    });
    if (out.code !== 0 || !out.stdout.trim()) return false;
    return findRunningAppHost(out.stdout, apphostPath);
  } catch {
    return false;
  }
}

/** Decide whether a Drizzle verb should route through Aspire (`auto` detects running AppHost). */
export async function shouldRouteDrizzleToAspire(options: {
  readonly projectRoot: string;
  readonly verb: DrizzleDbVerb;
  readonly mode?: DbExecutionMode;
  readonly url?: string;
  readonly live?: boolean;
  readonly expectedDigest?: string;
  readonly expectedTarget?: string;
  readonly stageDir?: string;
  readonly readOnly?: boolean;
  readonly governed?: boolean;
  readonly apphostExists?: (apphostPath: string) => Promise<boolean>;
  readonly probeRunningAppHost?: (apphostPath: string) => Promise<boolean>;
}): Promise<boolean> {
  const mode = options.mode ?? 'auto';
  const requiresDirect = options.governed === true ||
    options.expectedDigest !== undefined ||
    options.expectedTarget !== undefined ||
    options.stageDir !== undefined ||
    options.readOnly === true;
  if (requiresDirect) {
    if (mode === 'aspire') {
      throw new DbError('db.policy.denied', { target: options.verb });
    }
    return false;
  }
  if (mode === 'direct' || options.url !== undefined) return false;
  if (
    options.verb === 'dto-emit' || options.verb === 'studio' ||
    options.verb === 'push' || options.verb === 'sync'
  ) {
    return false;
  }
  if (options.verb === 'check' && !options.live) return false;
  if (!ASPIRE_SUPPORTED_DRIZZLE_VERBS.has(options.verb)) return false;

  const apphostPath = join(
    resolve(options.projectRoot),
    SCAFFOLD_DIRS.ASPIRE_TS,
    SCAFFOLD_FILES.APPHOST_MTS,
  );
  const exists = options.apphostExists
    ? await options.apphostExists(apphostPath)
    : await new DenoFileSystem().exists(apphostPath);

  if (mode === 'aspire') {
    if (!exists) {
      throw new ScaffoldValidationError(
        `Cannot execute with --mode aspire: Aspire AppHost (${apphostPath}) was not found.`,
        { apphostPath },
      );
    }
    return true;
  }

  if (!exists) return false;
  return await isProjectAppHostRunning(
    options.projectRoot,
    options.probeRunningAppHost,
  );
}

/** Execute a Drizzle PG 18 CLI verb and emit JSON or human output cleanly. */
export async function executeDrizzleCliVerb(options: {
  readonly verb: DrizzleDbVerb;
  readonly policyVerb?: string;
  readonly projectRoot: string;
  readonly target?: string;
  readonly spaceId?: string;
  readonly migrationName?: string;
  readonly syncAction?: 'pull' | 'push' | 'status';
  readonly mode?: DbExecutionMode;
  readonly live?: boolean;
  readonly readOnly?: boolean;
  readonly requireReadOnly?: boolean;
  readonly expectedDigest?: string;
  readonly expectedTarget?: string;
  readonly stageDir?: string;
  readonly tool?: string;
  readonly url?: string;
  readonly json?: boolean;
  readonly suppressOutput?: boolean;
  readonly autoSeed?: 'on-empty' | 'manual';
  readonly includePluginSpaces?: readonly string[];
}): Promise<RunDrizzleDbOperationResult> {
  const env = readProcessEnv();
  let confinedStageDir = options.stageDir;
  if (
    options.verb === 'pull' &&
    options.stageDir !== undefined &&
    isGovernedDbPolicyActive(env)
  ) {
    confinedStageDir = await confineStageDirInsideScratch(
      options.projectRoot,
      options.stageDir,
    );
  }
  assertGovernedDbPolicy({
    path: ['db', options.policyVerb ?? options.verb],
    args: options.verb === 'sync' && options.syncAction ? [options.syncAction] : undefined,
    env,
    url: options.url,
    expectedDigest: options.expectedDigest,
    expectedTarget: options.expectedTarget,
    stagedReadOnlyPull: options.verb === 'pull' &&
      confinedStageDir !== undefined &&
      options.readOnly === true,
  });

  const routeViaAspire = await shouldRouteDrizzleToAspire({
    projectRoot: options.projectRoot,
    verb: options.verb,
    mode: options.mode,
    url: options.url,
    live: options.live,
    expectedDigest: options.expectedDigest,
    expectedTarget: options.expectedTarget,
    stageDir: confinedStageDir,
    readOnly: options.readOnly,
    governed: isGovernedDbPolicyActive(env),
  });

  if (routeViaAspire) {
    const fs = new DenoFileSystem();
    const resolver = new DbWorkspaceResolver(fs);
    const databases = await resolver.discoverDatabases(
      resolve(options.projectRoot),
    );
    const resolvedTarget = resolver.resolveTarget(databases, options.target);
    const runner = new DbOperationRunner();
    const code = await runner.execute({
      operation: options.verb as DbOperation,
      target: resolvedTarget,
      migrationName: options.migrationName,
      spaceId: options.spaceId,
      interactive: false,
      projectRoot: resolve(options.projectRoot),
    });
    const exitCode = code === 0 ? DB_CLI_EXIT_CODES.OK : DB_CLI_EXIT_CODES.INTERNAL_ERROR;
    const outcome: RunDrizzleDbOperationResult = {
      ok: exitCode === 0,
      exitCode,
      verb: options.verb,
      target: options.target ?? 'main',
      data: { via: 'aspire', exitCode: code },
    };
    if (options.suppressOutput !== true) {
      if (options.json) emitStructuredResult(outcome, true);
      else if (exitCode !== 0) {
        throw new DbCliExitError(
          exitCode,
          `Aspire database ${options.verb} exited with code ${code}`,
        );
      }
    }
    return outcome;
  }

  const ctx = await readDrizzleCliContext({
    projectRoot: options.projectRoot,
    target: options.target,
    url: options.url,
    readOnly: options.readOnly,
    requireReadOnly: options.requireReadOnly,
  });

  // Explicit `netscript db seed` ALWAYS runs in manual mode (never skips in CI/production).
  const effectiveAutoSeed = options.verb === 'seed'
    ? (options.autoSeed ?? 'manual')
    : (options.autoSeed ?? ctx.autoSeed);

  const result = await runDrizzleDbOperation(
    {
      verb: options.verb,
      projectRoot: ctx.projectRoot,
      target: ctx.target,
      engine: ctx.engine,
      mode: ctx.mode,
      workspaceDir: ctx.workspaceDir,
      spaceId: options.spaceId,
      migrationName: options.migrationName,
      syncAction: options.syncAction,
      live: options.live,
      readOnly: options.readOnly,
      expectedDigest: options.expectedDigest,
      expectedTarget: options.expectedTarget,
      physicalTarget: ctx.physicalTarget,
      stageDir: confinedStageDir,
      tool: options.tool,
      autoSeed: effectiveAutoSeed,
      roleScoped: ctx.roleScoped,
      cdcEnabled: ctx.cdcEnabled,
      writerCount: ctx.writerCount,
      includePluginSpaces: options.includePluginSpaces,
      connectionUrl: ctx.connectionUrl,
      syncUrl: ctx.syncUrl,
      authToken: ctx.authToken,
      runtimePassword: ctx.runtimePassword,
      cdcPassword: ctx.cdcPassword,
      defaultTableName: ctx.defaultTableName,
      env: ctx.env,
    },
    {
      plan: runDrizzlePlan,
      async generate(input) {
        const generated = await runDrizzleGenerate(input);
        for (const warning of generated.warnings ?? []) outputWarning(warning);
        return generated;
      },
      migrate: runDrizzleMigrate,
      reset: runDrizzleReset,
      push: runDrizzlePush,
      check: runDrizzleCheck,
      pull: runDrizzlePull,
      sync: runDrizzleSync,
      dtoEmit: runDrizzleDtoEmit,
      provisionRoles: provisionScopedRoles,
      seed: runWorkspaceSeed,
      doctor: diagnoseDrizzleTarget,
      startPgWeb: startPgWebResource,
    },
  );

  if (options.suppressOutput !== true) {
    emitStructuredResult(result, options.json === true);
  }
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
  readonly confirm: AdoptPrismaDatabasePorts['confirm'];
}): Promise<AdoptPrismaDatabaseResult> {
  assertGovernedDbPolicy({
    path: ['db', 'adopt'],
    env: readProcessEnv(),
    url: options.url,
  });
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
      draftWorkspace: draftAdoptWorkspace,
      executeSpaces: executeAdoptSpaces,
      applyWorkspace: applyAdoptWorkspace,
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
