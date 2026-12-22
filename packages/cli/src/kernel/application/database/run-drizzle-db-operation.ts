/**
 * @module kernel/application/database/run-drizzle-db-operation
 *
 * Application use case orchestrating unified Drizzle PostgreSQL 18 CLI verbs
 * with zero direct `Deno.*` or `@cliffy/*` imports.
 */

import { DbError } from '@netscript/database/contracts';
import { DB_CLI_EXIT_CODES, type DbCliExitCode } from '../../domain/errors/db-cli-exit-codes.ts';

/** Drizzle CLI verb supported by the application orchestrator. */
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
  | 'dto-emit'
  | 'doctor'
  | 'studio';

/** Request for executing one Drizzle PostgreSQL 18 database verb. */
export interface RunDrizzleDbOperationRequest {
  readonly verb: DrizzleDbVerb;
  readonly projectRoot: string;
  readonly target: string;
  readonly workspaceDir: string;
  readonly spaceId?: string;
  readonly live?: boolean;
  readonly tool?: string;
  readonly mode?: 'auto' | 'aspire' | 'direct';
  readonly autoSeed?: 'on-empty' | 'manual';
  readonly roleScoped?: boolean;
  readonly cdcEnabled?: boolean;
  readonly includePluginSpaces?: readonly string[];
  readonly connectionUrl?: string;
  readonly runtimePassword?: string;
  readonly cdcPassword?: string;
  readonly defaultTableName?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Structured result returned to the presentation layer for JSON or human output. */
export interface RunDrizzleDbOperationResult {
  readonly ok: boolean;
  readonly exitCode: DbCliExitCode;
  readonly verb: DrizzleDbVerb;
  readonly target: string;
  readonly data: unknown;
}

type MigrateOutcome = {
  readonly plan: unknown;
  readonly receipt: unknown;
  readonly schemas: readonly string[];
};

/** Ports required by `runDrizzleDbOperation`. */
export interface DrizzleDbOperationPorts {
  readonly plan: (
    i: { readonly target: string; readonly workspaceDir: string; readonly connectionUrl: string },
  ) => Promise<unknown>;
  readonly generate: (
    i: { readonly workspaceDir: string; readonly spaceId: string },
  ) => Promise<unknown>;
  readonly migrate: (
    i: { readonly target: string; readonly workspaceDir: string; readonly connectionUrl: string },
  ) => Promise<MigrateOutcome>;
  readonly reset: (
    i: { readonly target: string; readonly workspaceDir: string; readonly connectionUrl: string },
  ) => Promise<MigrateOutcome>;
  readonly push: (
    i: {
      readonly target: string;
      readonly workspaceDir: string;
      readonly spaceId: string;
      readonly connectionUrl: string;
      readonly env: Readonly<Record<string, string | undefined>>;
    },
  ) => Promise<unknown>;
  readonly check: (
    i: {
      readonly projectRoot: string;
      readonly target: string;
      readonly workspaceDir: string;
      readonly live: boolean;
      readonly connectionUrl?: string;
      readonly includePluginSpaces?: readonly string[];
    },
  ) => Promise<{ readonly ok: boolean; readonly exitCode: 0 | 4 }>;
  readonly pull: (
    i: { readonly target: string; readonly spaceId: string; readonly connectionUrl: string },
  ) => Promise<unknown>;
  readonly dtoEmit: (
    i: { readonly workspaceDir: string; readonly spaceId?: string },
  ) => Promise<unknown>;
  readonly provisionRoles: (
    i: {
      readonly target: string;
      readonly ownerUrl: string;
      readonly schemas: readonly string[];
      readonly runtimePassword?: string;
      readonly cdcPassword?: string;
    },
  ) => Promise<void>;
  readonly seed: (
    i: {
      readonly target: string;
      readonly ownerUrl: string;
      readonly tableName: string;
      readonly mode: 'on-empty' | 'manual';
      readonly env: Readonly<Record<string, string | undefined>>;
    },
  ) => Promise<unknown>;
  readonly doctor: (
    i: {
      readonly target: string;
      readonly ownerUrl: string;
      readonly roleScopedExpected: boolean;
      readonly cdcRoleExpected: boolean;
    },
  ) => Promise<{ readonly ok: boolean }>;
  readonly startPgWeb: (
    i: { readonly projectRoot: string; readonly target: string },
  ) => Promise<{ readonly exitCode: number; readonly message: string }>;
}

function requireUrl(request: RunDrizzleDbOperationRequest): string {
  if (!request.connectionUrl) {
    throw new DbError('db.connection.unavailable', { target: request.target });
  }
  return request.connectionUrl;
}

/** Execute one Drizzle PostgreSQL 18 CLI verb cleanly through injected ports. */
export async function runDrizzleDbOperation(
  request: RunDrizzleDbOperationRequest,
  ports: DrizzleDbOperationPorts,
): Promise<RunDrizzleDbOperationResult> {
  const { verb, target, workspaceDir, projectRoot } = request;

  switch (verb) {
    case 'studio': {
      if (request.tool && request.tool !== 'pgweb') {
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
        workspaceDir,
        live: request.live === true,
        connectionUrl: request.connectionUrl,
        includePluginSpaces: request.includePluginSpaces,
      });
      return { ok: report.ok, exitCode: report.exitCode, verb, target, data: report };
    }
    case 'dto-emit':
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.dtoEmit({ workspaceDir, spaceId: request.spaceId }),
      };
    case 'generate':
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.generate({ workspaceDir, spaceId: request.spaceId ?? 'app' }),
      };
    case 'plan':
    case 'status':
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.plan({ target, workspaceDir, connectionUrl: requireUrl(request) }),
      };
    case 'migrate':
    case 'reset': {
      const connectionUrl = requireUrl(request);
      const outcome = verb === 'reset'
        ? await ports.reset({ target, workspaceDir, connectionUrl })
        : await ports.migrate({ target, workspaceDir, connectionUrl });
      if (request.roleScoped || request.runtimePassword !== undefined) {
        await ports.provisionRoles({
          target,
          ownerUrl: connectionUrl,
          schemas: outcome.schemas,
          runtimePassword: request.runtimePassword,
          cdcPassword: request.cdcPassword,
        });
      }
      const seed = request.autoSeed === 'on-empty' && request.defaultTableName
        ? await ports.seed({
          target,
          ownerUrl: connectionUrl,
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
      if (request.env.CI === 'true' || request.env.NETSCRIPT_ENV === 'production') {
        throw new DbError('db.policy.denied', { target, space: request.spaceId ?? 'app' });
      }
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.push({
          target,
          workspaceDir,
          spaceId: request.spaceId ?? 'app',
          connectionUrl: requireUrl(request),
          env: request.env,
        }),
      };
    }
    case 'pull':
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.pull({
          target,
          spaceId: request.spaceId ?? 'app',
          connectionUrl: requireUrl(request),
        }),
      };
    case 'seed':
      return {
        ok: true,
        exitCode: DB_CLI_EXIT_CODES.OK,
        verb,
        target,
        data: await ports.seed({
          target,
          ownerUrl: requireUrl(request),
          tableName: request.defaultTableName ?? 'example_records',
          mode: request.autoSeed ?? 'manual',
          env: request.env,
        }),
      };
    case 'doctor': {
      const report = await ports.doctor({
        target,
        ownerUrl: requireUrl(request),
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
