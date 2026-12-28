/**
 * @module kernel/application/database/run-drizzle-db-operation
 *
 * Application use case dispatching the unified Drizzle PostgreSQL 18 CLI verbs
 * (`plan`, `generate`, `migrate`, `push`, `check`, `status`, `seed`, `reset`,
 * `pull`, `dto-emit`, `doctor`, `studio`). Pure orchestration: zero `Deno.*` or `@cliffy/*`.
 */

import { DbError } from '@netscript/database/contracts';
import type { DbEngine } from '../../domain/db-engine.ts';
import { DB_CLI_EXIT_CODES, type DbCliExitCode } from '../../domain/errors/db-cli-exit-codes.ts';

/** Supported unified Drizzle multi-engine CLI verbs. */
export type DrizzleDbVerb =
  | 'plan'
  | 'generate'
  | 'migrate'
  | 'push'
  | 'check'
  | 'status'
  | 'seed'
  | 'reset'
  | 'pull'
  | 'sync'
  | 'dto-emit'
  | 'doctor'
  | 'studio';

/** Request passed from presentation into `runDrizzleDbOperation`. */
export interface RunDrizzleDbOperationRequest {
  readonly verb: DrizzleDbVerb;
  readonly projectRoot: string;
  readonly target: string;
  readonly engine?: DbEngine;
  readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
  readonly workspaceDir: string;
  readonly spaceId?: string;
  readonly migrationName?: string;
  readonly syncAction?: 'pull' | 'push' | 'status';
  readonly live?: boolean;
  readonly readOnly?: boolean;
  readonly expectedDigest?: string;
  readonly expectedTarget?: string;
  readonly physicalTarget?: string;
  readonly stageDir?: string;
  readonly tool?: string;
  readonly autoSeed?: 'on-empty' | 'manual';
  readonly roleScoped?: boolean;
  readonly cdcEnabled?: boolean;
  readonly writerCount?: number;
  readonly includePluginSpaces?: readonly string[];
  readonly connectionUrl?: string;
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly runtimePassword?: string;
  readonly cdcPassword?: string;
  readonly defaultTableName?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

interface KitLikeOutcome {
  readonly status: 'ok' | 'no_changes' | 'missing_hints' | 'error';
}

/** Ports injected by presentation / infrastructure adapters. */
export interface DrizzleDbOperationPorts {
  readonly plan: (input: {
    readonly target: string;
    readonly engine?: DbEngine;
    readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
    readonly syncUrl?: string;
    readonly authToken?: string;
    readonly readOnly?: boolean;
    readonly workspaceDir: string;
    readonly connectionUrl: string;
  }) => Promise<unknown>;
  readonly generate: (input: {
    readonly workspaceDir: string;
    readonly engine?: DbEngine;
    readonly spaceId: string;
    readonly name?: string;
  }) => Promise<KitLikeOutcome>;
  readonly migrate: (input: {
    readonly target: string;
    readonly engine?: DbEngine;
    readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
    readonly syncUrl?: string;
    readonly authToken?: string;
    readonly expectedDigest?: string;
    readonly expectedTarget?: string;
    readonly workspaceDir: string;
    readonly connectionUrl: string;
    readonly beforeApply?: () => Promise<void>;
  }) => Promise<
    {
      readonly schemas: readonly string[];
      readonly applied?: readonly string[];
    }
  >;
  readonly reset: (input: {
    readonly target: string;
    readonly engine?: DbEngine;
    readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
    readonly syncUrl?: string;
    readonly authToken?: string;
    readonly workspaceDir: string;
    readonly connectionUrl: string;
    readonly beforeApply?: () => Promise<void>;
  }) => Promise<
    {
      readonly schemas: readonly string[];
      readonly applied?: readonly string[];
    }
  >;
  readonly push: (input: {
    readonly target: string;
    readonly engine?: DbEngine;
    readonly authToken?: string;
    readonly workspaceDir: string;
    readonly spaceId: string;
    readonly connectionUrl: string;
    readonly env: Readonly<Record<string, string | undefined>>;
  }) => Promise<KitLikeOutcome>;
  readonly check: (input: {
    readonly projectRoot: string;
    readonly target: string;
    readonly engine?: DbEngine;
    readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
    readonly syncUrl?: string;
    readonly authToken?: string;
    readonly workspaceDir: string;
    readonly live: boolean;
    readonly readOnly?: boolean;
    readonly connectionUrl?: string;
    readonly includePluginSpaces?: readonly string[];
  }) => Promise<{ readonly ok: boolean; readonly exitCode: 0 | 4 }>;
  readonly pull: (input: {
    readonly projectRoot?: string;
    readonly target: string;
    readonly engine?: DbEngine;
    readonly authToken?: string;
    readonly workspaceDir: string;
    readonly spaceId: string;
    readonly stageDir?: string;
    readonly readOnly?: boolean;
    readonly connectionUrl: string;
  }) => Promise<KitLikeOutcome>;
  readonly sync?: (input: {
    readonly engine: DbEngine;
    readonly mode?: string;
    readonly target: string;
    readonly connectionUrl: string;
    readonly syncUrl?: string;
    readonly authToken?: string;
    readonly action: 'pull' | 'push' | 'status';
  }) => Promise<unknown>;
  readonly dtoEmit: (input: {
    readonly workspaceDir: string;
    readonly spaceId?: string;
  }) => Promise<unknown>;
  readonly provisionRoles: (input: {
    readonly target: string;
    readonly engine?: DbEngine;
    readonly ownerUrl: string;
    readonly schemas: readonly string[];
    readonly runtimePassword?: string;
    readonly cdcPassword?: string;
    readonly phase?: 'roles' | 'grants' | 'all';
  }) => Promise<void>;
  readonly seed: (input: {
    readonly target: string;
    readonly engine?: DbEngine;
    readonly tursoMode?: 'Local' | 'Sync' | 'External';
    readonly ownerUrl: string;
    readonly workspaceDir?: string;
    readonly tableName: string;
    readonly mode: 'on-empty' | 'manual';
    readonly env: Readonly<Record<string, string | undefined>>;
  }) => Promise<unknown>;
  readonly doctor: (input: {
    readonly target: string;
    readonly engine?: DbEngine;
    readonly mode?: 'Container' | 'External' | 'Local' | 'Sync';
    readonly writerCount?: number;
    readonly ownerUrl: string;
    readonly syncUrl?: string;
    readonly authToken?: string;
    readonly readOnly?: boolean;
    readonly roleScopedExpected: boolean;
    readonly cdcRoleExpected: boolean;
  }) => Promise<{ readonly ok: boolean }>;
  readonly startPgWeb: (input: {
    readonly projectRoot: string;
    readonly target: string;
  }) => Promise<{ readonly exitCode: number; readonly message: string }>;
}

/** Structured outcome returned by `runDrizzleDbOperation`. */
export interface RunDrizzleDbOperationResult {
  readonly ok: boolean;
  readonly exitCode: DbCliExitCode;
  readonly verb: DrizzleDbVerb;
  readonly target: string;
  readonly data: unknown;
}

function requireUrl(request: RunDrizzleDbOperationRequest): string {
  if (!request.connectionUrl) {
    throw new DbError('db.connection.unavailable', { target: request.target });
  }
  return request.connectionUrl;
}

function refuseDevOnlyInCiOrProd(request: RunDrizzleDbOperationRequest): void {
  if (request.env.CI === 'true' || request.env.NETSCRIPT_ENV === 'production') {
    throw new DbError('db.policy.denied', {
      target: request.target,
      ...(request.spaceId ? { space: request.spaceId } : {}),
    });
  }
}

function mapKitOutcome(
  verb: DrizzleDbVerb,
  target: string,
  outcome: KitLikeOutcome,
): RunDrizzleDbOperationResult {
  if (outcome.status === 'ok' || outcome.status === 'no_changes') {
    return {
      ok: true,
      exitCode: DB_CLI_EXIT_CODES.OK,
      verb,
      target,
      data: outcome,
    };
  }
  const exitCode: DbCliExitCode = outcome.status === 'missing_hints'
    ? DB_CLI_EXIT_CODES.FINDINGS
    : DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR;
  return { ok: false, exitCode, verb, target, data: outcome };
}

/** Execute one Drizzle PG 18 CLI verb with deterministic exit codes and policy enforcement. */
export async function runDrizzleDbOperation(
  request: RunDrizzleDbOperationRequest,
  ports: DrizzleDbOperationPorts,
): Promise<RunDrizzleDbOperationResult> {
  const { verb, target, projectRoot, workspaceDir } = request;
  const engine = request.engine ?? 'postgres';

  switch (verb) {
    case 'studio': {
      const tool = request.tool ?? 'pgweb';
      if (tool === 'drizzle-studio' || tool !== 'pgweb' || engine !== 'postgres') {
        throw new DbError('db.capability.unsupported', { target });
      }
      const outcome = await ports.startPgWeb({ projectRoot, target });
      const exitCode: DbCliExitCode = outcome.exitCode === 0
        ? DB_CLI_EXIT_CODES.OK
        : DB_CLI_EXIT_CODES.INTERNAL_ERROR;
      return { ok: exitCode === 0, exitCode, verb, target, data: outcome };
    }
    case 'check': {
      const report = await ports.check({
        projectRoot,
        target,
        engine,
        mode: request.mode,
        syncUrl: request.syncUrl,
        authToken: request.authToken,
        workspaceDir,
        live: request.live === true,
        readOnly: request.readOnly,
        connectionUrl: request.connectionUrl,
        includePluginSpaces: request.includePluginSpaces,
      });
      return {
        ok: report.ok,
        exitCode: report.exitCode,
        verb,
        target,
        data: report,
      };
    }
    case 'dto-emit':
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.dtoEmit({ workspaceDir, spaceId: request.spaceId }),
      };
    case 'generate': {
      const outcome = await ports.generate({
        workspaceDir,
        engine,
        spaceId: request.spaceId ?? 'app',
        name: request.migrationName,
      });
      return mapKitOutcome(verb, target, outcome);
    }
    case 'plan':
    case 'status':
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.plan({
          target,
          engine,
          mode: request.mode,
          syncUrl: request.syncUrl,
          authToken: request.authToken,
          readOnly: request.readOnly,
          workspaceDir,
          connectionUrl: requireUrl(request),
        }),
      };
    case 'migrate':
    case 'reset': {
      if (verb === 'reset') refuseDevOnlyInCiOrProd(request);
      const connectionUrl = requireUrl(request);
      const shouldProvisionRoles =
        (engine === 'postgres' || engine === 'mysql' || engine === 'mssql') &&
        (request.roleScoped || request.runtimePassword !== undefined);
      const beforeApply = engine === 'postgres' && shouldProvisionRoles
        ? async () => {
          await ports.provisionRoles({
            target,
            engine,
            ownerUrl: connectionUrl,
            schemas: [],
            runtimePassword: request.runtimePassword,
            cdcPassword: request.cdcPassword,
            phase: 'roles',
          });
        }
        : undefined;
      const outcome = verb === 'reset'
        ? await ports.reset({
          target,
          engine,
          mode: request.mode,
          syncUrl: request.syncUrl,
          authToken: request.authToken,
          workspaceDir,
          connectionUrl,
          ...(beforeApply ? { beforeApply } : {}),
        })
        : await ports.migrate({
          target,
          engine,
          mode: request.mode,
          syncUrl: request.syncUrl,
          authToken: request.authToken,
          expectedDigest: request.expectedDigest,
          expectedTarget: request.expectedTarget,
          workspaceDir,
          connectionUrl,
          ...(beforeApply ? { beforeApply } : {}),
        });
      if (shouldProvisionRoles) {
        await ports.provisionRoles({
          target,
          engine,
          ownerUrl: connectionUrl,
          schemas: outcome.schemas,
          runtimePassword: request.runtimePassword,
          cdcPassword: request.cdcPassword,
          ...(engine === 'postgres' ? { phase: 'grants' as const } : {}),
        });
      }
      const governed = request.env.NETSCRIPT_DB_GOVERNED_POLICY === '1' ||
        request.env.NETSCRIPT_DB_GOVERNED_POLICY === 'true';
      const seed = !governed && request.autoSeed === 'on-empty' && request.defaultTableName
        ? await ports.seed({
          target,
          engine,
          tursoMode: request.mode === 'Sync' || request.mode === 'External'
            ? request.mode
            : 'Local',
          ownerUrl: connectionUrl,
          workspaceDir,
          tableName: request.defaultTableName,
          mode: 'on-empty',
          env: request.env,
        })
        : undefined;
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: { ...outcome, ...(seed !== undefined ? { seed } : {}) },
      };
    }
    case 'push': {
      refuseDevOnlyInCiOrProd(request);
      const outcome = await ports.push({
        target,
        engine,
        authToken: request.authToken,
        workspaceDir,
        spaceId: request.spaceId ?? 'app',
        connectionUrl: requireUrl(request),
        env: request.env,
      });
      return mapKitOutcome(verb, target, outcome);
    }
    case 'pull': {
      const outcome = await ports.pull({
        projectRoot,
        target,
        engine,
        authToken: request.authToken,
        workspaceDir,
        spaceId: request.spaceId ?? 'app',
        stageDir: request.stageDir,
        readOnly: request.readOnly,
        connectionUrl: requireUrl(request),
      });
      return mapKitOutcome(verb, target, outcome);
    }
    case 'sync': {
      if (engine !== 'turso' || request.mode !== 'Sync' || !ports.sync) {
        throw new DbError('db.capability.unsupported', { target });
      }
      const data = await ports.sync({
        engine,
        mode: request.mode,
        target,
        connectionUrl: requireUrl(request),
        syncUrl: request.syncUrl,
        authToken: request.authToken,
        action: request.syncAction ?? 'pull',
      });
      return { ok: true, exitCode: DB_CLI_EXIT_CODES.OK, verb, target, data };
    }
    case 'seed': {
      if (
        request.expectedTarget !== undefined &&
        request.physicalTarget !== undefined &&
        request.expectedTarget !== request.physicalTarget
      ) {
        throw new DbError('db.policy.denied', { target });
      }
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.seed({
          target,
          engine,
          tursoMode: request.mode === 'Sync' || request.mode === 'External'
            ? request.mode
            : 'Local',
          ownerUrl: requireUrl(request),
          workspaceDir,
          tableName: request.defaultTableName ?? 'example_records',
          mode: request.autoSeed ?? 'manual',
          env: request.env,
        }),
      };
    }
    case 'doctor': {
      const report = await ports.doctor({
        target,
        engine,
        mode: request.mode,
        writerCount: request.writerCount,
        ownerUrl: requireUrl(request),
        syncUrl: request.syncUrl,
        authToken: request.authToken,
        readOnly: request.readOnly,
        roleScopedExpected: request.roleScoped === true,
        cdcRoleExpected: request.cdcEnabled === true,
      });
      return {
        ok: report.ok,
        exitCode: report.ok ? DB_CLI_EXIT_CODES.OK : DB_CLI_EXIT_CODES.FINDINGS,
        verb,
        target,
        data: report,
      };
    }
  }
}
