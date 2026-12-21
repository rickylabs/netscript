import { getAccessMeta } from '@netscript/contracts';
import { getMcpMeta, type NetScriptMcpMeta } from '@netscript/contracts/mcp';
import { getOpenAPIMeta } from '@orpc/openapi';
import { type AnyProcedure, type AnyRouter, Lazy, Procedure, unlazy } from '@orpc/server';
import {
  getWrappedProcedureServiceId,
  isCanonicalLeaf,
  markAnonymousMcpProcedure,
  type ProcedurePipelineConfig,
} from '../middleware/procedure-pipeline.ts';
import { anonymousTool, createNetScriptMcpFilter } from './filter.ts';
import {
  MCP_ERROR_CODES as codes,
  ServiceMcpConfigError,
  type ServiceMcpOptions,
  type ServiceMcpToolInfo,
} from './types.ts';

const hints: Record<string, ServiceMcpToolInfo['annotations']> = {
  GET: { readOnlyHint: true, destructiveHint: false },
  HEAD: { readOnlyHint: true, destructiveHint: false },
  QUERY: { readOnlyHint: true, destructiveHint: false },
  PUT: { idempotentHint: true },
  DELETE: { idempotentHint: true, destructiveHint: true },
};

function publicMetadata(tool: NetScriptMcpMeta) {
  for (const { src } of tool.icons ?? []) {
    if (
      !(src.startsWith('https://') && URL.canParse(src)) &&
      !/^data:image\/[\w.+-]+(?:;[^,]*)?,/i.test(src)
    ) {
      throw new ServiceMcpConfigError(codes.INVALID_ICON_URI, 'Use an HTTPS or data:image icon.');
    }
  }
  if (tool._meta === undefined) return;
  try {
    return JSON.parse(JSON.stringify(tool._meta, (_, value) => {
      if (
        value === undefined || typeof value === 'function' || typeof value === 'symbol' ||
        (typeof value === 'number' && !Number.isFinite(value))
      ) throw new TypeError();
      if (
        value && typeof value === 'object' && !Array.isArray(value) &&
        Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null
      ) throw new TypeError();
      return value;
    }));
  } catch {
    throw new ServiceMcpConfigError(
      codes.INVALID_META_JSON,
      'Tool _meta must contain only JSON values.',
    );
  }
}

/** Project canonical leaves once before giving the nested router to the upstream registrar. */
export function projectTools(
  root: object,
  pipeline: ProcedurePipelineConfig,
  options: ServiceMcpOptions,
): {
  readonly router: Record<string, AnyRouter>;
  readonly tools: ReadonlyMap<string, ServiceMcpToolInfo>;
  readonly limits: ReadonlyMap<string, NetScriptMcpMeta>;
  readonly anonymous: ReadonlySet<string>;
  resolve(): Promise<void>;
} {
  if (pipeline.auth?.hasNonContractAuthz) {
    throw new ServiceMcpConfigError(
      codes.NON_CONTRACT_AUTHZ_UNSUPPORTED,
      'MCP needs a procedure authorizer.',
    );
  }
  const eligible = createNetScriptMcpFilter({ allowDeprecated: options.allowDeprecated });
  const visible = createNetScriptMcpFilter({
    ...options,
    principal: structuredClone(options.principal),
  });
  function stage() {
    const names = new Set<string>();
    const tools = new Map<string, ServiceMcpToolInfo>();
    const limits = new Map<string, NetScriptMcpMeta>();
    const anonymous = new Set<string>();

    const deferred: Array<() => Promise<void>> = [];
    const target: Record<string, AnyRouter> = Object.create(null);

    function leaf(procedure: AnyProcedure, path: string[]): AnyProcedure | undefined {
      if (!isCanonicalLeaf(procedure, pipeline.serviceId, path)) {
        throw new TypeError('Expected a canonical service procedure at ' + path.join('.'));
      }
      if (!eligible(procedure, path)) return;
      const tool = getMcpMeta(procedure)!;
      const api = getOpenAPIMeta(procedure);
      const key = path.join('.');
      const isAnonymous = anonymousTool(pipeline, key, getAccessMeta(procedure));
      const name = (options.toolPrefix ?? '') + (tool.name ?? api?.operationId ?? path.join('_'));
      if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(name) || name in Object.prototype) {
        throw new TypeError('Invalid MCP tool name for ' + key);
      }
      if (names.has(name)) throw new TypeError('Duplicate MCP tool name ' + name);
      for (const cap of [tool.maxResultBytes, tool.maxProgressEvents]) {
        if (cap !== undefined && (!Number.isSafeInteger(cap) || cap < 1)) {
          throw new RangeError('Expected positive MCP limits for ' + name);
        }
      }
      const inferred = api?.method ? hints[api.method] : undefined;
      const annotations = inferred || tool.annotations
        ? Object.freeze({ ...inferred, ...tool.annotations })
        : undefined;
      const info: ServiceMcpToolInfo = Object.freeze({
        name,
        procedurePath: Object.freeze(path),
        title: tool.title ?? api?.summary,
        description: tool.description ?? api?.description ?? api?.summary,
        annotations,
      });
      // mcp.tool() can run before or after mcpMeta(). Never merge its untrusted overrides.
      const projected = {
        name,
        title: info.title,
        description: info.description,
        annotations,
        icons: structuredClone(tool.icons),
        _meta: publicMetadata(tool),
      };
      // Count validated names even when a static principal cannot see a particular tool.
      names.add(name);
      if (!visible(procedure, path)) return;
      const copy = new Procedure({
        ...procedure['~orpc'],
        meta: { ...procedure['~orpc'].meta, '~mcp/tool': projected },
      });
      if (isAnonymous) {
        anonymous.add(key);
        if (pipeline.auth?.authenticator && !pipeline.auth.contractAuth) {
          markAnonymousMcpProcedure(copy);
        }
      }
      tools.set(name, info);
      limits.set(name, {
        enabled: true,
        maxResultBytes: tool.maxResultBytes,
        maxProgressEvents: tool.maxProgressEvents,
      });
      return copy;
    }

    function visit(parent: Record<string, AnyRouter>, key: string, node: unknown, path: string[]) {
      if (node instanceof Lazy) {
        if (getWrappedProcedureServiceId(node) !== pipeline.serviceId) {
          throw new TypeError('Unwrapped lazy router');
        }
        deferred.push(async () => visit(parent, key, (await unlazy(node)).default, path));
      } else if (node instanceof Procedure) {
        const projected = leaf(node, path);
        if (projected) parent[key] = projected;
      } else if (node && typeof node === 'object') {
        const branch: Record<string, AnyRouter> = Object.create(null);
        parent[key] = branch;
        children(branch, node, path);
      }
    }

    function children(parent: Record<string, AnyRouter>, node: object, path: string[]) {
      for (const [key, child] of Object.entries(node)) {
        if (!key || key === '.' || key === '..' || key.includes('.') || key.includes('/')) {
          throw new TypeError('Ambiguous MCP procedure path ' + key);
        }
        visit(parent, key, child, [...path, key]);
      }
    }
    children(target, root, []);
    return { router: target, tools, limits, anonymous, deferred };
  }

  // Keep the eager view stable while lazy loaders run. Discard the entire candidate
  // on failure, including nested lazy work discovered during traversal.
  const eager = stage();
  return {
    ...eager,
    async resolve() {
      if (!eager.deferred.length) return;
      const pending = stage();
      for (const load of pending.deferred) await load();
      Object.assign(eager.router, pending.router);
      for (const [name, tool] of pending.tools) eager.tools.set(name, tool);
      for (const [name, limit] of pending.limits) eager.limits.set(name, limit);
      for (const path of pending.anonymous) eager.anonymous.add(path);
    },
  };
}
