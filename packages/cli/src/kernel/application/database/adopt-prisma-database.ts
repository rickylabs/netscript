/**
 * @module kernel/application/database/adopt-prisma-database
 *
 * Application use case for `netscript db adopt`:
 * Phase 0 read-only preflight + CHECK constraint verification ->
 * presentation confirmation callback (exit 3 on decline) ->
 * Phase 1 per-space atomic adoption with idempotent resume ->
 * Phase 2 workspace file cutover (strictly after all DB spaces commit).
 */

import { DB_CLI_EXIT_CODES, type DbCliExitCode } from '../../domain/errors/db-cli-exit-codes.ts';
import type {
  AdoptExecutionResult,
  AdoptPreflightReport,
} from '../../adapters/database/drizzle/adopt-reconciler.ts';

/** Request for `adoptPrismaDatabase`. */
export interface AdoptPrismaDatabaseRequest {
  readonly projectRoot: string;
  readonly target: string;
  readonly ownerUrl: string;
  readonly dryRun?: boolean;
  readonly yes?: boolean;
  readonly skipWorkspaceCutover?: boolean;
}

/** Ports injected into `adoptPrismaDatabase` (zero direct `Deno.*` or `@cliffy/*`). */
export interface AdoptPrismaDatabasePorts {
  readonly preflight: (input: {
    readonly target: string;
    readonly ownerUrl: string;
  }) => Promise<AdoptPreflightReport>;
  readonly confirm: (preflight: AdoptPreflightReport) => Promise<boolean>;
  readonly executeSpaces: (input: {
    readonly target: string;
    readonly ownerUrl: string;
    readonly preflight: AdoptPreflightReport;
  }) => Promise<AdoptExecutionResult>;
  readonly cutoverWorkspace: (input: {
    readonly projectRoot: string;
    readonly target: string;
    readonly preflight: AdoptPreflightReport;
  }) => Promise<{ readonly filesWritten: readonly string[] }>;
}

/** Structured outcome of `adoptPrismaDatabase`. */
export interface AdoptPrismaDatabaseResult {
  readonly ok: boolean;
  readonly exitCode: DbCliExitCode;
  readonly stage: 'preflight_failed' | 'dry_run' | 'aborted' | 'completed';
  readonly target: string;
  readonly preflight: AdoptPreflightReport;
  readonly execution?: AdoptExecutionResult;
  readonly workspaceCutover?: { readonly filesWritten: readonly string[] };
}

/** Execute the 3-phase Prisma -> Drizzle PG 18 adoption pipeline. */
export async function adoptPrismaDatabase(
  request: AdoptPrismaDatabaseRequest,
  ports: AdoptPrismaDatabasePorts,
): Promise<AdoptPrismaDatabaseResult> {
  // Phase 0: read-only preflight + unknown-column + CHECK violation probes.
  const preflight = await ports.preflight({
    target: request.target,
    ownerUrl: request.ownerUrl,
  });

  if (!preflight.ok) {
    return {
      ok: false,
      exitCode: DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR,
      stage: 'preflight_failed',
      target: request.target,
      preflight,
    };
  }

  if (request.dryRun) {
    return {
      ok: true,
      exitCode: DB_CLI_EXIT_CODES.OK,
      stage: 'dry_run',
      target: request.target,
      preflight,
    };
  }

  // Presentation-owned confirmation gate (decline exits 3 with zero mutations).
  const confirmed = request.yes ? true : await ports.confirm(preflight);
  if (!confirmed) {
    return {
      ok: false,
      exitCode: DB_CLI_EXIT_CODES.CONFIRMATION_ABORTED,
      stage: 'aborted',
      target: request.target,
      preflight,
    };
  }

  // Phase 1: per-space atomic move + column reconciliation + __ns_migrations baseline.
  const execution = await ports.executeSpaces({
    target: request.target,
    ownerUrl: request.ownerUrl,
    preflight,
  });

  // Phase 2: workspace file cutover runs strictly AFTER all DB spaces commit.
  const workspaceCutover = request.skipWorkspaceCutover
    ? { filesWritten: [] }
    : await ports.cutoverWorkspace({
      projectRoot: request.projectRoot,
      target: request.target,
      preflight,
    });

  return {
    ok: true,
    exitCode: DB_CLI_EXIT_CODES.OK,
    stage: 'completed',
    target: request.target,
    preflight,
    execution,
    workspaceCutover,
  };
}
