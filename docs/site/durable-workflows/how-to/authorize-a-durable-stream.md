---
layout: layouts/base.vto
title: Authorize and revoke a durable stream
description: Declare a stream endpoint contract, mount a revocable SSE stream proxy in a service or Fresh route, and stop browser or bearer clients cleanly on revocation.
templateEngine: [vento, md]
order: 104
clientTabs:
  - label: "Browser cookie client (Fresh EventSource)"
    lang: "ts"
    code: |
      // islands/ProjectFeed.tsx
      import { buildStreamEndpointUrl } from '@netscript/contracts/streams';
      import {
        createNetScriptStreamEventSourceV1,
        type NetScriptStreamEventSourceBindingV1,
      } from '@netscript/fresh/streams';
      import { projectFeedStream } from '@app/contracts/feeds.contract.ts';

      export function startProjectFeed(
        projectId: string,
        onCommittedBatch: (batches: readonly unknown[], committedOffset: string) => void,
        onTerminalError: (code: string) => void,
      ) {
        // Omit `offset` here so `createNetScriptStreamEventSourceV1` stays the single offset authority.
        const baseProxyUrl = buildStreamEndpointUrl(projectFeedStream, {
          baseUrl: location.origin,
          params: { projectId },
          query: { view: 'summary' },
        });

        let currentOffset = '-1';
        let currentCursor: string | undefined;
        let binding: NetScriptStreamEventSourceBindingV1 | undefined;
        let stopped = false;
        let consecutiveFailures = 0;
        let reconnectTimer: number | undefined;

        function open() {
          if (stopped) return;
          let uncommitted: unknown[] = [];
          binding = createNetScriptStreamEventSourceV1({
            proxyUrl: baseProxyUrl,
            offset: currentOffset,
            lastObservedCursor: currentCursor,
            onEvent(event) {
              if (event.event === 'data') {
                uncommitted.push(event.payload);
                return;
              }
              if (event.event === 'control' || event.event === 'heartbeat') {
                consecutiveFailures = 0;
                const snap = binding!.snapshot();
                currentOffset = snap.lastCommittedOffset ?? currentOffset;
                currentCursor = snap.lastObservedCursor;
                if (event.event === 'control') {
                  if (uncommitted.length > 0) {
                    const committed = uncommitted;
                    uncommitted = [];
                    onCommittedBatch(committed, currentOffset);
                  }
                  if (event.payload.streamClosed) {
                    stopped = true;
                    binding?.dispose();
                  }
                }
                return;
              }
              if (event.event === 'error') {
                const snap = binding!.snapshot();
                currentOffset = snap.lastCommittedOffset ?? currentOffset;
                currentCursor = snap.lastObservedCursor;
                uncommitted = [];
                binding?.dispose();
                binding = undefined;
                // EventSource.CLOSED (401/403/404/410) sets retryable: false — stop permanently.
                if (!event.payload.retryable || ++consecutiveFailures > 5) {
                  stopped = true;
                  onTerminalError(event.payload.code);
                  return;
                }
                reconnectTimer = setTimeout(open, Math.min(500 * consecutiveFailures, 5_000));
              }
            },
          });
        }

        open();
        return () => {
          stopped = true;
          if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
          binding?.dispose();
        };
      }
  - label: "Bearer / credentialed fetch client (SDK)"
    lang: "ts"
    code: |
      import { buildStreamEndpointUrl } from '@netscript/contracts/streams';
      import {
        bindStreamEventSourceV1,
        createFetchStreamEventSourceV1,
      } from '@netscript/sdk/streams/consumer';
      import { projectFeedStream } from '@app/contracts/feeds.contract.ts';

      declare const apiOrigin: string;
      declare const accessToken: string;
      declare const initialOffset: string;
      declare const signal: AbortSignal;
      declare function onHttpTerminal(status: number, offset?: string): void;

      const url = buildStreamEndpointUrl(projectFeedStream, {
        baseUrl: apiOrigin,
        params: { projectId: 'proj-42' },
        offset: initialOffset,
      });

      const source = createFetchStreamEventSourceV1({
        url,
        fetch: (input, init) => fetch(input, init),
        signal,
        authHeaders: () => ({ authorization: `Bearer ${accessToken}` }),
        // Opt into terminal status codes so 401/403/404/410 close permanently instead of retrying.
        terminalStatuses: [400, 401, 403, 404, 405, 410],
        onHttpError: ({ status, terminal, lastCommittedOffset }) => {
          if (terminal) {
            onHttpTerminal(status, lastCommittedOffset);
          }
        },
      });

      const binding = bindStreamEventSourceV1({
        source,
        onEvent(event) {
          if (event.event === 'error' && !event.payload.retryable) {
            binding.dispose();
          }
        },
      });

      await source.done;
---

# Authorize and revoke a durable stream

The Durable Streams service protects upstream streams with a single server-side secret
(`STREAMS_SECRET`). Browser `EventSource` cannot attach custom `Authorization` headers, and that
shared secret must never reach a browser. Even more important: when a user signs out, loses project
access, or has a session revoked on another instance, an already-open SSE connection must stop
delivering events immediately without advancing the client's committed offset past withheld data.

NetScript solves this with a revocable authorizing SSE stream proxy across four layers:

1. **Contract (`@netscript/contracts/streams`)** — declares the route template, parameter/query
   schemas, access policy, and allowed client credentials (`bearer`, `cookie`, or
   `bearer-or-cookie`).
2. **Proxy runtime (`@netscript/plugin-streams-core/proxy`)** — delegates admission, periodic and
   per-batch re-checks, and push revocation to your application policy while enforcing header
   hygiene, CSRF checks, bounded SSE buffering, and reader caps.
3. **Service mount (`@netscript/service`)** — registers the proxy through `defineService({ streamProxies })`
   or `createService().withStreamProxy()`, binds its contract into `createContractAuthorizer()`, and
   closes active readers cleanly on shutdown.
4. **Clients (`@netscript/fresh/streams` and `@netscript/sdk/streams/consumer`)** — consume the
   proxy URL with control-committed offsets and stop permanently on terminal refusals (`401`,
   `403`, `404`, `410`).

## Step 1 — Declare a stream endpoint contract

Declare stream endpoints beside your oRPC contracts using `defineStreamEndpoint()` from
`@netscript/contracts/streams`. Keep them as sibling exports outside your oRPC router object so
oRPC router traversal and OpenAPI generation are unaffected.

```ts
// contracts/versions/v1/feeds.contract.ts
import { defineStreamEndpoint } from '@netscript/contracts/streams';
import { z } from 'zod';

export const projectFeedStream = defineStreamEndpoint({
  id: 'projects.feed',
  path: '/api/streams/projects/{projectId}',
  params: z.object({
    projectId: z.string().min(1),
  }),
  query: z.object({
    view: z.enum(['summary', 'full']).optional(),
  }),
  clientAuth: 'bearer-or-cookie',
  access: {
    authentication: 'required',
    authorization: { scopes: ['projects:read'] },
  },
  summary: 'Live durable event stream for one project',
});
```

`defineStreamEndpoint()` validates the declaration at construction and returns a deeply frozen,
runtime-free contract:

- Every `{param}` segment in `path` must be covered by `params`.
- Protocol query parameters (`offset`, `live`, `cursor`) are reserved and rejected if declared in
  `query`.
- `clientAuth` defaults to `'bearer-or-cookie'`; `access` defaults to
  `{ authentication: 'required' }` (`authentication: 'optional'` is rejected).
- `isValidStreamOffset()` enforces the single canonical offset grammar shared by URL building,
  proxy admission, and `control` frame validation (1–512 printable non-whitespace ASCII bytes,
  excluding `?`, `#`, and `&`).

## Step 2 — Mount the revocable proxy

Your application owns session storage, membership checks, and revocation state; the proxy stores
no sessions and treats your returned `grant` as opaque. Mount it either in a NetScript service with
`bindStreamProxy()` or directly in a Fresh 2.x route with `createNetScriptStreamProxy()`:

{{ comp.tabbedCode({ tabs: [
  {
    label: "Service mount (defineService + bindStreamProxy)",
    lang: "ts",
    code: "// services/projects/src/main.ts\nimport { defineService } from '@netscript/service';\nimport { createContractAuthorizer } from '@netscript/service/auth';\nimport { bindStreamProxy } from '@netscript/plugin-streams-core/proxy';\nimport { appContract } from '@app/contracts/app.contract.ts';\nimport { projectFeedStream } from '@app/contracts/feeds.contract.ts';\nimport { sessionPolicy, sharedRevocationSource } from './auth/session-policy.ts';\nimport { router } from './router.ts';\n\nconst feedProxy = bindStreamProxy(projectFeedStream, {\n  authorize: async ({ request, params, principal, credentialMode, signal }) => {\n    const session = await sessionPolicy.resolveAndAuthorize(request, {\n      principal,\n      credentialMode,\n      projectId: params.projectId,\n      signal,\n    });\n    if (!session.ok) {\n      return { allow: false, status: session.status, reason: session.reason };\n    }\n    return {\n      allow: true,\n      grant: { sessionId: session.id, subject: session.subject, projectId: params.projectId },\n      expiresAtMs: session.expiresAtMs,\n      setCookies: session.setCookies,\n    };\n  },\n  recheck: async ({ grant, signal }) => {\n    const state = await sessionPolicy.verifyActiveGrant(grant, { signal });\n    if (!state.active) {\n      return { allow: false, reason: state.reason };\n    }\n    return { allow: true, expiresAtMs: state.expiresAtMs };\n  },\n  resolvePath: ({ params }) => `/projects/${encodeURIComponent(params.projectId)}/events`,\n  recheckEveryMs: 30_000,\n  revocationSource: sharedRevocationSource,\n  maxActiveReaders: 1_000,\n  maxReadersPerKey: { key: (grant) => grant.subject, max: 10 },\n});\n\nconst running = await defineService(router, {\n  name: 'projects',\n  auth: {\n    authn: { authenticator: sessionPolicy.authenticator },\n    authz: { authorizer: createContractAuthorizer(appContract) },\n  },\n  streamProxies: [feedProxy],\n});"
  },
  {
    label: "Standalone Fresh 2.x BFF route",
    lang: "ts",
    code: "// routes/api/streams/projects/[projectId].ts\nimport { define } from '@/utils/state.ts';\nimport { createNetScriptStreamProxy } from '@netscript/plugin-streams-core/proxy';\nimport { sessionPolicy, sharedRevocationSource } from '@/auth/session-policy.ts';\n\n// request.url keeps percent-encoding; decode the route segment once.\nconst lastPathSegment = (request: Request): string => {\n  try {\n    return decodeURIComponent(new URL(request.url).pathname.split('/').pop() ?? '');\n  } catch {\n    return '';\n  }\n};\n\nconst proxy = createNetScriptStreamProxy({\n  authorize: async ({ request, credentialMode, signal }) => {\n    const projectId = lastPathSegment(request);\n    const check = await sessionPolicy.resolveCookie(request, {\n      credentialMode,\n      projectId,\n      signal,\n    });\n    return check.ok\n      ? { allow: true, grant: { sessionId: check.sessionId, projectId }, expiresAtMs: check.expiresAtMs }\n      : { allow: false, status: check.status, reason: check.reason };\n  },\n  recheck: ({ grant, signal }) => sessionPolicy.verifyActiveGrant(grant, { signal }),\n  resolvePath: ({ grant }) => `/projects/${encodeURIComponent(grant.projectId)}/events`,\n  clientAuth: 'cookie',\n  recheckEveryMs: 30_000,\n  revocationSource: sharedRevocationSource,\n});\n\nexport const handler = define.handlers({\n  GET(ctx) {\n    return proxy(ctx);\n  },\n});"
  }
] }) }}

When mounted in `defineService({ streamProxies })` or `createService().withStreamProxy(mount)`:

- **Authoritative contract policy.** `ServiceBuilder` automatically binds each mounted
  `StreamEndpointContract` into `createContractAuthorizer()` and
  `createContractOverlayAuthorizer()`. You do not duplicate stream paths in `rawRoutes`.
- **Pre-authn credential and CSRF guards.** Before `withAuthn()` touches credentials or refreshes a
  session, the service selects the exact `credentialMode` (`'bearer'` or `'cookie'`), runs Cookie
  `Origin` and Fetch-Metadata checks (using `allowedOrigins`, `trustProxy`, and `remoteAddr`), and
  restricts `withAuthn()` to the selected credential so a rejected bearer token can never fall back
  to a cookie session.
- **Pre-drain shutdown.** `running.stop()` aborts the service's pre-drain `shutdownSignal` before
  waiting on the HTTP server drain, so open SSE readers close cleanly without stalling shutdown.

### How revocation works mid-stream

The proxy enforces **atomic delivery-unit authorization**:

1. `authorize()` runs *before* resolving the upstream path or opening the upstream Durable Streams
   connection, so unauthenticated callers cannot probe stream existence.
2. Once admitted, the proxy subscribes to `revocationSource` (if configured) and immediately runs a
   `'post-subscribe'` `recheck` to close any race window during subscription setup.
3. Before releasing each validated SSE batch (`event: data` frame(s) plus its cursor-advancing
   `event: control` frame), the proxy runs `recheck` (`'before-delivery'`) with monotonic
   invalidation fencing.
4. Idle connections are re-checked on `recheckEveryMs` (`'idle-interval'`, default `30_000` ms), at
   `expiresAtMs` (`'expiry'`), or immediately when `revocationSource` pushes
   `notify({ action: 'revoked' | 'recheck' })` (`'revocation-signal'`).
5. On denial or expiry, the proxy withholds the pending batch and its committing `control` frame,
   closes downstream immediately, releases the upstream connection, and invokes `onClose` with the
   terminal `StreamProxyCloseReason` (`'revoked'`, `'expired'`, `'shutdown'`, `'client-cancelled'`,
   `'completed'`, `'upstream-error'`, `'policy-error'`, or `'frame-limit-exceeded'`).

{{ comp.apiTable({
  caption: "Key StreamProxyOptions defaults (@netscript/plugin-streams-core/proxy)",
  rows: [
    { name: "recheckEveryMs", type: "number | null", desc: "Periodic idle re-check interval (default 30,000 ms; pass null to disable periodic polling)." },
    { name: "policyTimeoutMs", type: "number", desc: "Timeout for any authorize, recheck, resolvePath, subscribe, or upstreamAuth call (default 5,000 ms)." },
    { name: "upstreamConnectTimeoutMs", type: "number", desc: "Maximum time to open the upstream Durable Streams connection (default 15,000 ms)." },
    { name: "maxPendingBatchBytes", type: "number", desc: "Maximum buffered UTF-8 bytes across pending data and partial blocks (default 4 MiB)." },
    { name: "maxActiveReaders", type: "number", desc: "Maximum concurrent active readers per proxy instance (default 1,000)." },
    { name: "maxReadersPerKey", type: "StreamProxyKeyLimit<TGrant>?", desc: "Optional per-grant reader cap ({ key, max }); rejections return 429 with Retry-After." }
  ]
}) }}

## Step 3 — Consume from cookie or bearer clients

Build the proxy URL from the shared contract with `buildStreamEndpointUrl()` so path parameters,
query parameters, and offsets stay validated on both ends.

{{ comp.tabbedCode({ tabs: clientTabs }) }}

Two client details prevent reconnect loops and duplicate commits:

- **Single offset authority (`proxyUrl`).** `createNetScriptStreamEventSourceV1({ proxyUrl, offset })`
  cannot be combined with `streamPath` or `baseUrl`, does not prepend `/v1/stream/netscript`, and
  throws if `proxyUrl` already carries a conflicting `offset` query parameter. Always dispose and
  rebuild the binding on transient disconnects so reconnection resumes from `lastCommittedOffset`.
- **Terminal HTTP status handling.** By default, `createFetchStreamEventSourceV1` retries all
  non-2xx responses for backward compatibility. When targeting an authorizing proxy, pass
  `terminalStatuses: [400, 401, 403, 404, 405, 410]` so a terminal refusal sets
  `source.readyState = 2` (`CLOSED`), delivers `{ event: 'error', payload: { retryable: false } }`
  through `bindStreamEventSourceV1`, and stops retrying. Native browser `EventSource` also sets
  `readyState === 2` on terminal refusals without revealing the numeric status; use credentialed
  `fetch` (`credentials: 'same-origin'`) with `createFetchStreamEventSourceV1` + `onHttpError` when
  a browser client must distinguish `401` (sign in again) from `403` (forbidden) or `410` (resync).

## Step 4 — Enable revocable authorization on chat stream proxies

`createNetScriptChatStreamProxy` (`@netscript/fresh/ai`) preserves its legacy unauthenticated
behavior when `authorize` and `recheck` are omitted. For production chat routes, opt into
revocable authorization by supplying **both** `authorize` and `recheck` together:

```ts
// routes/api/chat/[sessionId].ts
import { createNetScriptChatStreamProxy } from '@netscript/fresh/ai';
import { sessionPolicy, sharedRevocationSource } from '@/auth/session-policy.ts';

// request.url keeps percent-encoding; decode the route segment once.
const lastPathSegment = (request: Request): string => {
  try {
    return decodeURIComponent(new URL(request.url).pathname.split('/').pop() ?? '');
  } catch {
    return '';
  }
};

const proxy = createNetScriptChatStreamProxy({
  target: (req) => ({ sessionId: lastPathSegment(req) }),
  authorize: async ({ request, credentialMode, signal }) => {
    const sessionId = lastPathSegment(request);
    const check = await sessionPolicy.resolveChatSession(request, {
      credentialMode,
      sessionId,
      signal,
    });
    return check.ok
      ? { allow: true, grant: { sessionId, userId: check.userId }, expiresAtMs: check.expiresAtMs }
      : { allow: false, status: check.status, reason: check.reason };
  },
  recheck: ({ grant, signal }) => sessionPolicy.verifyChatGrant(grant, { signal }),
  clientAuth: 'cookie',
  recheckEveryMs: 30_000,
  revocationSource: sharedRevocationSource,
});

export const handler = { POST: proxy, GET: proxy };
```

In opt-in authorized mode:

- Client `Cookie` and `Authorization` headers are stripped before proxying upstream (only
  server-side `auth` / `getStreamsAuth()` is attached upstream).
- `GET` requests with `live=sse` delegate to `@netscript/plugin-streams-core/proxy` for revocable
  delivery-unit enforcement.
- `POST` and non-SSE `GET` requests pass through admission `authorize` and Cookie Origin /
  Fetch-Metadata checks before contacting upstream.
- Supplying only one of `authorize` or `recheck` — or supplying authorized-only options
  (`clientAuth`, `allowedOrigins`, `trustProxy`, `recheckEveryMs`, `revocationSource`,
  `policyTimeoutMs`, `clock`) without both — throws `TypeError` at construction.

## Next steps

- Read [Durable streams](/durable-workflows/streams/) for producer schemas, restart epochs, and
  file-backed storage.
- Read [Durable chat](/ai/durable-chat/) for chat snapshots, fencing, and live connections.
- Look up every contract and proxy type in the
  [`@netscript/plugin-streams-core` reference](/reference/plugin-streams-core/#revocable-stream-proxy-netscriptplugin-streams-coreproxy)
  and [`@netscript/contracts` reference](/reference/contracts/).
