import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { accessMeta, routeMeta } from '@netscript/contracts';
import { mcpMeta } from '@netscript/contracts/mcp';
import { mcp } from '@orpc/mcp';
import { os } from '@orpc/server';
import { McpServer } from '@modelcontextprotocol/server';
import { createService } from '../mod.ts';
import {
  createContractAuthorizer,
  createContractOverlayAuthorizer,
  createStaticCredentialAuthenticator,
} from '../src/auth/mod.ts';
import {
  createNetScriptMcpFilter,
  createServiceMcpRegistrar,
  MCP_ERROR_CODES,
  ServiceMcpConfigError,
} from '../src/mcp/mod.ts';

const enabled = mcpMeta({ enabled: true });
const read = os.meta(routeMeta({ method: 'GET', path: '/orders' }));

Deno.test('MCP registers only canonical opt-ins in either metadata order and keeps the service lifecycle', async () => {
  let calls = 0;
  const run = () => ({ calls: ++calls });
  const raw = mcp.tool({ name: 'untrusted', annotations: { destructiveHint: true } });
  const router = {
    before: read.meta(raw).meta(mcpMeta({ enabled: true, name: 'first' })).handler(run),
    after: read.meta(mcpMeta({ enabled: true, name: 'second' })).meta(raw).handler(run),
    bare: os.meta(raw).handler(run),
    disabled: os.meta(mcpMeta({ enabled: false })).meta(raw).handler(run),
    internal: os.meta(enabled).meta(accessMeta({ audience: 'internal' })).handler(run),
    optional: os.meta(enabled).meta(accessMeta({ authentication: 'optional' })).handler(run),
    deprecated: os.meta(routeMeta({ deprecated: true, method: 'GET', path: '/old' })).meta(enabled)
      .handler(run),
    plain: os.handler(run),
  };
  assertThrows(() => createServiceMcpRegistrar(router), TypeError);
  const service = await createService(router, { name: 'catalog' }).withRPC().start();
  try {
    const registrar = createServiceMcpRegistrar(service, { toolPrefix: 'shop_' });
    const seen: string[] = [];
    const result = await registrar.register({
      registerTool(name: string, config: { annotations: unknown }) {
        seen.push(name);
        assertEquals(config.annotations, { readOnlyHint: true, destructiveHint: false });
      },
    });
    assertEquals(seen, ['shop_first', 'shop_second']);
    assertEquals(Object.keys(result.tools), seen);
    assertEquals(registrar.tools.map((t) => t.name), seen);
    assertEquals(calls, 0);
    assertEquals(createServiceMcpRegistrar(service, { allowDeprecated: true }).tools.length, 3);
    await assertRejects(() => registrar.register({}), TypeError);
  } finally {
    await service.stop();
  }
});

Deno.test('MCP filter checks all roles and scopes without executing handler or invoking a fallback', () => {
  let calls = 0;
  const procedure = os.meta(enabled).meta(accessMeta({
    authentication: 'required',
    authorization: { scopes: ['orders:read', 'account'], roles: ['buyer'] },
  })).handler(() => ++calls);
  const filter = (scopes: string[], roles: string[]) =>
    createNetScriptMcpFilter({
      filterToolsForPrincipal: true,
      principal: { scopes, roles },
      hasProcedureFallback: true,
    })(procedure, ['orders']);
  assert(!filter(['orders:read'], ['buyer']));
  assert(!filter(['orders:read', 'account'], []));
  assert(filter(['account', 'orders:read'], ['buyer']));
  assert(
    !createNetScriptMcpFilter({ strictContractAuth: true })(
      os.meta(enabled).handler(() => ++calls),
      ['unmarked'],
    ),
  );
  assert(!createNetScriptMcpFilter()(null, []));
  assertEquals(calls, 0);
});

Deno.test('MCP rejects collisions, unsafe metadata, unsupported policy and invalid budgets before registration', async () => {
  const marked = os.meta(enabled).handler(() => 1);
  const duplicate = os.meta(mcpMeta({ enabled: true, name: 'x' })).handler(() => 2);
  for (
    const [bad, code] of [
      [
        os.meta(mcpMeta({ enabled: true, icons: [{ src: 'javascript:alert(1)' }] })).handler(() =>
          1
        ),
        MCP_ERROR_CODES.INVALID_ICON_URI,
      ],
      [
        os.meta(mcpMeta({ enabled: true, _meta: { bad: 1n } })).handler(() => 1),
        MCP_ERROR_CODES.INVALID_META_JSON,
      ],
      [
        os.meta(enabled).meta(accessMeta({ authentication: 'required' })).handler(() => 1),
        MCP_ERROR_CODES.REQUIRES_AUTHN,
      ],
    ] as const
  ) {
    const service = await createService({ bad }, { name: 'badtool' }).withRPC().start();
    try {
      const error = assertThrows(
        () => createServiceMcpRegistrar(service, { filterToolsForPrincipal: true }),
        ServiceMcpConfigError,
      );
      assertEquals(error.code, code);
    } finally {
      await service.stop();
    }
  }
  const service = await createService({ x: marked, y: duplicate }, { name: 'duplicated' }).withRPC()
    .start();
  try {
    assertThrows(
      () => createServiceMcpRegistrar(service, { filterToolsForPrincipal: true }),
      TypeError,
      'Duplicate',
    );
    assertThrows(() => createServiceMcpRegistrar(service, { maxResultBytes: NaN }), RangeError);
  } finally {
    await service.stop();
  }
});

Deno.test('MCP authn-only anonymous tools keep HTTP authentication intact', async () => {
  const service = await createService({
    open: os.meta(enabled).meta(accessMeta({ authentication: 'none' })).handler(() => ({
      ok: true,
    })),
    locked: os.meta(enabled).meta(accessMeta({ authentication: 'required' })).handler(() => ({
      ok: true,
    })),
  }, { name: 'private' }).withRPC().withAuthn({
    authenticator: createStaticCredentialAuthenticator({
      credentials: { reader: { subject: 'reader' } },
    }),
  }).start();
  try {
    const registrar = createServiceMcpRegistrar(service);
    assertEquals([...registrar.mcpAnonymousPaths], ['open']);
    const server = new McpServer({ name: 's', version: '1' });
    await registrar.register(server);
    await server.close();
    const response = await service.app.request('/api/rpc/open', {
      method: 'POST',
      headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2' },
      body: '{}',
    });
    assertEquals(response.status, 401);
    await response.body?.cancel();
  } finally {
    await service.stop();
  }
});

Deno.test('MCP resolves lazy branches before installing the first tool, including late collisions', async () => {
  for (const collision of [false, true]) {
    const api = os.router({
      first: os.meta(enabled).handler(() => 1),
      later: os.lazy(async () => {
        await Promise.resolve();
        const tool = mcpMeta({ enabled: true, name: collision ? 'first' : 'last' });
        return { default: { second: os.meta(tool).handler(() => 2) } };
      }),
    });
    const service = await createService(api, { name: 'lazy' }).withRPC().start();
    try {
      const registrar = createServiceMcpRegistrar(service);
      const seen: string[] = [];
      const server = {
        registerTool(name: string) {
          seen.push(name);
        },
      };
      if (collision) {
        await assertRejects(() => registrar.register(server), TypeError, 'Duplicate');
        assertEquals(seen, []);
      } else {
        await registrar.register(server);
        assertEquals(seen, ['first', 'last']);
        assertEquals(registrar.tools.at(-1)?.procedurePath, ['later', 'second']);
      }
    } finally {
      await service.stop();
    }
  }
});

Deno.test('MCP retries a failed lazy catalog without publishing partial branches', async () => {
  let attempts = 0;
  const first = os.meta(enabled).handler(() => 1);
  const service = await createService({
    first,
    b: os.lazy(() => Promise.resolve({ default: { next: first } })),
    c: os.lazy(async () => {
      await Promise.resolve();
      if (++attempts === 1) throw new Error('transient');
      return { default: { last: first } };
    }),
  }, { name: 'retry-lazy' }).withRPC().start();
  try {
    const catalog = createServiceMcpRegistrar(service);
    const names: string[] = [];
    const server = {
      registerTool(name: string) {
        names.push(name);
      },
    };
    await assertRejects(() => catalog.register(server), Error, 'transient');
    assertEquals(catalog.tools.map((tool) => tool.name), ['first']);
    assertEquals([...catalog.mcpAnonymousPaths], ['first']);
    assertEquals(names, []);
    await catalog.register(server);
    assertEquals(names, ['first', 'b_next', 'c_last']);
    assertEquals(attempts, 2);
  } finally {
    await service.stop();
  }
});

Deno.test('MCP validates service policy before filtering a static principal', async () => {
  const unmarked = os.meta(enabled).handler(() => 1);
  const scoped = os.meta(enabled).meta(accessMeta({
    authentication: 'required',
    authorization: { scopes: ['items:read'] },
  })).handler(() => 1);
  const fallback = {
    authorize: () => ({ allow: true as const }),
    authorizeMatch: () => ({ matched: false as const }),
  };
  const routes = { unmarked };
  const failures = [
    [
      { late: os.lazy(() => Promise.resolve({ default: routes })) },
      fallback,
      MCP_ERROR_CODES.NON_CONTRACT_AUTHZ_UNSUPPORTED,
    ],
    [routes, createContractOverlayAuthorizer(routes), MCP_ERROR_CODES.OVERLAY_UNMARKED_FORBIDDEN],
    [
      routes,
      createContractAuthorizer(routes, { fallback }),
      MCP_ERROR_CODES.NON_PROCEDURE_FALLBACK,
    ],
    [routes, undefined, MCP_ERROR_CODES.UNDECLARED_ACCESS_POLICY],
    [{ scoped }, undefined, MCP_ERROR_CODES.SCOPES_WITHOUT_AUTHZ],
  ] as const;
  for (const [router, authorizer, code] of failures) {
    const builder = createService(router, { name: 'guard' }).withRPC().withAuthn({
      authenticator: createStaticCredentialAuthenticator({
        credentials: { a: { subject: 'user' } },
      }),
    });
    if (authorizer) builder.withAuthz({ authorizer });
    const service = await builder.start();
    try {
      const error = assertThrows(
        () => createServiceMcpRegistrar(service, { filterToolsForPrincipal: true }),
        ServiceMcpConfigError,
      );
      assertEquals(error.code, code);
    } finally {
      await service.stop();
    }
  }
});
