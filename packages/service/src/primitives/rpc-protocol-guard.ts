/** Protocol negotiation for matched oRPC v2 calls, inside the CORS boundary.
 * @module
 */
import { getOpenAPIMeta } from '@orpc/openapi';
import {
  RPC_DEFAULT_ALLOW_METHODS,
  RPCMatcher,
  type RPCMatcherOptions,
  type StandardHandlerOptions,
} from '@orpc/server/standard';
import type { ServiceHandlerPlugin } from '../types.ts';
import { isOrpcRouter, type OrpcRouter } from './orpc-router.ts';

/** Canonical RPC protocol negotiation header name. */
export const RPC_PROTOCOL_HEADER = 'X-NetScript-RPC-Protocol';

/** Canonical lowercase header name for case-insensitive lookup. */
export const RPC_PROTOCOL_HEADER_LOWER = 'x-netscript-rpc-protocol';

/** Protocol token sent by the current SDK. */
export const RPC_PROTOCOL_V2 = 'orpc-v2';

/** Match the SDK's GET and HEAD query transport without exposing writes to GET. */
export function rpcMethods(allowGet: boolean): RPCMatcherOptions['allowMethods'] {
  if (!allowGet) return RPC_DEFAULT_ALLOW_METHODS;
  return (method, procedure) => {
    if (method !== 'GET') return RPC_DEFAULT_ALLOW_METHODS.includes(method);
    const declared = getOpenAPIMeta(procedure)?.method;
    return declared === 'GET' || declared === 'HEAD';
  };
}

/**
 * Strip strictly HTTP optional whitespace (ASCII SP `0x20` and HTAB `0x09`, RFC 9110 §5.5).
 * Unlike `String.prototype.trim()`, this preserves non-ASCII whitespace such as `\u00a0`
 * so invalid protocol tokens are rejected verbatim rather than coerced to `orpc-v2`.
 */
function trimHttpOws(value: string): string {
  return value.replace(/^[ \t]+|[ \t]+$/g, '');
}

function readHeaderCaseInsensitive(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  lowerName: string,
): string | undefined {
  let raw = headers[lowerName];
  if (raw === undefined) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === lowerName) {
        raw = value;
        break;
      }
    }
  }
  if (raw === undefined) {
    return undefined;
  }
  if (Array.isArray(raw)) {
    return raw.length === 0 ? undefined : trimHttpOws(raw.join(', '));
  }
  return trimHttpOws(raw);
}

function isPath(value: string): value is `/${string}` {
  return value.startsWith('/');
}

/**
 * Build an immutable path predicate that returns `true` only when `requestPath`
 * matches a real RPC procedure on `router` under one of the snapshotted `prefixes`.
 */
export function createRpcPathMatcher(
  router: unknown,
  prefixes: readonly string[],
): (requestPath: string) => Promise<boolean> {
  const snapshotPrefixes = prefixes
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => (entry === '/' ? '/' : entry.replace(/\/+$/, '')));

  if (!snapshotPrefixes.length || !isOrpcRouter(router)) {
    return () => Promise.resolve(false);
  }

  const matcher = new RPCMatcher(router);
  return async (requestPath: string): Promise<boolean> => {
    if (!isPath(requestPath)) return false;
    for (const prefix of snapshotPrefixes) {
      if (!isPath(prefix)) continue;
      const mount = prefix === '/' ? undefined : prefix;
      // Preflight tests a path only. POST is supported by every RPC procedure.
      if (await matcher.match('POST', requestPath, mount)) {
        return true;
      }
    }
    return false;
  };
}

/** Add one negotiated variant without dropping CORS or protocol tokens. */
export function appendVaryToken(
  headers: Record<string, string | string[] | undefined>,
  token: string,
): void {
  const targetLower = token.toLowerCase();
  let existingRaw: string | string[] | undefined = headers.vary;

  // Normalize any mixed-case Vary keys into lowercase `vary` so `@orpc/server` `CORSHandlerPlugin`
  // and Fetch response conversion see a single merged header.
  for (const key of Object.keys(headers)) {
    if (key !== 'vary' && key.toLowerCase() === 'vary') {
      const value = headers[key];
      if (existingRaw === undefined) {
        existingRaw = value;
      } else if (value !== undefined) {
        const left = Array.isArray(existingRaw) ? existingRaw.join(', ') : existingRaw;
        const right = Array.isArray(value) ? value.join(', ') : value;
        existingRaw = `${left}, ${right}`;
      }
      delete headers[key];
    }
  }

  const existing = Array.isArray(existingRaw) ? existingRaw.join(', ') : existingRaw;
  if (!existing || existing.trim().length === 0) {
    headers.vary = token;
    return;
  }

  const parts = existing.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.includes('*')) {
    headers.vary = '*';
    return;
  }
  if (parts.some((part) => part.toLowerCase() === targetLower)) {
    headers.vary = parts.join(', ');
    return;
  }

  headers.vary = `${parts.join(', ')}, ${token}`;
}

/** Reject stale SDKs before decoding input and preserve fallthrough for other routes. */
export class ProtocolGuardHandlerPlugin implements ServiceHandlerPlugin {
  readonly name = 'netscript-rpc-protocol-guard';
  readonly before: readonly string[] = ['~cors'];
  readonly #matcher: RPCMatcher;

  constructor(router: OrpcRouter, options: RPCMatcherOptions) {
    this.#matcher = new RPCMatcher(router, options);
  }

  /** CORS ends preflight before the guard. Scope its response to the same RPC procedures. */
  preflight(): ServiceHandlerPlugin {
    return {
      name: 'netscript-rpc-preflight',
      after: ['~cors'],
      init: (options) => ({
        ...options,
        routingInterceptors: [
          async ({ request, prefix, next }) => {
            if (request.method !== 'OPTIONS') return await next();
            const pathname = request.url.split('?', 1)[0];
            if (!isPath(pathname) || !(await this.#matcher.match('POST', pathname, prefix))) {
              return { matched: false, response: undefined };
            }
            const result = await next();
            if (result.matched) appendVaryToken(result.response.headers, RPC_PROTOCOL_HEADER);
            return result;
          },
          ...options.routingInterceptors ?? [],
        ],
      }),
    };
  }

  init(options: StandardHandlerOptions<object>): StandardHandlerOptions<object> {
    return {
      ...options,
      routingInterceptors: [
        ...options.routingInterceptors ?? [],
        async ({ request, prefix, next }) => {
          if (request.method === 'OPTIONS') return await next();
          const protocol = readHeaderCaseInsensitive(request.headers, RPC_PROTOCOL_HEADER_LOWER);
          if (protocol !== RPC_PROTOCOL_V2) {
            const pathname = request.url.split('?', 1)[0];
            if (
              !isPath(pathname) ||
              !(await this.#matcher.match(
                request.method === 'HEAD' ? 'GET' : request.method,
                pathname,
                prefix,
              ))
            ) return await next();
            const stale = protocol === undefined || protocol === 'orpc-v1';
            // v1 decoders require an embedded status. v2 rejects that field.
            return {
              matched: true,
              response: {
                status: 426,
                headers: { vary: RPC_PROTOCOL_HEADER },
                body: {
                  json: {
                    defined: false,
                    code: stale ? 'CLIENT_UPGRADE_REQUIRED' : 'CLIENT_PROTOCOL_UNSUPPORTED',
                    ...(stale ? { status: 426 } : {}),
                    message: stale
                      ? 'Client RPC protocol is outdated; reload or upgrade.'
                      : 'Unsupported RPC protocol.',
                    data: { expectedProtocol: RPC_PROTOCOL_V2, receivedProtocol: protocol ?? null },
                  },
                },
              },
            };
          }
          const result = await next();
          if (result.matched) appendVaryToken(result.response.headers, RPC_PROTOCOL_HEADER);
          return result;
        },
      ],
    };
  }
}
