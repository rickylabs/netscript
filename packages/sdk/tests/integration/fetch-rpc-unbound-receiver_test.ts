import { routeMeta } from '@netscript/contracts';
import { assertEquals, assertNotStrictEquals } from '@std/assert';
import { os } from '@orpc/server';
import { createHttpClientLink } from '../../src/client/http-client-link.ts';
import { createServiceClient } from '../../src/client/service-client.ts';
import { createTracedRpcFetch } from '../../src/internal/fetch-rpc-link.ts';
import { resolveTransportPolicy } from '../../src/internal/transport-policy.ts';

function createListContract() {
  return {
    list: os.meta(routeMeta({ method: 'GET', path: '/users/list' })).handler(() => ({
      items: [],
    })),
  };
}

Deno.test(
  'createTracedRpcFetch never binds options object as this when invoking transportFetch',
  async () => {
    let observedThis: unknown = Symbol('uncalled');
    let observedRedirect: RequestRedirect | undefined;
    let observedHeader: string | null = null;

    function strictWebIdlFetch(
      this: unknown,
      _input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> {
      // Models Chromium / WHATWG WebIDL Window.prototype.fetch receiver brand checks:
      // calling window.fetch with a plain options object as `this` throws Illegal invocation.
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      observedThis = this;
      observedRedirect = init?.redirect;
      observedHeader = new Headers(init?.headers).get('x-test-receiver');
      return Promise.resolve(new Response(JSON.stringify({ json: { ok: true } }), { status: 200 }));
    }

    const tracedOptions = {
      serviceName: 'users',
      propagateTraceContext: false,
      transportFetch: strictWebIdlFetch as typeof globalThis.fetch,
    };
    const tracedFetch = createTracedRpcFetch(tracedOptions);

    const response = await tracedFetch(
      'https://users.example.test/api/rpc/v1/users/list',
      {
        method: 'GET',
        headers: { 'x-test-receiver': 'checked' },
      },
      {},
    );

    assertEquals(response.status, 200);
    assertEquals(observedThis, undefined);
    assertNotStrictEquals(observedThis, tracedOptions);
    assertEquals(observedRedirect, 'error');
    assertEquals(observedHeader, 'checked');
  },
);

Deno.test(
  'createServiceClient default globalThis.fetch path invokes fetch with globalThis receiver',
  async () => {
    const originalFetch = globalThis.fetch;
    let observedThis: unknown = Symbol('uncalled');
    let observedUrl = '';

    function strictGlobalFetch(
      this: unknown,
      input: string | URL | Request,
      _init?: RequestInit,
    ): Promise<Response> {
      if (this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      observedThis = this;
      observedUrl = typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
      return Promise.resolve(
        new Response(JSON.stringify({ json: { items: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }

    globalThis.fetch = strictGlobalFetch as typeof globalThis.fetch;
    try {
      const client = createServiceClient({
        contract: createListContract(),
        serviceName: 'users',
        resolveServiceUrl: () => 'https://users.example.test',
      });
      const result = await client.list();
      assertEquals(result, { items: [] });
      assertEquals(observedThis, globalThis);
      assertEquals(new URL(observedUrl).pathname, '/api/rpc/v1/users/list');
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);

Deno.test(
  'createTracedRpcFetch invokes explicitly passed globalThis.fetch with globalThis receiver',
  async () => {
    const originalFetch = globalThis.fetch;
    let observedThis: unknown = Symbol('uncalled');

    function strictGlobalFetch(
      this: unknown,
      _input: string | URL | Request,
      _init?: RequestInit,
    ): Promise<Response> {
      if (this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      observedThis = this;
      return Promise.resolve(new Response('ok', { status: 200 }));
    }

    globalThis.fetch = strictGlobalFetch as typeof globalThis.fetch;
    try {
      const tracedFetch = createTracedRpcFetch({
        serviceName: 'users',
        propagateTraceContext: false,
        transportFetch: globalThis.fetch,
      });
      const response = await tracedFetch(
        'https://users.example.test/api/rpc/v1/users/list',
        { method: 'GET' },
        {},
      );
      assertEquals(response.status, 200);
      assertEquals(observedThis, globalThis);
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);

Deno.test(
  'createServiceClient preserves globalThis receiver for captured ambient fetch after globalThis.fetch reassignment',
  async () => {
    const originalFetch = globalThis.fetch;
    const observedReceivers: unknown[] = [];

    function strictGlobalFetch(
      this: unknown,
      _input: string | URL | Request,
      _init?: RequestInit,
    ): Promise<Response> {
      if (this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      observedReceivers.push(this);
      return Promise.resolve(
        new Response(JSON.stringify({ json: { items: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }

    globalThis.fetch = strictGlobalFetch as typeof globalThis.fetch;
    try {
      const client = createServiceClient({
        contract: createListContract(),
        serviceName: 'users',
        resolveServiceUrl: () => 'https://users.example.test',
      });

      assertEquals(await client.list(), { items: [] });

      // Replace globalThis.fetch after client construction; the captured ambient fetch must
      // still be invoked with globalThis rather than reverting to undefined.
      globalThis.fetch = (() => {
        throw new Error('replacement global fetch should not be called by an existing client');
      }) as typeof globalThis.fetch;

      assertEquals(await client.list(), { items: [] });
      assertEquals(observedReceivers, [globalThis, globalThis]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);

Deno.test(
  'createHttpClientLink preserves undefined receiver for custom fetch even if later assigned to globalThis.fetch',
  async () => {
    const originalFetch = globalThis.fetch;
    const observedReceivers: unknown[] = [];

    function strictUnboundFetch(
      this: unknown,
      _input: string | URL | Request,
      _init?: RequestInit,
    ): Promise<Response> {
      if (this !== undefined) {
        throw new TypeError('custom transport expected undefined receiver');
      }
      observedReceivers.push(this);
      return Promise.resolve(
        new Response(JSON.stringify({ json: { items: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }

    try {
      const link = createHttpClientLink({
        transportPolicy: resolveTransportPolicy(createListContract()),
        serviceName: 'users',
        rpcPath: '/api/rpc/v1/users',
        protocol: 'https',
        propagateTraceContext: false,
        getTraceHeaders: () => ({}),
        resolveServiceUrl: () => 'https://users.example.test',
        fetch: strictUnboundFetch as typeof globalThis.fetch,
      });

      assertEquals(await link.call(['list'], undefined, { context: {} }), { items: [] });

      // Reassigning globalThis.fetch to the custom transport must not flip the already-created
      // link into binding globalThis on subsequent calls.
      globalThis.fetch = strictUnboundFetch as typeof globalThis.fetch;

      assertEquals(await link.call(['list'], undefined, { context: {} }), { items: [] });
      assertEquals(observedReceivers, [undefined, undefined]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);
