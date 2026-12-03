import { dirname, isAbsolute, relative, resolve } from '@std/path';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';

/** Supported agent-UI route template targets for `netscript ui:add`. */
export type AgentUiRouteTarget = 'a2ui' | 'mcp-apps';

/** Input configuring optional Fresh API route and two-origin sandbox scaffolding. */
export interface ScaffoldAgentUiRoutesInput {
  /** Fresh application root directory. */
  readonly projectRoot: string;
  /** Target agent-UI surface (`'a2ui'` or `'mcp-apps'`). */
  readonly target: AgentUiRouteTarget;
  /** Dedicated cookieless dev/prod sandbox origin for MCP Apps (distinct from `hostOrigin`). */
  readonly sandboxOrigin?: string;
  /** Allowed host origin embedding the MCP Apps sandbox proxy. */
  readonly hostOrigin?: string;
  /** Overwrite existing generated route files when `true`. */
  readonly force?: boolean;
  /** Return planned files without writing to disk when `true`. */
  readonly dryRun?: boolean;
}

/** Single scaffolded route or configuration file. */
export interface AgentUiGeneratedFile {
  readonly path: string;
  readonly role: 'api-route' | 'sandbox-proxy' | 'sandbox-server' | 'sandbox-config';
  readonly content: string;
}

/** Result returned by {@link scaffoldAgentUiRoutes}. */
export interface ScaffoldAgentUiRoutesResult {
  readonly files: readonly AgentUiGeneratedFile[];
  readonly skipped: readonly string[];
  readonly nextSteps: readonly string[];
}

/** Default local dev host origin for Fresh apps. */
export const DEFAULT_MCP_HOST_ORIGIN = 'http://127.0.0.1:5173';

/** Default dedicated cookieless local dev sandbox origin (distinct from host). */
export const DEFAULT_MCP_SANDBOX_ORIGIN = 'http://127.0.0.1:8788';

function normalizeHttpOrigin(raw: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ${label}: "${raw}". Expected an absolute http(s) origin.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${label}: "${raw}". Only http: and https: origins are allowed.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Invalid ${label}: credentials in origin URL are forbidden.`);
  }
  return parsed;
}

function assertContained(root: string, target: string): string {
  const rel = relative(resolve(root), resolve(target));
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) {
    throw new Error(`Refusing to write outside the Fresh application root: ${target}`);
  }
  return resolve(target);
}

/** Validate two-origin options before any registry or route writes commit. */
export function validateAgentUiRouteOptions(
  targets: readonly AgentUiRouteTarget[],
  options: { readonly sandboxOrigin?: string; readonly hostOrigin?: string },
): void {
  if (!targets.includes('mcp-apps')) return;
  const hostUrl = normalizeHttpOrigin(options.hostOrigin ?? DEFAULT_MCP_HOST_ORIGIN, 'host origin');
  const sandboxUrl = normalizeHttpOrigin(
    options.sandboxOrigin ?? DEFAULT_MCP_SANDBOX_ORIGIN,
    'sandbox origin',
  );
  if (hostUrl.origin === sandboxUrl.origin) {
    throw new Error(
      `MCP Apps requires distinct host and sandbox origins (received "${hostUrl.origin}" for both).`,
    );
  }
}

function a2uiActionRouteTemplate(): string {
  return `import {
  type A2uiApprovalIntentStore,
  type A2uiSurfaceCapabilityLedger,
  createA2uiActionHandler,
  createInMemoryA2uiCapabilityLedger,
  createInMemoryApprovalIntentStore,
} from '@netscript/fresh/ai/sandbox';
import { createRendererToAgentProcessor } from '@netscript/ai/a2ui';

/**
 * Copy-owned A2UI v1.0 action endpoint (/api/a2ui/action).
 * Replace the fail-closed authorize hook and in-memory stores with your app's
 * session authentication and durable ledger/intent stores before production deployment.
 */
export const a2uiLedger: A2uiSurfaceCapabilityLedger = createInMemoryA2uiCapabilityLedger();
export const a2uiApprovalIntents: A2uiApprovalIntentStore = createInMemoryApprovalIntentStore();

const processor = createRendererToAgentProcessor({
  onAction: (_action) => ({
    handled: true,
    replies: [],
  }),
});

const handleAction = createA2uiActionHandler({
  ledger: a2uiLedger,
  approvalIntents: a2uiApprovalIntents,
  processor,
  authorize: (_request) => {
    // Fail closed by default: authenticate the session principal and return
    // { principalId, tenantId, sessionId } from your application's auth context.
    return null;
  },
});

export const handler = {
  POST(ctx: { readonly req: Request }): Promise<Response> {
    return handleAction(ctx.req);
  },
};
`;
}

function mcpAppCallRouteTemplate(): string {
  return `import {
  createInMemoryMcpAppGrantStore,
  createMcpAppCallHandler,
  type McpAppGrantStore,
} from '@netscript/fresh/ai/sandbox';

/**
 * Copy-owned MCP Apps authorized tool/resource call proxy (/api/mcp-apps/call).
 * Wire authorize() and resolveClient() to your per-user session and MCP client factory
 * before enabling interactive MCP Apps in production.
 */
export const mcpAppGrantStore: McpAppGrantStore = createInMemoryMcpAppGrantStore();

const handleMcpCall = createMcpAppCallHandler({
  grants: mcpAppGrantStore,
  authorize: (_request) => {
    // Fail closed by default: return { principalId, tenantId, sessionId } for authenticated callers.
    return null;
  },
  resolveClient: (_ctx) => {
    // Resolve a per-user delegated MCP client for ctx.principalId / ctx.serverId.
    // Returning null fails closed with HTTP 403 without falling back to a shared pool.
    return null;
  },
});

export const handler = {
  POST(ctx: { readonly req: Request }): Promise<Response> {
    return handleMcpCall(ctx.req);
  },
};
`;
}

function mcpSandboxRouteTemplate(hostOrigin: string): string {
  return `import { createMcpSandboxHandler } from '@netscript/fresh/ai/sandbox';

/**
 * Two-origin MCP Apps double-iframe sandbox proxy route.
 * Deploy or run this handler ONLY on the dedicated cookieless sandbox origin
 * configured in mcp-sandbox.config.json (never on the host application origin).
 */
const allowedHostOrigins = [
  Deno.env.get('NETSCRIPT_APP_ORIGIN') ?? ${JSON.stringify(hostOrigin)},
];

export const handleMcpSandbox: (request: Request) => Promise<Response> = createMcpSandboxHandler({
  mode: 'proxy',
  allowedHostOrigins,
});

export const handler = {
  GET(ctx: { readonly req: Request }): Promise<Response> {
    const requestOrigin = new URL(ctx.req.url).origin;
    if (allowedHostOrigins.includes(requestOrigin)) {
      return Promise.resolve(
        new Response(
          'MCP Apps sandbox proxy must run on its dedicated cookieless origin, not the host origin.',
          { status: 403, headers: { 'cache-control': 'no-store' } },
        ),
      );
    }
    return handleMcpSandbox(ctx.req);
  },
};
`;
}

function mcpSandboxServerTemplate(sandboxUrl: URL, hostOrigin: string): string {
  const defaultPort = sandboxUrl.port || (sandboxUrl.protocol === 'https:' ? '443' : '80');
  const hostname = sandboxUrl.hostname;
  return `import { createMcpSandboxHandler } from '@netscript/fresh/ai/sandbox';

/**
 * Dedicated local development server hosting the cookieless MCP Apps sandbox proxy
 * on a distinct origin (${sandboxUrl.origin}) separate from the Fresh host (${hostOrigin}).
 *
 * Run alongside your Fresh dev server:
 *   deno run --allow-net --allow-env mcp-sandbox.server.ts
 */
const hostname = Deno.env.get('NETSCRIPT_MCP_SANDBOX_HOST') ?? ${JSON.stringify(hostname)};
const port = Number(Deno.env.get('NETSCRIPT_MCP_SANDBOX_PORT') ?? ${JSON.stringify(defaultPort)});
const allowedHostOrigin = Deno.env.get('NETSCRIPT_APP_ORIGIN') ?? ${JSON.stringify(hostOrigin)};

const handler = createMcpSandboxHandler({
  mode: 'proxy',
  allowedHostOrigins: [allowedHostOrigin],
});

Deno.serve({ hostname, port }, (request) => {
  const url = new URL(request.url);
  if (url.pathname === '/mcp-sandbox' || url.pathname === '/') {
    return handler(request);
  }
  return new Response('Not Found', { status: 404 });
});
`;
}

function mcpSandboxConfigTemplate(sandboxOrigin: string, hostOrigin: string): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      mode: 'proxy',
      sandboxOrigin,
      proxyUrl: `${sandboxOrigin}/mcp-sandbox`,
      allowedHostOrigins: [hostOrigin],
      callEndpoint: '/api/mcp-apps/call',
      env: {
        hostOrigin: 'NETSCRIPT_APP_ORIGIN',
        sandboxOrigin: 'NETSCRIPT_MCP_SANDBOX_ORIGIN',
      },
    },
    null,
    2,
  ) + '\n';
}

/**
 * Plan and optionally write copy-owned Fresh API routes and two-origin MCP Apps sandbox config.
 */
export async function scaffoldAgentUiRoutes(
  input: ScaffoldAgentUiRoutesInput,
  fs: FileSystemPort,
): Promise<ScaffoldAgentUiRoutesResult> {
  const root = resolve(input.projectRoot);
  const files: AgentUiGeneratedFile[] = [];
  const nextSteps: string[] = [];

  if (input.target === 'a2ui') {
    files.push({
      path: assertContained(root, resolve(root, 'routes/api/a2ui/action.ts')),
      role: 'api-route',
      content: a2uiActionRouteTemplate(),
    });
    nextSteps.push(
      'Implement authorize() and persist a2uiLedger / a2uiApprovalIntents in routes/api/a2ui/action.ts.',
    );
  } else {
    const hostUrl = normalizeHttpOrigin(input.hostOrigin ?? DEFAULT_MCP_HOST_ORIGIN, 'host origin');
    const sandboxUrl = normalizeHttpOrigin(
      input.sandboxOrigin ?? DEFAULT_MCP_SANDBOX_ORIGIN,
      'sandbox origin',
    );
    if (hostUrl.origin === sandboxUrl.origin) {
      throw new Error(
        `MCP Apps requires distinct host and sandbox origins (received "${hostUrl.origin}" for both).`,
      );
    }
    files.push(
      {
        path: assertContained(root, resolve(root, 'routes/api/mcp-apps/call.ts')),
        role: 'api-route',
        content: mcpAppCallRouteTemplate(),
      },
      {
        path: assertContained(root, resolve(root, 'routes/mcp-sandbox.ts')),
        role: 'sandbox-proxy',
        content: mcpSandboxRouteTemplate(hostUrl.origin),
      },
      {
        path: assertContained(root, resolve(root, 'mcp-sandbox.server.ts')),
        role: 'sandbox-server',
        content: mcpSandboxServerTemplate(sandboxUrl, hostUrl.origin),
      },
      {
        path: assertContained(root, resolve(root, 'mcp-sandbox.config.json')),
        role: 'sandbox-config',
        content: mcpSandboxConfigTemplate(sandboxUrl.origin, hostUrl.origin),
      },
    );
    nextSteps.push(
      `Start the dedicated sandbox origin in dev with \`deno run --allow-net --allow-env mcp-sandbox.server.ts\` (${sandboxUrl.origin}/mcp-sandbox).`,
      'Wire authorize() and per-user resolveClient() in routes/api/mcp-apps/call.ts.',
    );
  }

  const skipped: string[] = [];
  if (!input.dryRun) {
    for (const file of files) {
      if (!input.force && await fs.exists(file.path)) {
        skipped.push(file.path);
        continue;
      }
      await fs.createDir(dirname(file.path));
      await fs.writeFile(file.path, file.content);
    }
  }

  return { files, skipped, nextSteps };
}
