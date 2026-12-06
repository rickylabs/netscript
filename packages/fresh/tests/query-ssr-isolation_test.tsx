import { assert, assertEquals, assertNotStrictEquals, assertStringIncludes } from '@std/assert';
import { fromFileUrl } from '@std/path';
import { render as renderToString } from 'preact-render-to-string';
import { definePage } from '../src/application/builders/mod.ts';
import {
  getIslandQueryClient,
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
      args: ['eval', '--no-lock', script],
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
  },
);
