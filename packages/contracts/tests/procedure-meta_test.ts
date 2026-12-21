import { assertEquals } from 'jsr:@std/assert@^1';
import { accessMeta, baseContract, policyMeta, routeMeta } from '@netscript/contracts';

Deno.test('base contract stores NetScript procedure metadata without a reader port', () => {
  assertEquals(baseContract['~orpc'].meta, {});

  const authenticatedRoute = baseContract
    .meta(routeMeta({ method: 'GET', path: '/metadata-storage' }))
    .meta(
      accessMeta({
        authentication: 'required',
        authorization: {
          scopes: ['metadata:read'],
          roles: ['operator'],
        },
      }),
      policyMeta({ cache: 'force-cache' }),
    );

  assertEquals(authenticatedRoute['~orpc'].meta, {
    '~openapi': { method: 'GET', path: '/metadata-storage' },
    access: {
      authentication: 'required',
      authorization: {
        scopes: ['metadata:read'],
        roles: ['operator'],
      },
    },
    policy: { cache: 'force-cache' },
  });
});
