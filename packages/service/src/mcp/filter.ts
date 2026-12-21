import { getAccessMeta } from '@netscript/contracts';
import { getMcpMeta } from '@netscript/contracts/mcp';
import { ProcedureContract } from '@orpc/contract';
import { getOpenAPIMeta } from '@orpc/openapi';
import { isProcedureAuthorizerPort } from '../auth/contract/procedure-policy-decision.ts';
import type { ProcedurePipelineConfig } from '../middleware/procedure-pipeline.ts';
import {
  MCP_ERROR_CODES as codes,
  ServiceMcpConfigError,
  type ServiceMcpFilterOptions,
} from './types.ts';

/**
 * Select explicitly enabled tools using contract metadata alone.
 * Optional authentication and internal audiences always stay out of the catalog.
 * Filtering can hide a tool but cannot authorize a call.
 */
export function createNetScriptMcpFilter(
  options: ServiceMcpFilterOptions = {},
): (procedure: unknown, path: readonly string[]) => boolean {
  return (procedure, path) => {
    if (!(procedure instanceof ProcedureContract)) return false;
    const tool = getMcpMeta(procedure);
    if (!tool?.enabled) return false;
    const access = getAccessMeta(procedure);
    if (access?.audience !== undefined) {
      options.onRejectedInternal?.(path);
      return false;
    }
    if (access?.authentication === 'optional') return false;
    if (
      getOpenAPIMeta(procedure)?.deprecated && !tool.allowDeprecated && !options.allowDeprecated
    ) {
      return false;
    }
    if (options.strictContractAuth && !access && !options.hasProcedureFallback) return false;
    if (options.anonymousOnly && access?.authentication !== 'none') return false;
    if (!options.filterToolsForPrincipal || access?.authentication === 'none') return true;
    const principal = options.principal;
    if (!principal || !access) return false;
    const requirements = access.authorization;
    return (requirements?.scopes ?? []).every((s) => principal.scopes?.includes(s)) &&
      (requirements?.roles ?? []).every((role) => principal.roles?.includes(role));
  };
}

/** Return whether the compiled service policy admits anonymous tool calls. */
export function anonymousTool(
  pipeline: ProcedurePipelineConfig,
  path: string,
  access: ReturnType<typeof getAccessMeta>,
): boolean {
  const auth = pipeline.auth;
  const contract = auth?.contractAuth;
  if (auth?.hasNonContractAuthz) {
    throw new ServiceMcpConfigError(
      codes.NON_CONTRACT_AUTHZ_UNSUPPORTED,
      'MCP needs a procedure authorizer.',
    );
  }
  if (contract) {
    if (!contract.policiesByPath.has(path)) {
      throw new ServiceMcpConfigError(
        codes.UNDECLARED_ACCESS_POLICY,
        'Missing contract procedure ' + path,
      );
    }
    const policy = contract.policiesByPath.get(path);
    if (policy) {
      if (
        policy.audience || policy.authentication !== (access?.authentication ?? 'required') ||
        !access || !sameRequirements(access.authorization?.scopes, policy.requiredScopes) ||
        !sameRequirements(access.authorization?.roles, policy.requiredRoles)
      ) {
        throw new ServiceMcpConfigError(
          codes.UNDECLARED_ACCESS_POLICY,
          'Contract policy mismatch for ' + path,
        );
      }
      return policy.authentication === 'none';
    }
    if (contract.mode === 'overlay') {
      throw new ServiceMcpConfigError(
        codes.OVERLAY_UNMARKED_FORBIDDEN,
        'Declare access for ' + path,
      );
    }
    if (access || !contract.fallback) {
      throw new ServiceMcpConfigError(codes.UNDECLARED_ACCESS_POLICY, 'Declare access for ' + path);
    }
    if (!isProcedureAuthorizerPort(contract.fallback)) {
      throw new ServiceMcpConfigError(
        codes.NON_PROCEDURE_FALLBACK,
        'MCP cannot use a path-only fallback for ' + path,
      );
    }
    return false;
  }
  if (access?.authorization?.roles?.length || access?.authorization?.scopes?.length) {
    throw new ServiceMcpConfigError(
      auth?.authenticator ? codes.SCOPES_WITHOUT_AUTHZ : codes.REQUIRES_AUTHN,
      'Configure authorization for ' + path,
    );
  }
  if (auth?.authenticator && !access?.authentication) {
    throw new ServiceMcpConfigError(
      codes.UNDECLARED_ACCESS_POLICY,
      'Declare authentication for ' + path,
    );
  }
  if (!auth?.authenticator && access && access.authentication !== 'none') {
    throw new ServiceMcpConfigError(codes.REQUIRES_AUTHN, 'Configure authentication for ' + path);
  }
  return !auth?.authenticator || access?.authentication === 'none';
}

function sameRequirements(values: readonly string[] = [], required: readonly string[]): boolean {
  return required.every((v) => values.includes(v)) && values.every((v) => required.includes(v));
}
