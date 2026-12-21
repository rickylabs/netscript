import type { McpServer } from '@modelcontextprotocol/server';
import { getMcpMeta } from '@netscript/contracts/mcp';
import { McpRegistrar } from '@orpc/mcp';
import { SignalSyncHandlerPlugin, TimeoutHandlerPlugin } from '@orpc/server/plugins';
import { canonicalPipeline } from '../middleware/procedure-pipeline.ts';
import { getStartedServiceInternals } from '../runtime/started-service.ts';
import type { StartedService } from '../types.ts';
import { projectTools } from './projection.ts';
import { boundedCall, guardOutput, resolveLimits } from './output-guard.ts';
import type { ServiceMcpOptions, ServiceMcpRegistrar } from './types.ts';

function hasToolRegistration(value: unknown): value is Pick<McpServer, 'registerTool'> {
  return !!value && typeof value === 'object' &&
    typeof Reflect.get(value, 'registerTool') === 'function';
}

/**
 * Create a catalog from the handle returned by a service's start method.
 * Only canonical service procedures explicitly marked with mcpMeta are eligible.
 * Lazy branches are validated on the first registration before installing any tools.
 * The caller owns the MCP server and its transport.
 */
export function createServiceMcpRegistrar(
  service: object,
  options: ServiceMcpOptions = {},
): ServiceMcpRegistrar {
  const router = getStartedServiceInternals(service as StartedService)?.wrappedRouter ?? service;
  const pipeline = canonicalPipeline(router);
  if (!pipeline) {
    throw new TypeError('MCP requires a started service or its canonical wrapped router.');
  }
  const limits = resolveLimits(options);
  const catalog = projectTools(router, pipeline, { ...options });
  const registrar = new McpRegistrar(catalog.router, {
    plugins: [
      new SignalSyncHandlerPlugin(),
      new TimeoutHandlerPlugin({
        timeout: limits.timeoutMs,
        streamingTimeout: limits.streamingTimeoutMs,
      }),
    ],
    clientInterceptors: [
      ({ procedure, signal, next }) => guardOutput(next, signal, limits, getMcpMeta(procedure)),
    ],
  });
  let prepared: Promise<void> | undefined;
  return {
    get tools() {
      return [...catalog.tools.values()];
    },
    get mcpAnonymousPaths() {
      return new Set(catalog.anonymous);
    },
    async register(server, registration) {
      if (!hasToolRegistration(server)) {
        throw new TypeError('Expected an MCP server with registerTool().');
      }
      await (prepared ??= catalog.resolve().catch((error) => {
        prepared = undefined;
        throw error;
      }));
      // Use a per-registration facade. The application can share its MCP server with other tools.
      const facade: Pick<McpServer, 'registerTool'> = {
        registerTool: new Proxy(server.registerTool, {
          apply(register, _receiver, args) {
            const [name, , call] = args;
            if (typeof call !== 'function') throw new TypeError('Expected an MCP tool callback.');
            const tool = catalog.limits.get(name);
            if (!tool) throw new TypeError('Unrecognized MCP tool ' + name);
            args[2] = boundedCall(call, limits, tool);
            return Reflect.apply(register, server, args);
          },
        }),
      };
      // beta.55 declares the whole server but uses only registerTool during registration.
      await registrar.register(facade as McpServer, {
        context: registration?.context ?? {},
      });
      return { tools: Object.fromEntries(catalog.tools) };
    },
  };
}
