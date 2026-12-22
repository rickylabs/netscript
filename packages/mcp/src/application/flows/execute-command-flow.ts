import type { CommandExecutorPort } from '../../domain/command-executor-port.ts';
import {
  type CommandPolicy,
  DEFAULT_COMMAND_POLICY,
} from '../../domain/command-policy.ts';
import { sanitizeDbDiagnostics } from '../../domain/db/db-sanitization.ts';
import { isRecord } from '../../domain/schema.ts';
import type { ToolExecutionResult, ToolFlow } from '../../domain/tool-types.ts';
import {
  DbPolicyBoundary,
  type DbPolicyBoundaryOptions,
  parseSignedApprovalInput,
} from '../db/db-policy-boundary.ts';

/** Optional boundary configuration accepted by `createExecuteCommandFlow`. */
export interface ExecuteCommandFlowOptions extends DbPolicyBoundaryOptions {
  /** Shared policy boundary instance reused with named DB tools. */
  readonly boundary?: DbPolicyBoundary;
}

/** Create the policy-gated bounded CLI execution flow shared with named DB tools. */
export function createExecuteCommandFlow(
  executor: CommandExecutorPort,
  policy: CommandPolicy = DEFAULT_COMMAND_POLICY,
  options: ExecuteCommandFlowOptions = {},
): ToolFlow {
  const boundary = options.boundary ?? new DbPolicyBoundary({ ...options, policy });
  return async (input: unknown): Promise<ToolExecutionResult> => {
    const command = isRecord(input) && typeof input.command === 'string'
      ? input.command.trim()
      : '';
    const path = command.split(/\s+/).filter(Boolean);
    const args = isRecord(input) && Array.isArray(input.args)
      ? input.args.filter((value): value is string => typeof value === 'string')
      : [];
    const approval = isRecord(input) ? parseSignedApprovalInput(input.approval) : undefined;

    const auth = await boundary.authorize({ path, args, approval });
    if (!auth.ok) return auth;

    const allTokens = [...path, ...args];
    const isDbLike = allTokens[0] === 'db' ||
      (allTokens[0] === 'plugin' && allTokens[1] === 'db');
    const finalArgs = auth.tier === 'confirm' && auth.enforcedArgs.length > 0
      ? [...args, ...auth.enforcedArgs]
      : args;
    const env: Record<string, string> | undefined = isDbLike
      ? {
        NETSCRIPT_DB_GOVERNED_POLICY: '1',
        ...(auth.tier === 'confirm' ? { NETSCRIPT_DB_GOVERNED_APPROVED: '1' } : {}),
      }
      : undefined;

    const executed = await executor.execute({
      path,
      args: finalArgs,
      ...(env ? { env } : {}),
    });
    const sanitized = {
      ...executed,
      outputTail: sanitizeDbDiagnostics(executed.outputTail),
      ...(auth.tier === 'confirm' ? { approvalAudit: auth.approvalAudit } : {}),
    };
    return { ok: true, value: sanitized };
  };
}
