import { assertEquals, assertNotStrictEquals } from '@std/assert';
import { os } from '@orpc/server';
import { createServiceClient } from '../../src/client/service-client.ts';
import { createTracedRpcFetch } from '../../src/internal/fetch-rpc-link.ts';

function createListContract() {
  return {
    list: os.route({ method: 'GET', path: '/users/list' }).handler(() => ({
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
