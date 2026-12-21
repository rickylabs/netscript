import { assertEquals, assertThrows } from '@std/assert';
import { implement } from '@orpc/server';
import { accessMeta, baseContract, routeMeta, SuccessSchema } from '@netscript/contracts';
import { createContractAuthorizer, createService, type ServiceApp } from '../../mod.ts';
import {
  type ContractPolicyContract,
  createCompositeAuthenticator,
  createContractOverlayAuthorizer,
  createInstallationSecret,
  createInternalCredentialAuthenticator,
  createStaticCredentialAuthenticator,
  deriveInternalCredential,
  type InstallationSecret,
} from '../../src/auth/mod.ts';

/**
 * Route-precedence regressions: oRPC selects a static OpenAPI route over a parameter route over a
 * wildcard, and normalizes encoded unreserved characters. Authorization must reach the procedure oRPC
 * actually executes, whatever order the contract declares the overlapping procedures in.
 */

const SERVICE = 'catalog';
const USER_TOKEN = 'user-session-token';

type Method = 'GET' | 'POST';
type Kind = 'public' | 'internal';

interface RouteSpec {
  readonly label: string;
  readonly kind: Kind;
  readonly method: Method;
  readonly path: `/${string}`;
}

interface Scenario {
  readonly name: string;
  readonly routes: readonly [RouteSpec, RouteSpec];
  /** Request path (under `/api`) and the procedure oRPC executes for it. */
  readonly probes: readonly { readonly path: string; readonly reaches: string }[];
}

const SCENARIOS: readonly Scenario[] = [
  {
    name: 'internal static beside public parameter',
    routes: [
      { label: 'public-param', kind: 'public', method: 'POST', path: '/items/{id}' },
      { label: 'internal-static', kind: 'internal', method: 'POST', path: '/items/admin' },
    ],
    probes: [
      { path: '/api/items/admin', reaches: 'internal-static' },
      { path: '/api/items/42', reaches: 'public-param' },
      // The v2 matcher normalizes encoded unreserved characters before lookup.
      { path: '/api/items/%61dmin', reaches: 'internal-static' },
    ],
  },
  {
    name: 'internal parameter beside public static',
    routes: [
      { label: 'internal-param', kind: 'internal', method: 'POST', path: '/items/{id}' },
      { label: 'public-static', kind: 'public', method: 'POST', path: '/items/public' },
    ],
    probes: [
      { path: '/api/items/public', reaches: 'public-static' },
      { path: '/api/items/42', reaches: 'internal-param' },
      // The normalized path runs the static procedure.
      { path: '/api/items/p%75blic', reaches: 'public-static' },
    ],
  },
  {
    name: 'internal static beside public wildcard',
    routes: [
      { label: 'public-wildcard', kind: 'public', method: 'GET', path: '/files/{+path}' },
      { label: 'internal-static', kind: 'internal', method: 'GET', path: '/files/admin/keys' },
    ],
    probes: [
      { path: '/api/files/admin/keys', reaches: 'internal-static' },
      { path: '/api/files/a/b/c', reaches: 'public-wildcard' },
      // Encoded unreserved characters resolve to the same static procedure.
      { path: '/api/files/%61dmin/keys', reaches: 'internal-static' },
    ],
  },
  {
    name: 'internal parameter beside public wildcard',
    routes: [
      { label: 'public-wildcard', kind: 'public', method: 'GET', path: '/files/{+path}' },
      { label: 'internal-param', kind: 'internal', method: 'GET', path: '/files/{id}' },
    ],
    probes: [
      { path: '/api/files/one', reaches: 'internal-param' },
      { path: '/api/files/one/two', reaches: 'public-wildcard' },
    ],
  },
];

/**
 * `overlay` and `strict` mark public procedures `authentication: 'none'`; `overlay-unmarked`
 * leaves them unmarked in an otherwise-public service (`allowAnonymous: ['/api']`).
 */
const AUTHORIZERS = {
  overlay: createContractOverlayAuthorizer,
  strict: createContractAuthorizer,
  'overlay-unmarked': createContractOverlayAuthorizer,
} as const;

interface Harness {
  readonly app: ServiceApp;
  readonly executed: string[];
}

function procedureFor(spec: RouteSpec, unmarkedPublic: boolean) {
  const route = baseContract.meta(routeMeta({ method: spec.method, path: spec.path })).output(
    SuccessSchema,
  );
  if (spec.kind === 'internal') return route.meta(accessMeta({ audience: 'internal' }));
  return unmarkedPublic ? route : route.meta(accessMeta({ authentication: 'none' }));
}

function harness(
  routes: readonly [RouteSpec, RouteSpec],
  authorizer: keyof typeof AUTHORIZERS,
  secret: InstallationSecret,
): Harness {
  const [firstSpec, secondSpec] = routes;
  const unmarkedPublic = authorizer === 'overlay-unmarked';
  const contract = {
    first: procedureFor(firstSpec, unmarkedPublic),
    second: procedureFor(secondSpec, unmarkedPublic),
  };
  const executed: string[] = [];
  const implemented = implement(contract);
  const router = implemented.router({
    first: implemented.first.handler(() => {
      executed.push(firstSpec.label);
      return { success: true };
    }),
    second: implemented.second.handler(() => {
      executed.push(secondSpec.label);
      return { success: true };
    }),
  });
  const policyContract: ContractPolicyContract = contract;
  const app = createService(router, { name: SERVICE })
    .withRPC()
    .withAuthn({
      authenticator: createCompositeAuthenticator([
        createInternalCredentialAuthenticator({ secret, service: SERVICE }),
        createStaticCredentialAuthenticator({
          credentials: { [USER_TOKEN]: { subject: 'user:alice' } },
        }),
      ]),
      ...(unmarkedPublic ? { allowAnonymous: ['/api', '/health'] } : {}),
    })
    .withAuthz({ authorizer: AUTHORIZERS[authorizer](policyContract) })
    .build();
  return { app, executed };
}

async function call(
  { app, executed }: Harness,
  method: Method,
  path: string,
  bearer?: string,
): Promise<{ readonly status: number; readonly executed: readonly string[] }> {
  executed.length = 0;
  const response = await app.request(path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    ...(method === 'POST' ? { body: '{}' } : {}),
  });
  await response.body?.cancel();
  return { status: response.status, executed: [...executed] };
}

for (const scenario of SCENARIOS) {
  for (const authorizer of ['overlay', 'strict', 'overlay-unmarked'] as const) {
    Deno.test(`${authorizer}: ${scenario.name}, both declaration orders`, async () => {
      const secret = await createInstallationSecret(new Uint8Array(32).fill(7));
      const credential = await deriveInternalCredential(secret, SERVICE);
      const kindOf = new Map(scenario.routes.map((route) => [route.label, route]));
      const orders = {
        declared: scenario.routes,
        reversed: [scenario.routes[1], scenario.routes[0]] as const,
      };

      for (const [order, routes] of Object.entries(orders)) {
        const target = harness(routes, authorizer, secret);
        for (const probe of scenario.probes) {
          const route = kindOf.get(probe.reaches);
          if (!route) throw new Error(`unknown probe target ${probe.reaches}`);
          const context = `${order} order: ${probe.path} → ${probe.reaches}`;

          if (route.kind === 'internal') {
            assertEquals(
              await call(target, route.method, probe.path),
              { status: 401, executed: [] },
              `anonymous, ${context}`,
            );
            assertEquals(
              await call(target, route.method, probe.path, USER_TOKEN),
              { status: 403, executed: [] },
              `session, ${context}`,
            );
            assertEquals(
              await call(target, route.method, probe.path, credential),
              { status: 200, executed: [probe.reaches] },
              `credentialed, ${context}`,
            );
          } else {
            assertEquals(
              await call(target, route.method, probe.path),
              { status: 200, executed: [probe.reaches] },
              `anonymous, ${context}`,
            );
          }
        }
      }
    });
  }
}

Deno.test('same-route procedures with different access are rejected at construction', () => {
  // oRPC would pick between these by router key order, which the contract cannot see.
  const ambiguous = {
    open: baseContract.meta(routeMeta({ method: 'POST', path: '/jobs/{id}' })).output(SuccessSchema)
      .meta(accessMeta({ authentication: 'none' })),
    sealed: baseContract.meta(routeMeta({ method: 'POST', path: '/jobs/{jobId}' })).output(
      SuccessSchema,
    )
      .meta(accessMeta({ audience: 'internal' })),
  };
  const consistent = {
    a: baseContract.meta(routeMeta({ method: 'POST', path: '/jobs/{id}' })).output(SuccessSchema),
    b: baseContract.meta(routeMeta({ method: 'POST', path: '/jobs/{jobId}' })).output(
      SuccessSchema,
    ),
  };

  for (const factory of Object.values(AUTHORIZERS)) {
    assertThrows(
      () => factory(ambiguous),
      Error,
      'procedures with different access share an OpenAPI route: open, sealed',
    );
    factory(consistent);
  }
});

Deno.test('raw routes resolve by the path Hono dispatches and cannot shadow default projections', async () => {
  const contract = {
    defaults: { sync: baseContract.output(SuccessSchema) },
  };
  const implemented = implement(contract);
  const router = implemented.router({
    defaults: { sync: implemented.defaults.sync.handler(() => ({ success: true })) },
  });

  // `/api/defaults/sync` is the procedure's default OpenAPI path, so a raw route there overlaps.
  const overlapping = createContractAuthorizer(contract, {
    rawRoutes: [{ path: '/api/defaults/sync', authentication: 'required' }],
  });
  assertThrows(
    () => overlapping.bind({ apiPath: '/api', rpcPath: '/api/rpc' }),
    Error,
    'raw route overlaps the contract projection: /api/defaults/sync',
  );

  let served = 0;
  const app = createService(router, { name: SERVICE })
    .withRPC()
    .withAuthn({
      authenticator: createStaticCredentialAuthenticator({
        credentials: {
          tools: { subject: 'user:tools', scopes: ['tools:use'] },
          other: { subject: 'user:other' },
        },
      }),
    })
    .withAuthz({
      authorizer: createContractAuthorizer(contract, {
        rawRoutes: [{
          path: '/api/tools/mcp',
          authentication: 'required',
          authorization: { scopes: ['tools:use'] },
        }],
      }),
    })
    .route('all', '/api/tools/mcp', () => {
      served += 1;
      return new Response('ok');
    })
    .build();

  const statuses = [];
  for (
    const [path, bearer] of [
      ['/api/tools/mcp', 'tools'],
      // Hono decodes `%6Dcp` and dispatches to the raw route; the policy must follow it.
      ['/api/tools/%6Dcp', 'tools'],
      ['/api/tools/%6Dcp', 'other'],
      ['/api/tools/%6Dcp', undefined],
    ] as const
  ) {
    const response = await app.request(
      path,
      bearer ? { headers: { authorization: `Bearer ${bearer}` } } : {},
    );
    await response.body?.cancel();
    statuses.push(response.status);
  }
  assertEquals(statuses, [200, 200, 403, 401]);
  assertEquals(served, 2);
});

Deno.test('a raw route overlapping a normalized procedure fails at registration', async () => {
  const secret = await createInstallationSecret(new Uint8Array(32).fill(9));
  // In v2 the encoded route and the raw route resolve to the same path.
  const contract = {
    sync: baseContract.meta(routeMeta({ method: 'POST', path: '/items/%70ublic' })).output(
      SuccessSchema,
    )
      .meta(accessMeta({ audience: 'internal' })),
  };
  const executed: string[] = [];
  const implemented = implement(contract);
  assertThrows(
    () =>
      createService(
        implemented.router({
          sync: implemented.sync.handler(() => {
            executed.push('internal');
            return { success: true };
          }),
        }),
        { name: SERVICE },
      )
        .withRPC()
        .withAuthn({
          authenticator: createCompositeAuthenticator([
            createInternalCredentialAuthenticator({ secret, service: SERVICE }),
            createStaticCredentialAuthenticator({
              credentials: { [USER_TOKEN]: { subject: 'user:alice' } },
            }),
          ]),
        })
        .withAuthz({
          authorizer: createContractAuthorizer(contract, {
            rawRoutes: [{ path: '/api/items/public', authentication: 'required' }],
          }),
        })
        .route('all', '/api/items/public', () => {
          executed.push('raw');
          return new Response('raw');
        })
        .build(),
    Error,
    'raw route overlaps the contract projection: /api/items/public',
  );
  assertEquals(executed, []);
});
