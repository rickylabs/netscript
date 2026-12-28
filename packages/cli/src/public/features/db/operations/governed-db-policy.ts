/**
 * @module public/features/db/operations/governed-db-policy
 *
 * Shared three-tier command policy guard enforcing `@netscript/mcp`'s
 * `DEFAULT_COMMAND_POLICY` when `NETSCRIPT_DB_GOVERNED_POLICY=1` is active.
 * Interactive human terminals without that env flag preserve interactive TTY flows.
 */

import { DbError } from '@netscript/database/contracts';
import { decideCommand, DEFAULT_COMMAND_POLICY } from '@netscript/mcp';

/** Input describing one CLI invocation checked under governed policy mode. */
export interface GovernedDbPolicyCheckInput {
  /** Normalized command path tokens (for example `['db', 'migrate']` or `['plugin', 'db', 'emit']`). */
  readonly path: readonly string[];
  /** Additional command arguments inspected by conditional allow rules. */
  readonly args?: readonly string[];
  /** Process environment map read from the kernel adapter. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Explicit URL override if passed on the command line (always refused under governed policy). */
  readonly url?: string;
  /** Expected migration plan digest (`db migrate` / `db deploy`). */
  readonly expectedDigest?: string;
  /** Expected physical target fingerprint (`db migrate` / `db deploy`). */
  readonly expectedTarget?: string;
  /** True when `db pull` is running in confined staging mode (`--stage-dir` with `--read-only`). */
  readonly stagedReadOnlyPull?: boolean;
}

/** Return true when the process is executing under governed MCP/CI database policy. */
export function isGovernedDbPolicyActive(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return env.NETSCRIPT_DB_GOVERNED_POLICY === '1' || env.NETSCRIPT_DB_GOVERNED_POLICY === 'true';
}

/** Enforce `DEFAULT_COMMAND_POLICY` fail-closed when `NETSCRIPT_DB_GOVERNED_POLICY=1` is set. */
export function assertGovernedDbPolicy(input: GovernedDbPolicyCheckInput): void {
  if (!isGovernedDbPolicyActive(input.env)) return;
  const label = input.path.join(' ');
  if (input.url !== undefined) {
    throw new DbError('db.policy.denied', { target: label });
  }
  const decision = decideCommand(DEFAULT_COMMAND_POLICY, [
    ...input.path,
    ...(input.args ?? []),
  ]);
  if (decision.tier === 'deny') {
    throw new DbError('db.policy.denied', { target: label });
  }
  if (decision.tier === 'confirm') {
    if (input.stagedReadOnlyPull) return;
    if (input.env.NETSCRIPT_DB_GOVERNED_APPROVED !== '1') {
      throw new DbError('db.policy.denied', { target: label });
    }
    if (
      input.path[0] === 'db' &&
      (input.path[1] === 'migrate' || input.path[1] === 'deploy') &&
      (!input.expectedDigest || !input.expectedTarget)
    ) {
      throw new DbError('db.policy.denied', { target: label });
    }
  }
}
