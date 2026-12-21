import { createDesktopServiceClient } from '../../src/desktop/mod.ts';
import {
  createInProcessServiceRegistry,
  createInProcessTransport,
} from '../../src/in-process/mod.ts';
import { z } from 'zod';
import { createQueryFactory } from '../../src/query/query-factory.ts';
import { createServiceQueryUtils } from '../../src/query-client/create-service-query-utils.ts';
import { defineSdkClientContribution } from '../../src/client/sdk-client-contribution.ts';
import { baseContract, routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { TimeoutError } from '@orpc/client';
import { createServiceClient } from '../../src/client/mod.ts';

const service = {
  contract: {
    read: baseContract.meta(routeMeta({ method: 'GET' })),
    write: baseContract.meta(routeMeta({ method: 'POST' })),
  },
  serviceName: 'orders',
  resolveServiceUrl: () => 'https://api.example.test',
};
const retryAfter = { maxAttempts: 3, maxWaitMs: 500 };

Deno.test('honors Retry-After on GET 429 and 503 and releases superseded bodies', async () => {
  let calls = 0;
  let cancelled = 0;
  const original = globalThis.fetch;
  try {
    globalThis.fetch = () => {
      calls++;
      if (calls === 3) return Promise.resolve(Response.json({ json: 'ready' }));
      return Promise.resolve(
        new Response(
          new ReadableStream({
            cancel() {
              cancelled++;
            },
          }),
          {
            status: calls === 1 ? 429 : 503,
            headers: { 'Retry-After': calls === 1 ? '0' : new Date(0).toUTCString() },
          },
        ),
      );
    };
    const client = createServiceClient({ ...service, transportPolicy: { retryAfter } });
    assertEquals(await client.read(), 'ready');
    assertEquals(calls, 3);
    assertEquals(cancelled, 2);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('retry budgets never multiply attempts or replay writes and unrelated errors', async () => {
  const original = globalThis.fetch;
  try {
    for (
      const [status, header, attempts] of [[429, '0', 3], [503, '30', 1], [503, 'bogus', 1], [
        500,
        '0',
        1,
      ], [503, undefined, 1]] as const
    ) {
      let calls = 0;
      globalThis.fetch = () => {
        calls++;
        return Promise.resolve(
          Response.json({ json: { code: 'BUSY', message: 'busy', defined: false } }, {
            status,
            headers: header ? { 'retry-after': header } : {},
          }),
        );
      };
      const client = createServiceClient({ ...service, transportPolicy: { retryAfter } });
      await assertRejects(() => client.read());
      assertEquals(calls, attempts);
      await assertRejects(() => client.write());
      await assertRejects(() => client.read(undefined, { context: { retry: 0 } }));
      await assertRejects(() => createServiceClient(service).read());
      assertEquals(calls, attempts + 3);
    }
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('a retry that will miss the deadline returns the last server response', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 60));
      return Response.json({ json: { defined: false, code: 'BUSY', message: 'too busy' } }, {
        status: 429,
        headers: { 'Retry-After': '1' },
      });
    };
    const client = createServiceClient({
      ...service,
      transportPolicy: { timeout: 500, retryAfter: { maxWaitMs: 5000, maxAttempts: 3 } },
    });
    const failure = await assertRejects(() => client.read());
    assertEquals(Reflect.get(failure as Error, 'status'), 429);
    assertEquals(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('cookie scopes isolate concurrent SSR requests and exact origins even for Domain cookies', async () => {
  const original = globalThis.fetch;
  const received: string[] = [];
  let origin = service.resolveServiceUrl();
  let current = new Request('https://www.example.test', {
    headers: { cookie: 'unrelated=private' },
  });
  const first = current;
  const second = new Request(first.url);
  const clientOptions = {
    ...service,
    resolveServiceUrl: () => origin,
    transportPolicy: { cookieJar: () => current },
  };
  try {
    globalThis.fetch = (url, init) => {
      const request = new Request(url, init);
      assertEquals(request.cache, 'no-store');
      received.push(request.headers.get('cookie') ?? '');
      const value = received.length;
      return Promise.resolve(Response.json({ json: value }, {
        headers: {
          'Set-Cookie': 'session=' + value + '; Secure; HttpOnly; Path=/; Domain=example.test',
        },
      }));
    };
    const client = createServiceClient(clientOptions);
    const a = client.read();
    current = second;
    const b = client.read();
    await Promise.all([a, b]);
    await client.read();
    current = first;
    await client.read(undefined, { context: { cache: 'force-cache' } });
    origin = 'https://sibling.example.test';
    await client.read();
    origin = service.resolveServiceUrl();
    await createServiceClient(clientOptions).read();
    assertEquals(received, ['', '', 'session=2', 'session=1', '', '']);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('reject invalid retry budgets and missing request identity', async () => {
  for (const maxAttempts of [0, -1, 1.5, Infinity, NaN]) {
    assertThrows(() =>
      createServiceClient({
        ...service,
        transportPolicy: { retryAfter: { ...retryAfter, maxAttempts } },
      })
    );
  }
  for (const maxWaitMs of [0, 1.1, Infinity, 2 ** 31]) {
    assertThrows(() =>
      createServiceClient({
        ...service,
        transportPolicy: { retryAfter: { ...retryAfter, maxWaitMs } },
      })
    );
  }
  const client = createServiceClient({
    ...service,
    transportPolicy: {
      cookieJar: () => new URL(service.resolveServiceUrl()) as unknown as Request,
    },
  });
  const error = await assertRejects(() => client.read());
  assert(error instanceof TypeError);
});

Deno.test('the same deadline bounds the second attempt', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = (_url, init) => {
      if (++calls === 1) {
        return Promise.resolve(
          new Response('busy', { status: 503, headers: { 'Retry-After': '0' } }),
        );
      }
      const signal = init?.signal;
      assert(signal);
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      );
    };
    const client = createServiceClient({
      ...service,
      transportPolicy: { timeout: 150, retryAfter },
    });
    await assertRejects(() => client.read(), TimeoutError);
    assertEquals(calls, 2);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('a cookie-scoped client cannot enter a shared query cache', () => {
  const client = createServiceClient({
    ...service,
    transportPolicy: { cookieJar: () => new Request('https://example.test') },
  });
  assertThrows(
    () => createQueryFactory('orders', service.contract, client),
    TypeError,
    'direct-only',
  );
  assertThrows(() => createServiceQueryUtils(client), TypeError, 'direct-only');
});

for (const timeout of [undefined, 60000]) {
  Deno.test(
    'caller cancellation releases the pending retry body with timeout ' + timeout,
    async () => {
      const original = globalThis.fetch;
      const controller = new AbortController();
      const reason = new Error('left page');
      const sent = Promise.withResolvers<void>();
      let cancelled: unknown;
      try {
        globalThis.fetch = () => {
          sent.resolve();
          return Promise.resolve(
            new Response(
              new ReadableStream({
                cancel(value) {
                  cancelled = value;
                },
              }),
              { status: 503, headers: { 'content-type': 'application/json', 'Retry-After': '10' } },
            ),
          );
        };
        const client = createServiceClient({
          ...service,
          transportPolicy: { timeout, retryAfter: { maxAttempts: 3, maxWaitMs: 20000 } },
        });
        const error = assertRejects(() =>
          client.read(undefined, { context: { signal: controller.signal } })
        );
        await sent.promise;
        await new Promise((resolve) => setTimeout(resolve, 20));
        controller.abort(reason);
        assertEquals(await error, reason);
        assertEquals(cancelled, reason);
      } finally {
        globalThis.fetch = original;
      }
    },
  );
}

Deno.test('contribution preparation counts against the Retry-After deadline', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = () => {
      calls++;
      return Promise.resolve(
        Response.json({ json: { defined: false, code: 'BUSY', message: 'busy' } }, {
          status: 429,
          headers: { 'Retry-After': '1' },
        }),
      );
    };
    const contribution = defineSdkClientContribution()({
      protocol: { family: 'netscript.sdk-client', major: 1 },
      id: 'test:budget',
      context: {},
      headerKeys: [],
      responseCache: { mode: 'direct-only' },
      prepare: async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return {};
      },
    });
    const client = createServiceClient({
      ...service,
      contributions: [contribution] as const,
      transportPolicy: { timeout: 1200, retryAfter: { maxWaitMs: 5000, maxAttempts: 3 } },
    });
    const error = await assertRejects(() => client.read());
    assertEquals(Reflect.get(error as Error, 'status'), 429);
    assertEquals(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('positive per-call retries own all attempts with and without contributions', async () => {
  const original = globalThis.fetch;
  const contribution = defineSdkClientContribution()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'test:attempts',
    context: {},
    headerKeys: [],
    responseCache: { mode: 'direct-only' },
    prepare: () => ({}),
  });
  try {
    const opts = { ...service, transportPolicy: { retryAfter } };
    for (
      const makeClient of [
        () => createServiceClient(opts),
        () => createServiceClient({ ...opts, contributions: [contribution] as const }),
      ]
    ) {
      let attempts = 0;
      globalThis.fetch = () => {
        attempts++;
        return Promise.resolve(
          Response.json({ json: { defined: false, code: 'BUSY', message: 'busy' } }, {
            status: 503,
            headers: { 'retry-after': '0' },
          }),
        );
      };
      const client = makeClient();
      await assertRejects(() => client.read(undefined, { context: { retry: 2, retryDelay: 0 } }));
      assertEquals(attempts, 3);
    }
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('the URL length fallback to POST cannot trigger Retry-After', async () => {
  const original = globalThis.fetch;
  const methods: string[] = [];
  try {
    globalThis.fetch = (input, init) => {
      methods.push(new Request(input, init).method);
      return Promise.resolve(
        Response.json({ json: { defined: false, code: 'BUSY', message: 'busy' } }, {
          status: 503,
          headers: { 'retry-after': '0' },
        }),
      );
    };
    const client = createServiceClient({
      ...service,
      contract: { read: service.contract.read.input(z.string()) },
      transportPolicy: { retryAfter },
    });
    await assertRejects(() => client.read('a'.repeat(4096)));
    assertEquals(methods, ['POST']);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('desktop and in-process clients reject HTTP retry and cookie settings', () => {
  const transport = createInProcessTransport({ registry: createInProcessServiceRegistry() });
  for (
    const transportPolicy of [{ retryAfter }, {
      cookieJar: () => new Request('https://example.test'),
    }]
  ) {
    const options = {
      contract: service.contract,
      serviceName: service.serviceName,
      transportPolicy,
    };
    assertThrows(
      () => createServiceClient({ ...options, transport }),
      TypeError,
      'require the HTTP transport',
    );
    assertThrows(
      () => createDesktopServiceClient(options),
      TypeError,
      'require the HTTP transport',
    );
  }
});
