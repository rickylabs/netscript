import { assert, assertEquals, assertThrows } from '@std/assert';
import { A2UI_PROTOCOL_VERSION, createRendererFunctionCalls } from '@netscript/ai/a2ui';
import {
  createA2uiActionHandler,
  createInMemoryA2uiCapabilityLedger,
  createInMemoryApprovalIntentStore,
  createInMemoryMcpAppGrantStore,
  createMcpAppCallHandler,
  type McpAppCallClientPool,
  type McpAppCallDelegatedClient,
  mintA2uiApprovalIntent,
  mintMcpAppInvocationGrant,
  signMcpAppGrantToken,
  verifyMcpAppGrantToken,
} from '../sandbox.ts';

function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// createMcpAppCallHandler security invariants
// ---------------------------------------------------------------------------

Deno.test('createMcpAppCallHandler: startup requires authorize unless dev opt-out; enforces grants, CSRF, visibility, body cap, and zero shared-pool fallback', async () => {
  let nowMs = 1_700_000_000_000;
  let sharedPoolTouches = 0;
  let delegatedToolCalls = 0;
  let delegatedResourceReads = 0;

  const sharedPool: McpAppCallClientPool = {
    server() {
      sharedPoolTouches += 1;
      return {
        listTools: () => Promise.resolve([]),
        readResource: () => Promise.resolve({ contents: [] }),
      };
    },
    callTool() {
      sharedPoolTouches += 1;
      return Promise.resolve({ toolCallId: 'shared', content: '{}' });
    },
    readResource() {
      sharedPoolTouches += 1;
      return Promise.resolve({ contents: [] });
    },
  };

  assertThrows(() => createMcpAppCallHandler({ clients: sharedPool }));

  const grants = createInMemoryMcpAppGrantStore({ now: () => nowMs });
  const validGrant = mintMcpAppInvocationGrant({
    principalId: 'user-alice',
    tenantId: 'tenant-1',
    sessionId: 'sess-1',
    serverId: 'billing-mcp',
    resourceUri: 'ui://billing.acme.example/invoice',
    allowedTools: ['get_invoice', 'secret_model_only'],
    ttlMs: 60_000,
    now: () => nowMs,
  });
  grants.issue(validGrant);

  const delegatedClient: McpAppCallDelegatedClient = {
    listTools: () =>
      Promise.resolve([
        {
          name: 'billing-mcp__get_invoice',
          remoteName: 'get_invoice',
          serverId: 'billing-mcp',
          _meta: { ui: { visibility: ['model', 'app'] } },
        },
        {
          name: 'billing-mcp__secret_model_only',
          remoteName: 'secret_model_only',
          serverId: 'billing-mcp',
          _meta: { ui: { visibility: ['model'] } },
        },
        {
          name: 'billing-mcp__ungranted_tool',
          remoteName: 'ungranted_tool',
          serverId: 'billing-mcp',
          _meta: { ui: { visibility: ['app'] } },
        },
      ]),
    callTool: (name, args) => {
      delegatedToolCalls += 1;
      return Promise.resolve({
        toolCallId: `call:${name}`,
        content: JSON.stringify({ name, args }),
        state: 'complete',
      });
    },
    readResource: (uri) => {
      delegatedResourceReads += 1;
      return Promise.resolve({
        contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: '<p>ok</p>' }],
      });
    },
  };

  let denyClientResolution = false;
  let throwClientResolution = false;

  const handler = createMcpAppCallHandler({
    authorize: (req) => {
      const uid = req.headers.get('x-user-id');
      if (!uid) return null;
      return {
        principalId: uid,
        tenantId: req.headers.get('x-tenant-id') ?? 'tenant-1',
        sessionId: req.headers.get('x-session-id') ?? 'sess-1',
      };
    },
    csrf: {
      verifyCsrfToken: (req) => req.headers.get('x-csrf-token') === 'valid-csrf',
    },
    grants,
    now: () => nowMs,
    clients: sharedPool,
    resolveClient: () => {
      if (throwClientResolution) throw new Error('delegated auth revoked');
      if (denyClientResolution) return null;
      return delegatedClient;
    },
  });

  const url = 'https://app.acme.example/api/mcp-apps/call';
  const goodHeaders = {
    cookie: 'sid=abc',
    origin: 'https://app.acme.example',
    'sec-fetch-site': 'same-origin',
    'x-csrf-token': 'valid-csrf',
    'x-user-id': 'user-alice',
    'x-netscript-mcp-grant': validGrant.grantId,
  };

  // 1. Oversized raw body rejected 413 before JSON.parse / dispatch.
  const huge = await handler(
    postJson(
      url,
      JSON.stringify({ toolName: 'get_invoice', pad: 'x'.repeat(70_000) }),
      goodHeaders,
    ),
  );
  assertEquals(huge.status, 413);

  // 2. Prototype pollution payload rejected 400.
  const proto = await handler(
    postJson(url, '{"toolName":"get_invoice","args":{"__proto__":{"pwn":true}}}', goodHeaders),
  );
  assertEquals(proto.status, 400);

  // 3. Missing CSRF Origin on cookie request -> 403.
  const missingOrigin = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'get_invoice' } }, {
      cookie: 'sid=abc',
      'x-csrf-token': 'valid-csrf',
      'x-user-id': 'user-alice',
      'x-netscript-mcp-grant': validGrant.grantId,
    }),
  );
  assertEquals(missingOrigin.status, 403);

  // 4. Cross-site Sec-Fetch-Site -> 403.
  const crossSite = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'get_invoice' } }, {
      ...goodHeaders,
      'sec-fetch-site': 'cross-site',
    }),
  );
  assertEquals(crossSite.status, 403);

  // 5. Wrong CSRF token -> 403.
  const badCsrf = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'get_invoice' } }, {
      ...goodHeaders,
      'x-csrf-token': 'wrong',
    }),
  );
  assertEquals(badCsrf.status, 403);

  // 6. Unauthenticated principal -> 401.
  const unauth = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'get_invoice' } }, {
      ...goodHeaders,
      'x-user-id': '',
    }),
  );
  assertEquals(unauth.status, 401);

  // 7. Cross-principal grant use -> 403.
  const crossPrincipal = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'get_invoice' } }, {
      ...goodHeaders,
      'x-user-id': 'user-mallory',
    }),
  );
  assertEquals(crossPrincipal.status, 403);

  // 8. Spoofed query/body serverId differing from grant -> 403.
  const spoofQuery = await handler(
    postJson(
      `${url}?serverId=admin-mcp`,
      { method: 'tools/call', params: { name: 'get_invoice' } },
      goodHeaders,
    ),
  );
  assertEquals(spoofQuery.status, 403);

  const spoofBody = await handler(
    postJson(
      url,
      { serverId: 'admin-mcp', method: 'tools/call', params: { name: 'get_invoice' } },
      goodHeaders,
    ),
  );
  assertEquals(spoofBody.status, 403);

  // 9. Wrong resource URI on resources/read -> 403.
  const wrongResource = await handler(
    postJson(url, {
      method: 'resources/read',
      params: { uri: 'ui://admin.acme.example/secrets' },
    }, goodHeaders),
  );
  assertEquals(wrongResource.status, 403);

  // 10. Tool not in grant.allowedTools -> 403.
  const ungrantedTool = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'ungranted_tool' } }, goodHeaders),
  );
  assertEquals(ungrantedTool.status, 403);

  // 11. Model-only tool (`visibility: ['model']`) rejected even if present in grant -> 403.
  const modelOnly = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'secret_model_only' } }, goodHeaders),
  );
  assertEquals(modelOnly.status, 403);

  // 12. Failed resolveClient (null AND throw) -> 403 with ZERO fallback to sharedPool!
  denyClientResolution = true;
  const nullClientTool = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'get_invoice' } }, goodHeaders),
  );
  assertEquals(nullClientTool.status, 403);
  const nullClientRes = await handler(
    postJson(url, {
      method: 'resources/read',
      params: { uri: 'ui://billing.acme.example/invoice' },
    }, goodHeaders),
  );
  assertEquals(nullClientRes.status, 403);

  denyClientResolution = false;
  throwClientResolution = true;
  const throwClient = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'get_invoice' } }, goodHeaders),
  );
  assertEquals(throwClient.status, 403);

  // Every single hostile case above MUST have caused ZERO dispatches and ZERO sharedPool touches!
  assertEquals(delegatedToolCalls, 0);
  assertEquals(delegatedResourceReads, 0);
  assertEquals(sharedPoolTouches, 0);

  // 13. Legitimate authorized calls succeed for BOTH tools/call and resources/read.
  throwClientResolution = false;
  const okTool = await handler(
    postJson(url, {
      method: 'tools/call',
      params: { name: 'get_invoice', arguments: { id: 'inv-1' } },
    }, goodHeaders),
  );
  assertEquals(okTool.status, 200);
  assertEquals(delegatedToolCalls, 1);

  const okRes = await handler(
    postJson(url, {
      method: 'resources/read',
      params: { uri: 'ui://billing.acme.example/invoice' },
    }, goodHeaders),
  );
  assertEquals(okRes.status, 200);
  assertEquals(delegatedResourceReads, 1);
  assertEquals(sharedPoolTouches, 0);

  // 14. Expired grant rejected 403 with zero dispatches.
  nowMs += 61_000;
  const expired = await handler(
    postJson(url, { method: 'tools/call', params: { name: 'get_invoice' } }, goodHeaders),
  );
  assertEquals(expired.status, 403);
  assertEquals(delegatedToolCalls, 1);
});

Deno.test('HMAC-SHA256 signed MCP App invocation grants verify cleanly and fail closed on tampering or expiry', async () => {
  let nowMs = 1_700_000_000_000;
  const secret = 'test-signing-secret-at-least-32-bytes-long!';
  const grant = mintMcpAppInvocationGrant({
    principalId: 'user-1',
    serverId: 'widgets',
    resourceUri: 'ui://widgets.acme.example/card',
    allowedTools: ['refresh'],
    ttlMs: 30_000,
    now: () => nowMs,
  });

  const token = await signMcpAppGrantToken(grant, secret);
  const verified = await verifyMcpAppGrantToken(token, secret, { now: () => nowMs });
  assertEquals(verified?.grantId, grant.grantId);
  assertEquals(verified?.serverId, 'widgets');

  // Tampering fails closed.
  const tampered = `${token.slice(0, -2)}aa`;
  assertEquals(await verifyMcpAppGrantToken(tampered, secret, { now: () => nowMs }), null);
  assertEquals(
    await verifyMcpAppGrantToken(token, 'different-signing-secret-32-bytes!!', {
      now: () => nowMs,
    }),
    null,
  );

  // Expiry fails closed.
  nowMs += 31_000;
  assertEquals(await verifyMcpAppGrantToken(token, secret, { now: () => nowMs }), null);
});

// ---------------------------------------------------------------------------
// createA2uiActionHandler security invariants
// ---------------------------------------------------------------------------

Deno.test('createA2uiActionHandler: enforces startup authorize, CSRF, Surface Capability Ledger, cross-principal functionCallId isolation, and atomic single-use Approval Intents under concurrency', async () => {
  let nowMs = 1_700_000_000_000;
  const ledger = createInMemoryA2uiCapabilityLedger({ now: () => nowMs });
  const approvalIntents = createInMemoryApprovalIntentStore({ now: () => nowMs });
  const rendererCalls = createRendererFunctionCalls({ defaultTimeoutMs: 5_000 });

  assertThrows(() => createA2uiActionHandler({ ledger }));

  ledger.registerSurface({
    surfaceId: 'inc-surface-1',
    principalId: 'user-alice',
    tenantId: 'tenant-1',
    sessionId: 'sess-1',
    offeredActions: ['approve_restart'],
    offeredFunctions: ['check_quota'],
  });

  let approvedDispatches = 0;
  let agentFnCalls = 0;

  const handler = createA2uiActionHandler({
    authorize: (req) => {
      const uid = req.headers.get('x-user-id');
      if (!uid) return null;
      return {
        principalId: uid,
        tenantId: 'tenant-1',
        sessionId: 'sess-1',
      };
    },
    csrf: {
      verifyCsrfToken: (req) => req.headers.get('x-csrf-token') === 'csrf-ok',
    },
    ledger,
    approvalIntents,
    requireApprovalForActions: ['approve_restart'],
    rendererFunctionCalls: rendererCalls,
    agentFunctions: {
      check_quota: {
        allowedCallers: 'renderer',
        execute: () => {
          agentFnCalls += 1;
          return { remaining: 5 };
        },
      },
    },
    onAction: async (action) => {
      // Simulate async work to verify concurrency protection occurs atomically before dispatch.
      await Promise.resolve();
      approvedDispatches += 1;
      return {
        handled: true,
        replies: [
          {
            version: A2UI_PROTOCOL_VERSION,
            updateDataModel: {
              surfaceId: action.surfaceId,
              path: '/approved',
              value: true,
            },
          },
        ],
      };
    },
  });

  const url = 'https://app.acme.example/api/a2ui/action';
  const aliceHeaders = {
    cookie: 'sid=alice',
    origin: 'https://app.acme.example',
    'sec-fetch-site': 'same-origin',
    'x-csrf-token': 'csrf-ok',
    'x-user-id': 'user-alice',
  };

  const makeActionBody = (
    name: string,
    context: Record<string, unknown>,
    surfaceId = 'inc-surface-1',
  ) => ({
    version: A2UI_PROTOCOL_VERSION,
    action: {
      name,
      surfaceId,
      sourceComponentId: 'btn-approve',
      timestamp: '2026-12-03T00:00:00Z',
      context,
    },
  });

  // 1. Missing CSRF on cookie request -> 403.
  const noCsrf = await handler(
    postJson(url, makeActionBody('approve_restart', {}), {
      cookie: 'sid=alice',
      'x-user-id': 'user-alice',
    }),
  );
  assertEquals(noCsrf.status, 403);

  // 2. Unoffered action name -> 403.
  const unoffered = await handler(
    postJson(url, makeActionBody('delete_cluster', {}), aliceHeaders),
  );
  assertEquals(unoffered.status, 403);

  // 3. Action requiring approval without approvalIntentId -> 403.
  const noIntent = await handler(
    postJson(url, makeActionBody('approve_restart', { serviceId: 'svc-1' }), aliceHeaders),
  );
  assertEquals(noIntent.status, 403);

  // 4. Mint single-use approval intent bound to { serviceId: 'svc-1' }.
  const intent = await mintA2uiApprovalIntent({
    surfaceId: 'inc-surface-1',
    principalId: 'user-alice',
    tenantId: 'tenant-1',
    sessionId: 'sess-1',
    operation: 'approve_restart',
    args: { serviceId: 'svc-1' },
    ttlMs: 30_000,
    now: () => nowMs,
  });
  approvalIntents.create(intent);

  // 4a. Mutated args (`serviceId: 'svc-prod-db'`) MUST fail canonicalArgsHash check (403) without consuming intent!
  const mutatedArgs = await handler(
    postJson(
      url,
      makeActionBody('approve_restart', {
        approvalIntentId: intent.intentId,
        serviceId: 'svc-prod-db',
      }),
      aliceHeaders,
    ),
  );
  assertEquals(mutatedArgs.status, 403);

  // 4b. Cross-principal attempt MUST fail (403) without consuming Alice's intent!
  const crossUser = await handler(
    postJson(
      url,
      makeActionBody('approve_restart', {
        approvalIntentId: intent.intentId,
        serviceId: 'svc-1',
      }),
      { ...aliceHeaders, 'x-user-id': 'user-mallory' },
    ),
  );
  assertEquals(crossUser.status, 403);
  assertEquals(approvedDispatches, 0);

  // 4c. Concurrent duplicate storm (10 simultaneous POSTs) -> EXACTLY 1 succeeds, 9 fail 403, 1 dispatch!
  const stormResponses = await Promise.all(
    Array.from({ length: 10 }, () =>
      handler(
        postJson(
          url,
          makeActionBody('approve_restart', {
            approvalIntentId: intent.intentId,
            serviceId: 'svc-1',
          }),
          aliceHeaders,
        ),
      )),
  );
  const statusCodes = stormResponses.map((r) => r.status);
  assertEquals(statusCodes.filter((s) => s === 200).length, 1);
  assertEquals(statusCodes.filter((s) => s === 403).length, 9);
  assertEquals(approvedDispatches, 1);

  // 4d. Sequential replay after consumption -> 403, still 1 dispatch.
  const replay = await handler(
    postJson(
      url,
      makeActionBody('approve_restart', {
        approvalIntentId: intent.intentId,
        serviceId: 'svc-1',
      }),
      aliceHeaders,
    ),
  );
  assertEquals(replay.status, 403);
  assertEquals(approvedDispatches, 1);

  // 5. Expired approval intent -> 403, zero dispatches.
  const expiringIntent = await mintA2uiApprovalIntent({
    surfaceId: 'inc-surface-1',
    principalId: 'user-alice',
    tenantId: 'tenant-1',
    sessionId: 'sess-1',
    operation: 'approve_restart',
    args: { serviceId: 'svc-2' },
    ttlMs: 5_000,
    now: () => nowMs,
  });
  approvalIntents.create(expiringIntent);
  nowMs += 6_000;
  const expiredRes = await handler(
    postJson(
      url,
      makeActionBody('approve_restart', {
        approvalIntentId: expiringIntent.intentId,
        serviceId: 'svc-2',
      }),
      aliceHeaders,
    ),
  );
  assertEquals(expiredRes.status, 403);
  assertEquals(approvedDispatches, 1);

  // 6. rendererFunctionResponse (no surfaceId!) correlated strictly via pendingFunctionCalls ledger.
  const callPromise = rendererCalls.register('fc-alice-1', {
    principalId: 'user-alice',
    sessionId: 'sess-1',
  });
  ledger.registerPendingFunctionCall({
    functionCallId: 'fc-alice-1',
    principalId: 'user-alice',
    tenantId: 'tenant-1',
    sessionId: 'sess-1',
    expiresAt: nowMs + 10_000,
  });

  // 6a. Cross-principal attempt MUST fail 403 and MUST NOT poison Alice's pending entry!
  const stolenFnResp = await handler(
    postJson(
      url,
      {
        version: A2UI_PROTOCOL_VERSION,
        rendererFunctionResponse: { functionCallId: 'fc-alice-1', value: 'forged' },
      },
      { ...aliceHeaders, 'x-user-id': 'user-mallory' },
    ),
  );
  assertEquals(stolenFnResp.status, 403);

  // 6b. Legitimate principal succeeds and resolves the pending promise.
  const aliceFnResp = await handler(
    postJson(
      url,
      {
        version: A2UI_PROTOCOL_VERSION,
        rendererFunctionResponse: { functionCallId: 'fc-alice-1', value: 'legit-result' },
      },
      aliceHeaders,
    ),
  );
  assertEquals(aliceFnResp.status, 200);
  assertEquals(await callPromise, 'legit-result');

  // 6c. Replaying consumed functionCallId fails 403.
  const replayFnResp = await handler(
    postJson(
      url,
      {
        version: A2UI_PROTOCOL_VERSION,
        rendererFunctionResponse: { functionCallId: 'fc-alice-1', value: 'replay' },
      },
      aliceHeaders,
    ),
  );
  assertEquals(replayFnResp.status, 403);

  // 7. callAgentFunction allowed only for offered function on owned surface.
  const forbiddenFn = await handler(
    postJson(
      url,
      {
        version: A2UI_PROTOCOL_VERSION,
        callAgentFunction: {
          surfaceId: 'inc-surface-1',
          functionCallId: 'af-1',
          callFunction: { '@call': 'unoffered_fn', args: {} },
        },
      },
      aliceHeaders,
    ),
  );
  assertEquals(forbiddenFn.status, 403);
  assertEquals(agentFnCalls, 0);

  const okFn = await handler(
    postJson(
      url,
      {
        version: A2UI_PROTOCOL_VERSION,
        callAgentFunction: {
          surfaceId: 'inc-surface-1',
          functionCallId: 'af-2',
          callFunction: { '@call': 'check_quota', args: {} },
        },
      },
      aliceHeaders,
    ),
  );
  assertEquals(okFn.status, 200);
  const okFnJson = await okFn.json();
  assert(okFnJson.ok === true && okFnJson.handled === true);
  assertEquals(agentFnCalls, 1);

  rendererCalls.dispose();
});
