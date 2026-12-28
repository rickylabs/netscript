import { baseContract, policyMeta, routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertFalse, assertThrows } from '@std/assert';
import { createServiceClient } from '../../src/client/mod.ts';
import { createDesktopServiceClient } from '../../src/desktop/mod.ts';
import {
  createInProcessServiceRegistry,
  createInProcessTransport,
} from '../../src/in-process/mod.ts';
import { defineServices } from '../../src/presets/mod.ts';
import { createServiceQueryUtils } from '../../src/query-client/mod.ts';
import { createQueryFactory } from '../../src/query/mod.ts';
import type { SdkClientTransportPolicy } from '../../src/ports/mod.ts';

const contract = {
  read: baseContract.meta(routeMeta({ method: 'GET' })).meta(policyMeta({ cache: 'force-cache' })),
  write: baseContract.meta(routeMeta({ method: 'POST' })),
};
const service = {
  contract,
  serviceName: 'members',
  resolveServiceUrl: () => 'https://api.example.test',
};

/** Record every request init while `run` uses the SDK's ambient fetch. */
async function recordFetch(run: () => Promise<void>): Promise<RequestInit[]> {
  const original = globalThis.fetch;
  const requests: RequestInit[] = [];
  globalThis.fetch = (_url, init) => {
    requests.push(init ?? {});
    return Promise.resolve(Response.json({ json: 'ok' }));
  };
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
  return requests;
}

Deno.test('the credentials mode reaches fetch with the protocol header and the redirect guard', async () => {
  for (const credentials of ['include', 'same-origin', 'omit'] as const) {
    const requests = await recordFetch(async () => {
      const client = createServiceClient({ ...service, transportPolicy: { credentials } });
      await client.read();
      await client.write();
    });
    assertEquals(requests.length, 2);
    for (const init of requests) {
      assertEquals(init.credentials, credentials);
      assertEquals(init.redirect, 'error');
      assertEquals(new Headers(init.headers).get('x-netscript-rpc-protocol'), 'orpc-v2');
    }
  }
});

Deno.test('a client without the option leaves the credentials mode to fetch', async () => {
  const [init] = await recordFetch(async () => {
    await createServiceClient(service).read();
  });
  assert(init);
  assertFalse('credentials' in init);
});

Deno.test('included cookies turn off the HTTP cache and GET deduplication, the other modes keep both', async () => {
  const read = async (transportPolicy: SdkClientTransportPolicy) =>
    (await recordFetch(async () => {
      const client = createServiceClient({ ...service, transportPolicy });
      await Promise.all([client.read(), client.read()]);
      await client.read(undefined, { context: { cache: 'force-cache' } });
    })).map((init) => init.cache);
  assertEquals(await read({ credentials: 'include' }), ['no-store', 'no-store', 'no-store']);
  assertEquals(await read({ credentials: 'same-origin' }), ['force-cache', 'force-cache']);
  assertEquals(await read({ credentials: 'omit' }), ['force-cache', 'force-cache']);
});

Deno.test('a client that includes cookies cannot enter a shared query cache', () => {
  const included = createServiceClient({ ...service, transportPolicy: { credentials: 'include' } });
  assertThrows(
    () => createQueryFactory('members', contract, included),
    TypeError,
    'createDirectQueryFactory()',
  );
  assertThrows(
    () => createServiceQueryUtils(included),
    TypeError,
    'createDirectQueryFactory()',
  );
  const sameOrigin = createServiceClient({
    ...service,
    transportPolicy: { credentials: 'same-origin' },
  });
  createQueryFactory('members', contract, sameOrigin);
  createServiceQueryUtils(sameOrigin);
});

Deno.test('unknown credentials modes and a second cookie source are rejected', () => {
  for (const credentials of ['always', '', true, null]) {
    assertThrows(
      () =>
        createServiceClient({
          ...service,
          transportPolicy: { credentials } as unknown as SdkClientTransportPolicy,
        }),
      TypeError,
      'transportPolicy.credentials',
    );
  }
  for (const credentials of ['include', 'same-origin', 'omit'] as const) {
    assertThrows(
      () =>
        createServiceClient({
          ...service,
          transportPolicy: { credentials, cookieJar: () => new Request('https://example.test') },
        }),
      TypeError,
      'one source of cookies',
    );
  }
});

Deno.test('desktop and in-process clients reject a credentials mode', () => {
  const options = {
    contract,
    serviceName: 'members',
    transportPolicy: { credentials: 'include' },
  } as const;
  const transport = createInProcessTransport({ registry: createInProcessServiceRegistry() });
  assertThrows(
    () => createServiceClient({ ...options, transport }),
    TypeError,
    'require the HTTP transport',
  );
  assertThrows(() => createDesktopServiceClient(options), TypeError, 'require the HTTP transport');
});

Deno.test('defineServices keeps cookie-bound services out of shared caches', () => {
  const cookieJar = () => new Request('https://example.test');
  const services = defineServices({
    included: { contract, transportPolicy: { credentials: 'include' } },
    jar: { contract, transportPolicy: { cookieJar } },
    omitted: { contract, transportPolicy: { credentials: 'omit' } },
  });
  assertEquals(Object.keys(services.clients), ['included', 'jar', 'omitted']);
  assertEquals(Object.keys(services.queries), ['omitted']);
  assertEquals(Object.keys(services.queryUtils), ['omitted']);
});

Deno.test('defineServices resolves the service URL with the given function', async () => {
  const calls: unknown[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (url) => {
    calls.push(new URL(url instanceof Request ? url.url : url).origin);
    return Promise.resolve(Response.json({ json: 'ok' }));
  };
  try {
    const { clients } = defineServices({
      members: {
        contract,
        resolveServiceUrl: (name, protocol) => {
          calls.push([name, protocol]);
          return 'https://api.example.test/ignored';
        },
      },
    });
    await clients.members.read();
  } finally {
    globalThis.fetch = original;
  }
  assertEquals(calls, [['members', 'http'], 'https://api.example.test']);
});

Deno.test('defineServices applies the transport policy to its requests', async () => {
  const key = 'services__included__http__0';
  const previous = Deno.env.get(key);
  Deno.env.set(key, 'https://api.example.test');
  try {
    const [init] = await recordFetch(async () => {
      const { clients } = defineServices({
        included: { contract, transportPolicy: { credentials: 'include' } },
      });
      await clients.included.read();
    });
    assertEquals(init?.credentials, 'include');
  } finally {
    if (previous === undefined) Deno.env.delete(key);
    else Deno.env.set(key, previous);
  }
});
