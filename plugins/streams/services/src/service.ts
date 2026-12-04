/**
 * Caller-owned streams service composition. Importing this module is inert; native composition,
 * storage and proxy modules load only after auth validation and host port resolution.
 * @module
 */

import type { CorsOptions, RunningService, ServeOptions } from '@netscript/service';
import { assertServiceAuthPolicy, type ServiceAuthPolicy } from '@netscript/service/auth';

/** Native caller policy for one streams service instance. */
export interface StreamsServiceOptions {
  /** Request-start level; defaults to debug rather than the native middleware's info. */
  readonly requestLevel?: 'debug' | 'info';
  /** Successful-response level; defaults to debug rather than the native middleware's info. */
  readonly responseLevel?: 'debug' | 'info';
  /** Native guards or an explicit public posture with a nonblank reason. */
  readonly auth: ServiceAuthPolicy;
  /** Caller fields override streams protocol defaults; omitted origin keeps native behavior. */
  readonly cors?: CorsOptions;
  /** Passed unchanged to the native listener; explicit port, including 0, wins over host env. */
  readonly serve?: ServeOptions;
  /**
   * Opt-in SSE wire transport selector. `'readable-stream'` (HTTP/2-safe Web
   * `ReadableStream` SSE) remains the permanent default whenever omitted.
   */
  readonly sseTransport?: 'readable-stream' | 'tcpconn-http1';
  /**
   * Opt-in plain HTTP/1.1 `Deno.TcpConn` chunked SSE loopback fan-out hub config.
   * Disabled (`false`) by default; fails closed back to `ReadableStream` with a
   * diagnostic warning when TLS, HTTP/2 ALPN, or missing `Deno.listen` is active.
   */
  readonly tcpConnSse?: boolean | {
    readonly enabled?: boolean;
    readonly hostname?: string;
    readonly port?: number;
    readonly protocol?: string;
    readonly keepaliveIntervalMs?: number;
    readonly onFallbackWarning?: (warning: string, reason: string) => void;
  };
}

const DEFAULT_ALLOW_METHODS: readonly string[] = Object.freeze([
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);
const DEFAULT_ALLOW_HEADERS: readonly string[] = Object.freeze([
  'Content-Type',
  'Authorization',
  'Stream-Seq',
  'Stream-TTL',
  'Stream-Expires-At',
  'Stream-Closed',
  'Producer-Id',
  'Producer-Epoch',
  'Producer-Seq',
]);
const DEFAULT_EXPOSE_HEADERS: readonly string[] = Object.freeze([
  'Stream-Next-Offset',
  'Stream-Cursor',
  'Stream-Up-To-Date',
  'Stream-Closed',
  'Producer-Epoch',
  'Producer-Seq',
  'Producer-Expected-Seq',
  'Producer-Received-Seq',
  'etag',
  'content-type',
  'content-encoding',
  'vary',
  'x-netscript-sse-transport',
  'x-netscript-tcpsse-url',
]);

function readEnvCorsOrigins(): string[] {
  const configured = Deno.env.get('NETSCRIPT_CORS_ORIGINS');
  if (!configured?.trim()) return [];
  return configured.split(',').map((entry) => entry.trim()).filter(Boolean);
}

async function resolveHubCorsHeaders(
  cors: CorsOptions | undefined,
  req: {
    readonly method: string;
    readonly path: string;
    readonly target: string;
    header(name: string): string | undefined;
    headers(): Headers;
  },
  fallbackOrigins: readonly string[],
  defaultExposeHeaders: readonly string[],
  resolveDynamicOrigin?: (req: {
    readonly method: string;
    readonly path: string;
    readonly target: string;
    header(name: string): string | undefined;
    headers(): Headers;
  }) => Promise<string | undefined>,
): Promise<Readonly<Record<string, string>> | undefined> {
  const effectiveOrigin = cors?.origin ?? fallbackOrigins;
  const requestOrigin = req.header('origin');
  let allowOrigin: string | undefined;

  if (typeof effectiveOrigin === 'string') {
    if (effectiveOrigin === '*' && cors?.credentials) return undefined;
    allowOrigin = effectiveOrigin;
  } else if (Array.isArray(effectiveOrigin)) {
    if (!requestOrigin || !effectiveOrigin.includes(requestOrigin)) return undefined;
    if (requestOrigin === '*' && cors?.credentials) return undefined;
    allowOrigin = requestOrigin;
  } else if (typeof effectiveOrigin === 'function' && resolveDynamicOrigin) {
    const resolved = await resolveDynamicOrigin(req);
    if (!resolved || (resolved === '*' && cors?.credentials)) return undefined;
    allowOrigin = resolved;
  }

  if (!allowOrigin) return undefined;
  const exposeHeaders = cors?.exposeHeaders ?? defaultExposeHeaders;
  return {
    'access-control-allow-origin': allowOrigin,
    ...(allowOrigin !== '*' ? { 'vary': 'Origin' } : {}),
    ...(cors?.credentials ? { 'access-control-allow-credentials': 'true' } : {}),
    ...(exposeHeaders.length > 0
      ? { 'access-control-expose-headers': exposeHeaders.join(', ') }
      : {}),
  };
}

/**
 * Starts the native streams proxy and its factory-owned upstream server.
 *
 * Auth is asserted before any environment, storage or listener access. Auth and serve objects,
 * and caller CORS arrays, retain identity. Only omitted protocol arrays receive copied defaults.
 * The native running handle drains the front listener and stops the upstream through its shutdown
 * hook. Before that handle exists, startup failure attempts native upstream stop and preserves the
 * identical primary error even if cleanup rejects. No unrelated or global resources are closed.
 *
 * @param options - Required native auth posture and optional CORS, listener and HTTP log levels.
 * @returns The native running handle; its stop and caller signal use native drain semantics.
 * @throws {TypeError} When the caller's auth posture is invalid.
 * @throws {Error} When no explicit port or host PORT/STREAMS_PORT value is available.
 *
 * @example Guarded streams service on an ephemeral loopback port
 * ```ts
 * import { createStaticCredentialAuthenticator } from '@netscript/service/auth';
 * import { startStreamsService } from '@netscript/plugin-streams/service';
 *
 * const authenticator = createStaticCredentialAuthenticator({
 *   credentials: { local: { subject: 'service:streams', scopes: [], roles: ['service'] } },
 * });
 * const running = await startStreamsService({
 *   auth: { authn: { authenticator, protect: ['/'] } },
 *   serve: { hostname: '127.0.0.1', port: 0 },
 * });
 * console.log(running.addr.port);
 * await running.stop();
 * ```
 */
export async function startStreamsService(options: StreamsServiceOptions): Promise<RunningService> {
  assertServiceAuthPolicy(options?.auth);
  const port = options.serve?.port ?? resolveHostPort();
  const [
    { getAvailablePort },
    { healthChecks },
    { createPluginService },
    { createStreamsServer, waitForFileStreamRead },
    { PLUGIN_PACKAGE_VERSION },
    { createStreamsProxyHandler },
    { createStorageHealthCheck, describeStorageDurability },
  ] = await Promise.all([
    import('@std/net'),
    import('@netscript/service'),
    import('@netscript/plugin/service'),
    import('./bounded-file-store.ts'),
    import('../../src/package-metadata.generated.ts'),
    import('./proxy.ts'),
    import('./durability.ts'),
  ]);
  const dataDir = Deno.env.get('STREAMS_DATA_DIR');
  const durability = await describeStorageDurability(dataDir);
  if (!durability.durable) console.warn(`[streams] Warning: ${durability.message}`);
  const internalPortOverride = Deno.env.get('STREAMS_INTERNAL_PORT');
  const internalPort = await getAvailablePort({
    preferredPort: internalPortOverride ? parseInt(internalPortOverride, 10) : undefined,
  });
  const server = createStreamsServer({ port: internalPort, host: '127.0.0.1', dataDir });
  let tcpSseHub: { readonly url: string; close(): Promise<void> } | undefined;
  let activeSseTransport: 'readable-stream' | 'tcpconn-http1' | undefined;
  try {
    await server.start();
    const tcpConfig = typeof options.tcpConnSse === 'object' ? options.tcpConnSse : undefined;
    const tcpOptIn = options.sseTransport === 'tcpconn-http1' ||
      options.tcpConnSse === true ||
      tcpConfig?.enabled === true;
    if (tcpOptIn) {
      const { startTcpSseHubOrFallback } = await import('@netscript/plugin-streams-core/tcp-sse');
      const hasTls = Boolean(options.serve?.tls) ||
        Boolean(Deno.env.get('NETSCRIPT_TLS_CERT_FILE') && Deno.env.get('NETSCRIPT_TLS_KEY_FILE'));
      const isPublicAuth = 'public' in options.auth && options.auth.public === true;
      const fallbackOrigins = options.cors?.origin === undefined ? readEnvCorsOrigins() : [];
      const originFn = typeof options.cors?.origin === 'function' ? options.cors.origin : undefined;
      let resolveDynamicOrigin:
        | ((req: {
          readonly method: string;
          readonly target: string;
          headers(): Headers;
        }) => Promise<string | undefined>)
        | undefined;
      if (originFn) {
        const { Hono } = await import('hono');
        const originApp = new Hono();
        originApp.all('*', async (c) => {
          const resolved = await originFn(c.req.header('origin') ?? '', c);
          return new Response(null, {
            status: 204,
            headers: resolved ? { 'x-resolved-origin': resolved } : undefined,
          });
        });
        resolveDynamicOrigin = async (req) => {
          const res = await originApp.fetch(
            new Request(`http://127.0.0.1${req.target}`, {
              method: req.method,
              headers: req.headers(),
            }),
          );
          return res.headers.get('x-resolved-origin') ?? undefined;
        };
      }
      const hubResult = startTcpSseHubOrFallback({
        enabled: true,
        hasTls,
        protocol: tcpConfig?.protocol,
        hostname: tcpConfig?.hostname ?? '127.0.0.1',
        port: tcpConfig?.port ?? 0,
        keepaliveIntervalMs: tcpConfig?.keepaliveIntervalMs,
        upstreamBaseUrl: `http://127.0.0.1:${internalPort}`,
        onBeforeDeliver: dataDir ? (req) => waitForFileStreamRead(server, req.path) : undefined,
        resolveHeaders: (req) =>
          resolveHubCorsHeaders(
            options.cors,
            req,
            fallbackOrigins,
            DEFAULT_EXPOSE_HEADERS,
            resolveDynamicOrigin,
          ),
        authorize: isPublicAuth ? undefined : async (req) => {
          if (!('authn' in options.auth) || !options.auth.authn) {
            return { ok: false, status: 401, message: 'Unauthorized' };
          }
          const authResult = await options.auth.authn.authenticator.authenticate(req);
          if (!authResult.ok) {
            return { ok: false, status: 401, message: authResult.reason };
          }
          if (options.auth.authz) {
            try {
              const decision = await options.auth.authz.authorizer.authorize({
                principal: authResult.principal,
                method: req.method,
                path: req.path,
                rawPath: req.rawPath ?? req.path,
              });
              if (!decision.allow) {
                const status = decision.code === 'procedure_not_found'
                  ? 404
                  : decision.code === 'procedure_retired'
                  ? 410
                  : 403;
                return { ok: false, status, message: decision.reason || 'Forbidden' };
              }
            } catch {
              return { ok: false, status: 403, message: 'Forbidden' };
            }
          }
          return {
            ok: true,
            ...(authResult.responseHeaders ? { responseHeaders: authResult.responseHeaders } : {}),
            ...(authResult.setCookies && authResult.setCookies.length > 0
              ? { setCookies: authResult.setCookies }
              : {}),
          };
        },
        onWarning: (diagnostic) => {
          console.warn(JSON.stringify(diagnostic));
        },
        onFallbackWarning: (warning, reason) => {
          tcpConfig?.onFallbackWarning?.(warning, reason);
        },
      });
      activeSseTransport = hubResult.transport;
      if (hubResult.active) {
        tcpSseHub = hubResult.hub;
      }
    }
    const upstreamCheck = healthChecks.custom('durable-streams-server', async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const res = await fetch(`http://127.0.0.1:${internalPort}/`, {
          signal: controller.signal,
        });
        await res.body?.cancel();
        return res.status < 500;
      } finally {
        clearTimeout(timeout);
      }
    });
    const proxyHandler = createStreamsProxyHandler({
      internalPort,
      waitForRead: dataDir ? (path) => waitForFileStreamRead(server, path) : undefined,
      sseTransport: activeSseTransport,
      tcpSseUrl: tcpSseHub?.url,
    });
    return await createPluginService({}, {
      auth: options.auth,
      logger: {
        requestLevel: options.requestLevel ?? 'debug',
        responseLevel: options.responseLevel ?? 'debug',
      },
      name: 'streams',
      version: PLUGIN_PACKAGE_VERSION,
      port,
      serveRpc: false,
      cors: {
        ...options.cors,
        allowMethods: options.cors?.allowMethods ?? [...DEFAULT_ALLOW_METHODS],
        allowHeaders: options.cors?.allowHeaders ?? [...DEFAULT_ALLOW_HEADERS],
        exposeHeaders: options.cors?.exposeHeaders ?? [...DEFAULT_EXPOSE_HEADERS],
      },
      healthChecks: [upstreamCheck, createStorageHealthCheck(durability)],
      rawRoutes: [{ method: 'all', path: '/*', handler: proxyHandler }],
      onShutdown: [async () => {
        if (tcpSseHub) {
          await tcpSseHub.close();
        }
        await server.stop();
      }],
    }).serve(options.serve);
  } catch (error) {
    try {
      if (tcpSseHub) {
        await tcpSseHub.close();
      }
    } catch {
      // Preserve primary startup error.
    }
    try {
      await server.stop();
    } catch {
      // Native cleanup can reject; preserve the primary startup failure without claiming cleanup.
    }
    throw error;
  }
}

/** Retains the legacy host port precedence, parse and missing-value error. */
function resolveHostPort(): number {
  const value = Deno.env.get('PORT') ?? Deno.env.get('STREAMS_PORT');
  if (value === undefined) {
    throw new Error('Streams requires the host-provided PORT environment variable.');
  }
  return Number.parseInt(value, 10);
}
