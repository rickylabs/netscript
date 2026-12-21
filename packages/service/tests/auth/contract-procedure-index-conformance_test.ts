import { assertEquals } from '@std/assert';
import { implement } from '@orpc/server';
import { OpenAPIMatcher } from '@orpc/openapi/standard';
import { accessMeta, baseContract, routeMeta, SuccessSchema } from '@netscript/contracts';
import { createService } from '../../mod.ts';
import {
  createContractAuthorizer,
  createContractOverlayAuthorizer,
  createStaticCredentialAuthenticator,
} from '../../src/auth/mod.ts';

/**
 * Drift guard: the contract-policy index must select exactly the procedure oRPC's own OpenAPI
 * matcher selects. Every procedure carries a unique scope, so the resolved policy names the
 * procedure the index chose. If an oRPC or rou3 upgrade changes route precedence, this fails.
 */

function procedure(method: 'GET' | 'POST' | 'HEAD', path: `/${string}`, name: string) {
  return baseContract.meta(routeMeta({ method, path })).output(SuccessSchema)
    .meta(accessMeta({ authorization: { scopes: [name] } }));
}

const contract = {
  headOnly: procedure('HEAD', '/files/metadata', 'headOnly'),
  itemParam: procedure('POST', '/items/{id}', 'itemParam'),
  itemStatic: procedure('POST', '/items/admin', 'itemStatic'),
  itemNested: procedure('GET', '/items/{id}/parts/{part}', 'itemNested'),
  itemNestedStatic: procedure('GET', '/items/{id}/parts/main', 'itemNestedStatic'),
  fileWildcard: procedure('GET', '/files/{+path}', 'fileWildcard'),
  fileParam: procedure('GET', '/files/{id}', 'fileParam'),
  fileStatic: procedure('GET', '/files/admin/keys', 'fileStatic'),
  defaults: {
    sync: baseContract.output(SuccessSchema)
      .meta(accessMeta({ authorization: { scopes: ['defaults.sync'] } })),
  },
};

const implemented = implement(contract);
const ok = () => ({ success: true });
const router = implemented.router({
  headOnly: implemented.headOnly.handler(ok),
  itemParam: implemented.itemParam.handler(ok),
  itemStatic: implemented.itemStatic.handler(ok),
  itemNested: implemented.itemNested.handler(ok),
  itemNestedStatic: implemented.itemNestedStatic.handler(ok),
  fileWildcard: implemented.fileWildcard.handler(ok),
  fileParam: implemented.fileParam.handler(ok),
  fileStatic: implemented.fileStatic.handler(ok),
  defaults: { sync: implemented.defaults.sync.handler(ok) },
});

const REQUESTS: readonly (readonly [string, `/${string}`])[] = [
  ['POST', '/items/admin'],
  ['POST', '/items/42'],
  ['POST', '/items/%61dmin'],
  ['POST', '/items/admin/'],
  ['GET', '/items/admin'],
  ['GET', '/items/7/parts/main'],
  ['GET', '/items/7/parts/side'],
  ['GET', '/files/admin/keys'],
  ['GET', '/files/admin'],
  ['GET', '/files/a/b/c'],
  ['GET', '/files'],
  ['HEAD', '/files/a'],
  ['HEAD', '/files/metadata'],
  ['HEAD', '/items/admin'],
  ['get', '/files/a'],
  ['POST', '/defaults/sync'],
  ['POST', '/Defaults/sync'],
];

Deno.test('contract index selects the procedure oRPC’s OpenAPI matcher selects', async () => {
  const matcher = new OpenAPIMatcher(router);
  const resolver = createContractAuthorizer(contract).bind({
    apiPath: '/api',
    rpcPath: '/api/rpc',
  });

  for (const [method, path] of REQUESTS) {
    const exact = await matcher.match(method, path, undefined);
    const match = exact ??
      (method === 'HEAD' ? await matcher.match('GET', path, undefined) : undefined);
    const expected = match?.path.join('.');
    const resolution = resolver.resolve({ method, path: `/api${path}` });
    const actual = resolution.matched ? resolution.policy?.requiredScopes[0] : undefined;
    assertEquals(actual, expected, `${method} ${path}`);
  }
});

for (const overlay of [false, true]) {
  Deno.test(`${overlay ? 'overlay' : 'strict'} authorizer follows OpenAPI HEAD dispatch`, async () => {
    const routes = {
      publicRead: baseContract.meta(routeMeta({ method: 'GET', path: '/public' }))
        .output(SuccessSchema).meta(accessMeta({ authentication: 'none' })),
      scopedRead: procedure('GET', '/scoped', 'read'),
      metadata: procedure('HEAD', '/explicit', 'metadata'),
      read: procedure('GET', '/explicit', 'read'),
    };
    const builder = implement(routes);
    const calls: string[] = [];
    const visit = (name: string) => () => {
      calls.push(name);
      return ok();
    };
    const app = createService(
      builder.router({
        publicRead: builder.publicRead.handler(visit('public')),
        scopedRead: builder.scopedRead.handler(visit('scoped')),
        metadata: builder.metadata.handler(visit('metadata')),
        read: builder.read.handler(visit('read')),
      }),
      { name: 'head-policy' },
    )
      .withRPC()
      .withAuthn({
        authenticator: createStaticCredentialAuthenticator({
          credentials: {
            reader: { subject: 'reader', scopes: ['read'] },
            inspector: { subject: 'inspector', scopes: ['metadata'] },
          },
        }),
        ...(overlay ? { allowAnonymous: ['/api'] } : {}),
      })
      .withAuthz({
        authorizer: overlay
          ? createContractOverlayAuthorizer(routes)
          : createContractAuthorizer(routes),
      })
      .build();
    for (
      const [path, token, status, expected] of [
        ['public', undefined, 200, 'public'],
        ['scoped', undefined, 401, undefined],
        ['scoped', 'reader', 200, 'scoped'],
        ['scoped', 'inspector', 403, undefined],
        ['explicit', 'reader', 403, undefined],
        ['explicit', 'inspector', 200, 'metadata'],
      ] as const
    ) {
      calls.length = 0;
      const response = await app.request('/api/' + path, {
        method: 'HEAD',
        headers: token ? { authorization: 'Bearer ' + token } : {},
      });
      await response.body?.cancel();
      assertEquals(response.status, status, path + ' ' + token);
      assertEquals(calls, expected ? [expected] : []);
    }
  });
}
