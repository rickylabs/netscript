/**
 * @module public/features/db/operations/drizzle-verb-commands
 *
 * Presentation Cliffy subcommands for the unified Drizzle PostgreSQL 18 CLI verbs:
 * `plan`, `check`, `push`, `pull`, `dto-emit`, and `doctor`.
 */

import { Command } from '@cliffy/command';
import {
  assertNoConflictingTargetFlags,
} from '../../../../kernel/adapters/database/drizzle/control-plane-adapter.ts';
import type { DbExecutionMode } from '../../../../kernel/adapters/database/operations/select-operation-executor.ts';
import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import type { DbOperationCommandDependencies } from './db-operation-command.ts';
import { executeDrizzleCliVerb } from './drizzle-cli-runtime.ts';

interface CommonVerbOptions {
  readonly db?: string;
  readonly target?: string;
  readonly projectRoot?: string;
  readonly mode?: string;
  readonly url?: string;
  readonly json?: boolean;
  readonly space?: string;
  readonly live?: boolean;
  readonly readOnly?: boolean;
  readonly requireReadOnly?: boolean;
  readonly stageDir?: string;
  readonly includePluginSpace?: string[];
}

function resolveTargetArg(options: CommonVerbOptions): string | undefined {
  return assertNoConflictingTargetFlags(options.db, options.target);
}

function parseModeOption(raw: string | undefined): DbExecutionMode | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'auto' || raw === 'aspire' || raw === 'direct') return raw;
  throw new Error('--mode must be one of: auto, aspire, direct');
}

/** Create `netscript db plan`. */
export function createDbPlanCommand(
  deps: DbOperationCommandDependencies,
): CliffyCommand {
  return new Command()
    .name('plan')
    .description(
      'Preview pending PostgreSQL 18 migrations without mutating the database',
    )
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option('--project-root <path:string>', 'Project root directory')
    .option(
      '--mode <mode:string>',
      'Execution routing mode (auto | aspire | direct)',
    )
    .option('--url <url:string>', 'Explicit PostgreSQL connection URL override')
    .option(
      '--read-only',
      'Prefer read-only database credentials and read-only session posture',
      { default: false },
    )
    .option(
      '--require-read-only',
      'Fail closed unless a dedicated read-only database credential is configured',
      { default: false },
    )
    .option('--json', 'Emit a single machine-readable JSON document', {
      default: false,
    })
    .action(async (options: CommonVerbOptions): Promise<void> => {
      await executeDrizzleCliVerb({
        verb: 'plan',
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: resolveTargetArg(options),
        mode: parseModeOption(options.mode),
        url: options.url,
        readOnly: options.readOnly,
        requireReadOnly: options.requireReadOnly,
        json: options.json,
      });
    });
}

/** Create `netscript db check [--live]`. */
export function createDbCheckCommand(
  deps: DbOperationCommandDependencies,
): CliffyCommand {
  return new Command()
    .name('check')
    .description(
      'Validate Drizzle space DAG, digests, snapshots, and optional live catalog drift',
    )
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option('--project-root <path:string>', 'Project root directory')
    .option(
      '--mode <mode:string>',
      'Execution routing mode (auto | aspire | direct)',
    )
    .option(
      '--live',
      'Compare live pg_catalog against committed snapshots and journals',
      {
        default: false,
      },
    )
    .option(
      '--include-plugin-space <space:string>',
      'Include a first-party plugin space in live check',
      { collect: true },
    )
    .option('--url <url:string>', 'Explicit PostgreSQL connection URL override')
    .option(
      '--read-only',
      'Prefer read-only database credentials and read-only session posture',
      { default: false },
    )
    .option(
      '--require-read-only',
      'Fail closed unless a dedicated read-only database credential is configured',
      { default: false },
    )
    .option('--json', 'Emit a single machine-readable JSON document', {
      default: false,
    })
    .action(async (options: CommonVerbOptions): Promise<void> => {
      await executeDrizzleCliVerb({
        verb: 'check',
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: resolveTargetArg(options),
        mode: parseModeOption(options.mode),
        live: options.live,
        includePluginSpaces: options.includePluginSpace,
        url: options.url,
        readOnly: options.readOnly,
        requireReadOnly: options.requireReadOnly,
        json: options.json,
      });
    });
}

/** Create `netscript db push` (development-only; refuses CI and production). */
export function createDbPushCommand(
  deps: DbOperationCommandDependencies,
): CliffyCommand {
  return new Command()
    .name('push')
    .description(
      'Push local Drizzle schema directly to a dev database (refused in CI/production)',
    )
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option(
      '--space <space:string>',
      'Target Drizzle space id (defaults to "app")',
    )
    .option('--project-root <path:string>', 'Project root directory')
    .option(
      '--mode <mode:string>',
      'Execution routing mode (auto | aspire | direct)',
    )
    .option('--url <url:string>', 'Explicit PostgreSQL connection URL override')
    .option('--json', 'Emit a single machine-readable JSON document', {
      default: false,
    })
    .action(async (options: CommonVerbOptions): Promise<void> => {
      await executeDrizzleCliVerb({
        verb: 'push',
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: resolveTargetArg(options),
        spaceId: options.space,
        mode: parseModeOption(options.mode),
        url: options.url,
        json: options.json,
      });
    });
}

/** Create `netscript db pull`. */
export function createDbPullCommand(
  deps: DbOperationCommandDependencies,
): CliffyCommand {
  return new Command()
    .name('pull')
    .description('Introspect a live PostgreSQL 18 schema via Drizzle Kit')
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option(
      '--space <space:string>',
      'Target Drizzle space id (defaults to "app")',
    )
    .option('--project-root <path:string>', 'Project root directory')
    .option(
      '--mode <mode:string>',
      'Execution routing mode (auto | aspire | direct)',
    )
    .option(
      '--stage-dir <path:string>',
      'Write normalized pulled files into a confined staging directory without touching workspace spaces',
    )
    .option(
      '--read-only',
      'Prefer read-only database credentials and read-only session posture',
      { default: false },
    )
    .option(
      '--require-read-only',
      'Fail closed unless a dedicated read-only database credential is configured',
      { default: false },
    )
    .option('--url <url:string>', 'Explicit PostgreSQL connection URL override')
    .option('--json', 'Emit a single machine-readable JSON document', {
      default: false,
    })
    .action(async (options: CommonVerbOptions): Promise<void> => {
      await executeDrizzleCliVerb({
        verb: 'pull',
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: resolveTargetArg(options),
        spaceId: options.space,
        stageDir: options.stageDir,
        mode: parseModeOption(options.mode),
        url: options.url,
        readOnly: options.readOnly,
        requireReadOnly: options.requireReadOnly,
        json: options.json,
      });
    });
}

/** Create `netscript db dto-emit`. */
export function createDbDtoEmitCommand(
  deps: DbOperationCommandDependencies,
): CliffyCommand {
  return new Command()
    .name('dto-emit')
    .description(
      'Emit standalone pure-Zod DTO modules from Drizzle space schemas',
    )
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option(
      '--space <space:string>',
      'Single space id to emit (defaults to all spaces)',
    )
    .option('--project-root <path:string>', 'Project root directory')
    .option('--json', 'Emit a single machine-readable JSON document', {
      default: false,
    })
    .action(async (options: CommonVerbOptions): Promise<void> => {
      await executeDrizzleCliVerb({
        verb: 'dto-emit',
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: resolveTargetArg(options),
        spaceId: options.space,
        json: options.json,
      });
    });
}

/** Create `netscript db doctor`. */
export function createDbDoctorCommand(
  deps: DbOperationCommandDependencies,
): CliffyCommand {
  return new Command()
    .name('doctor')
    .description(
      'Diagnose database engine version, replication/WAL health, scoped roles, and local writer topology',
    )
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option('--project-root <path:string>', 'Project root directory')
    .option(
      '--mode <mode:string>',
      'Execution routing mode (auto | aspire | direct)',
    )
    .option('--url <url:string>', 'Explicit database connection URL override')
    .option(
      '--read-only',
      'Prefer read-only database credentials and read-only session posture',
      { default: false },
    )
    .option(
      '--require-read-only',
      'Fail closed unless a dedicated read-only database credential is configured',
      { default: false },
    )
    .option('--json', 'Emit a single machine-readable JSON document', {
      default: false,
    })
    .action(async (options: CommonVerbOptions): Promise<void> => {
      await executeDrizzleCliVerb({
        verb: 'doctor',
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: resolveTargetArg(options),
        mode: parseModeOption(options.mode),
        url: options.url,
        readOnly: options.readOnly,
        requireReadOnly: options.requireReadOnly,
        json: options.json,
      });
    });
}

/** Create `netscript db sync [pull|push|status]` for Turso embedded replicas (`Mode: 'Sync'`). */
export function createDbSyncCommand(
  deps: DbOperationCommandDependencies,
): CliffyCommand {
  return new Command()
    .name('sync')
    .arguments('[action:string]')
    .description(
      'Synchronize a Turso embedded replica (pull | push | status) with its remote primary',
    )
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option('--project-root <path:string>', 'Project root directory')
    .option('--url <url:string>', 'Explicit local replica path/URL override')
    .option('--json', 'Emit a single machine-readable JSON document', {
      default: false,
    })
    .action(async (options: CommonVerbOptions, rawAction?: string): Promise<void> => {
      const action = rawAction === undefined || rawAction === 'pull'
        ? 'pull'
        : rawAction === 'push' || rawAction === 'status'
        ? rawAction
        : (() => {
          throw new Error('sync action must be one of: pull, push, status');
        })();
      await executeDrizzleCliVerb({
        verb: 'sync',
        syncAction: action,
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: resolveTargetArg(options),
        url: options.url,
        json: options.json,
      });
    });
}
