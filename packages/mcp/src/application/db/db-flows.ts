import type { GovernedDbToolName } from '../../domain/db/db-tool-contracts.ts';
import type { ToolFlow } from '../../domain/tool-types.ts';
import type { DbControlPlanePort } from '../../ports/db-control-plane-port.ts';
import { DbPolicyBoundary, type DbPolicyBoundaryOptions } from './db-policy-boundary.ts';
import { createDbMutateFlows } from './db-mutate-flows.ts';
import { createDbReadFlows } from './db-read-flows.ts';

/** Options for composing all seven governed database MCP tool flows. */
export interface DbFlowsOptions extends DbPolicyBoundaryOptions {
  /** Database control-plane adapter backing inspection, planning, staging, and execution. */
  readonly controlPlane: DbControlPlanePort;
  /** Optional shared policy boundary instance (reused with `execute_command`). */
  readonly boundary?: DbPolicyBoundary;
}

/** Compose all seven governed database MCP tool flows behind one shared policy boundary. */
export function createDbFlows(
  options: DbFlowsOptions,
): Readonly<Record<GovernedDbToolName, ToolFlow>> {
  const boundary = options.boundary ??
    new DbPolicyBoundary({
      ...options,
      controlPlane: options.controlPlane,
      projectRoot: options.projectRoot ?? options.controlPlane.projectRoot,
    });
  return {
    ...createDbReadFlows(options.controlPlane, boundary),
    ...createDbMutateFlows(options.controlPlane, boundary),
  };
}
