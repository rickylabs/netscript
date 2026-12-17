import { assert, assertEquals, assertNotStrictEquals, assertStringIncludes } from '@std/assert';
import { fromFileUrl } from '@std/path';
import { QueryClient } from '@tanstack/query-core';
import { useRef } from 'preact/hooks';
import { render as renderToString } from 'preact-render-to-string';
import { definePage } from '../src/application/builders/mod.ts';
import {
  type DehydratedState,
  dehydrateQueryClient,
  getIslandQueryClient,
  hydrateFromDehydrated,
  HydrationBoundary,
  type IslandQueryClient,
  QueryIsland,
  useIslandQuery,
  useQueryClient,
} from '../src/application/query/mod.ts';

interface CustomerOrder {
  readonly id: string;
  readonly customer: string;
}

const ordersKey = ['customer-orders'] as const;
const freshRoot = fromFileUrl(new URL('../', import.meta.url));

function OrdersTable({ initialData }: { readonly initialData?: readonly CustomerOrder[] }): object {
  const { data } = useIslandQuery<readonly CustomerOrder[]>({
    queryKey: ordersKey,
    queryFn: () => Promise.resolve([]),
    initialData,
  });

  if (!data || data.length === 0) {
    return <p data-orders-empty='true'>No orders loaded</p>;
  }

  return (
    <ul>
      {data.map((order) => (
        <li key={order.id} data-order-id={order.id}>
          {order.customer}
        </li>
      ))}
    </ul>
  );
}

function OrdersIsland(
  { initialData }: { readonly initialData?: readonly CustomerOrder[] },
): object {
  return (
    <QueryIsland>
      <OrdersTable initialData={initialData} />
    </QueryIsland>
  );
}

Deno.test(
  'SSR isolates sequential requests when the second request has no initialData',
  async () => {
    const route = definePage()
      .withLayer('orders', OrdersIsland, ({ url }) => {
        if (url.searchParams.get('fail') === '1') {
          return { initialData: undefined };
        }
        return {
          initialData: [
            { id: 'ord-req1-alice', customer: 'Alice Secret' },
          ] as readonly CustomerOrder[],
        };
      })
      .withLayout((slots) => <main>{slots.orders()}</main>)
      .build({ routePattern: '/customer-orders' });

    const req1Url = new URL('http://localhost/customer-orders?fail=0');
    const element1 = await route.default({
      url: req1Url,
      req: new Request(req1Url),
      params: {},
      state: {},
      isPartial: false,
      data: undefined,
    });
    const html1 = renderToString(element1);

    assertStringIncludes(html1, 'ord-req1-alice');
    assertStringIncludes(html1, 'Alice Secret');

    const req2Url = new URL('http://localhost/customer-orders?fail=1');
    const element2 = await route.default({
      url: req2Url,
      req: new Request(req2Url),
      params: {},
      state: {},
      isPartial: false,
      data: undefined,
    });
    const html2 = renderToString(element2);

    assert(
      !html2.includes('ord-req1-alice') && !html2.includes('Alice Secret'),
      `Second SSR response leaked first request query data:\n${html2}`,
    );
    assertStringIncludes(html2, 'No orders loaded');
  },
);

Deno.test(
  'SSR creates a distinct QueryClient per render and never shares a module singleton',
  () => {
    const capturedClients: IslandQueryClient[] = [];

    function ClientCapture({ label }: { readonly label: string }): object {
      const client = useQueryClient();
      capturedClients.push(client);
      return <span>{label}</span>;
    }

    renderToString(
      <QueryIsland>
        <ClientCapture label='req-1' />
      </QueryIsland>,
    );
    renderToString(
      <QueryIsland>
        <ClientCapture label='req-2' />
      </QueryIsland>,
    );

    assertEquals(capturedClients.length, 2);
    assertNotStrictEquals(capturedClients[0], capturedClients[1]);

    // Direct calls to getIslandQueryClient() during SSR must also be isolated
    // and never populate a process-wide module singleton.
    const firstDirect = getIslandQueryClient();
    firstDirect.setQueryData(['ssr-direct-leak-check'], 'secret-from-first-call');
    const secondDirect = getIslandQueryClient();

    assertNotStrictEquals(firstDirect, secondDirect);
    assertEquals(secondDirect.getQueryData(['ssr-direct-leak-check']), undefined);
  },
);

Deno.test(
  'SSR nested QueryIsland inherits the active per-render QueryClient without leaking across renders',
  () => {
    const seen: IslandQueryClient[] = [];

    function Capture(): object {
      seen.push(useQueryClient());
      return <span />;
    }

    renderToString(
      <QueryIsland>
        <Capture />
        <QueryIsland>
          <Capture />
        </QueryIsland>
      </QueryIsland>,
    );

    renderToString(
      <QueryIsland>
        <Capture />
      </QueryIsland>,
    );

    assertEquals(seen.length, 3);
    assertEquals(seen[0] === seen[1], true, 'Nested QueryIsland should share the render client');
    assertNotStrictEquals(seen[0], seen[2]);
  },
);

Deno.test(
  'SSR hydrateFromDehydrated via useQueryClient paints dehydrated data, while getIslandQueryClient is not the render client',
  () => {
    const probeKey = ['probe-orders'] as const;

    function makeDehydratedState(value: string): DehydratedState {
      const serverClient = new QueryClient();
      serverClient.setQueryData(probeKey, value);
      return dehydrateQueryClient(serverClient);
    }

    function ContextHydratedInner(
      { state }: { readonly state?: DehydratedState },
    ): object {
      const queryClient = useQueryClient();
      const hydrated = useRef(false);
      if (!hydrated.current && state) {
        hydrateFromDehydrated(queryClient, state);
        hydrated.current = true;
      }
      const { data } = useIslandQuery<string>({
        queryKey: probeKey,
        queryFn: () => Promise.resolve('fetched'),
      });
      return <p>{data ?? 'EMPTY'}</p>;
    }

    // Regression contract: on the server, getIslandQueryClient() returns an
    // isolated throwaway client that is NOT connected to <QueryIsland>.
    function ThrowawayClientInner(
      { state }: { readonly state: DehydratedState },
    ): object {
      const hydrated = useRef(false);
      if (!hydrated.current) {
        hydrateFromDehydrated(getIslandQueryClient(), state);
        hydrated.current = true;
      }
      const { data } = useIslandQuery<string>({
        queryKey: probeKey,
        queryFn: () => Promise.resolve('fetched'),
      });
      return <p>{data ?? 'EMPTY'}</p>;
    }

    const contextHtml1 = renderToString(
      <QueryIsland>
        <ContextHydratedInner state={makeDehydratedState('ROW-context')} />
      </QueryIsland>,
    );
    assertStringIncludes(contextHtml1, '<p>ROW-context</p>');

    // A subsequent request without dehydrated state must not observe ROW-context.
    const contextHtml2 = renderToString(
      <QueryIsland>
        <ContextHydratedInner state={undefined} />
      </QueryIsland>,
    );
    assertEquals(contextHtml2, '<p>EMPTY</p>');

    // Hydrating into getIslandQueryClient() during SSR never reaches the active
    // <QueryIsland> render client (proving getIslandQueryClient() is not the SSR render client).
    const throwawayHtml = renderToString(
      <QueryIsland>
        <ThrowawayClientInner state={makeDehydratedState('ROW-throwaway')} />
      </QueryIsland>,
    );
    assertEquals(throwawayHtml, '<p>EMPTY</p>');
  },
);

Deno.test(
  'SSR sibling QueryIslands in one render share no cache',
  () => {
    const siblingKey = ['ssr-sibling-isolation'] as const;

    function Seed(): object {
      const queryClient = useQueryClient();
      queryClient.setQueryData(siblingKey, 'SIBLING-DATA');
      return <i />;
    }

    function Read(): object {
      const { data } = useIslandQuery<string>({
        queryKey: siblingKey,
        queryFn: () => Promise.resolve('fetched'),
      });
      return <b>{data ?? 'NONE'}</b>;
    }

    const html = renderToString(
      <div>
        <QueryIsland>
          <Seed />
        </QueryIsland>
        <QueryIsland>
          <Read />
        </QueryIsland>
      </div>,
    );

    assertStringIncludes(html, '<b>NONE</b>');
    assert(!html.includes('SIBLING-DATA'));
  },
);

Deno.test(
  'HydrationBoundary outside QueryIsland renders cleanly during SSR without touching a singleton',
  () => {
    const serverClient = new QueryClient();
    serverClient.setQueryData(['boundary-ssr'], 'boundary-secret');
    const state = dehydrateQueryClient(serverClient);

    const html = renderToString(
      <HydrationBoundary state={state}>
        <span>child</span>
      </HydrationBoundary>,
    );

    assertStringIncludes(html, '<span>child</span>');
    assertEquals(getIslandQueryClient().getQueryData(['boundary-ssr']), undefined);
  },
);

Deno.test(
  'browser runtime keeps a shared tab-lifetime QueryClient across independent QueryIslands',
  async () => {
    const script = `
      Object.defineProperty(globalThis, 'document', {
        value: {},
        configurable: true,
        writable: true,
      });

      const { h } = await import('preact');
      const { render } = await import('preact-render-to-string');
      const {
        QueryIsland,
        getIslandQueryClient,
        resetIslandQueryClient,
        useIslandQuery,
        useQueryClient,
      } = await import('./src/application/query/mod.ts');

      if (render(h('p', null, 'probe')) !== '<p>probe</p>') {
        throw new Error('The renderer must understand the browser probe’s Preact VNodes');
      }
      const c1 = getIslandQueryClient();
      const c2 = getIslandQueryClient();
      if (c1 !== c2) {
        throw new Error('Expected getIslandQueryClient() to return the shared browser singleton');
      }

      const key = ['browser-shared-cache'];
      const clients = [];

      function Reader(props) {
        clients.push(useQueryClient());
        const { data } = useIslandQuery({
          queryKey: key,
          queryFn: () => Promise.resolve('fetched'),
          initialData: props.initialData,
        });
        return h('p', null, data ?? 'empty');
      }

      const htmlA = render(h(QueryIsland, null, h(Reader, { initialData: 'shared-tab-row' })));
      const htmlB = render(h(QueryIsland, null, h(Reader, { initialData: undefined })));

      if (!htmlA.includes('shared-tab-row') || !htmlB.includes('shared-tab-row')) {
        throw new Error(\`Expected shared browser cache across islands: A=\${htmlA} B=\${htmlB}\`);
      }
      if (clients[0] !== c1 || clients[1] !== c1) {
        throw new Error('Expected both browser QueryIslands to use the shared tab singleton');
      }

      resetIslandQueryClient();
      const c3 = getIslandQueryClient();
      if (c3 === c1 || c3.getQueryData(key) !== undefined) {
        throw new Error('Expected resetIslandQueryClient() to clear and replace the singleton');
      }
    `;

    const output = await new Deno.Command(Deno.execPath(), {
      // Use the same renderer and Query peers as the member running this test.
      // Unlocked resolution can mix a Preact 10 VNode with Preact 11 consumers.
      args: ['eval', '--frozen', script],
      cwd: freshRoot,
      stdout: 'piped',
      stderr: 'piped',
    }).output();

    const diagnostics = [output.stdout, output.stderr]
      .map((bytes) => new TextDecoder().decode(bytes))
      .join('\n')
      .trim();

    assertEquals(output.code, 0, diagnostics);
  },
);

Deno.test(
  '@netscript/fresh/query remains browser-safe without node: runtime edges',
  async () => {
    const queryEntry = new URL('../src/application/query/mod.ts', import.meta.url);
    const output = await new Deno.Command(Deno.execPath(), {
      args: ['info', '--no-lock', '--json', queryEntry.href],
      cwd: freshRoot,
      stdout: 'piped',
      stderr: 'piped',
    }).output();

    assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));

    const graph = JSON.parse(new TextDecoder().decode(output.stdout)) as {
      readonly modules: readonly { readonly specifier: string }[];
    };
    const nodeModules = graph.modules
      .map((module) => module.specifier)
      .filter((specifier) => specifier.startsWith('node:'));

    assertEquals(nodeModules, []);
    const serverEntries = graph.modules
      .map((module) => module.specifier)
      .filter((id) =>
        (id.includes('/fresh-runtime/') &&
          !/\/fresh-runtime\/src\/(?:runtime\/components|entrypoints\/runtime|domain\/types)\.ts$/
            .test(id)) ||
        (id.includes('/@fresh/core/') && id.endsWith('/src/app.ts'))
      );
    assertEquals(serverEntries, [], 'QueryIsland must not load the server application graph');
  },
);
