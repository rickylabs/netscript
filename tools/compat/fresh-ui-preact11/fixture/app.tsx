import { A2UI_BASIC_CATALOG_ID, createA2uiSurfaceStore } from '@netscript/ai/a2ui';
import {
  A2uiSurface,
  FRESH_UI_A2UI_CATALOG,
  FRESH_UI_A2UI_CATALOG_ID,
} from '@netscript/fresh-ui/a2ui';
import { McpAppFrame } from '@netscript/fresh-ui/mcp-apps';
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { useLiveQuery } from '@tanstack/react-db';
import {
  type DehydratedState,
  HydrationBoundary,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/preact-query';
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import ModalHarness from 'fixture/modal';
import { Button } from 'fixture/button';
import { CitationChip } from 'fixture/citation-chip';
import { Pagination } from 'fixture/pagination';
import { Search } from 'fixture/search';
import { SrOnly, VisuallyHidden } from '@netscript/fresh-ui/primitives';

// Mount after hydration so server-generated style strings cannot mask invalid CSSOM writes.
function Actions() {
  const [mounted, setMounted] = useState(false);
  const [hits, setHits] = useState('');
  const record = (value: string) => setHits((previous) => previous + value);
  const raw = { onclick: () => record('x') };
  if (!mounted) {
    return <button type='button' id='mount-actions' onClick={() => setMounted(true)}>Mount</button>;
  }
  return (
    <section id='actions'>
      <VisuallyHidden>Hidden label</VisuallyHidden>
      <SrOnly>Alternative text</SrOnly>
      <Button loading {...raw}>Busy</Button>
      <Button type='link' disabled href='#bad' {...raw}>Unavailable</Button>
      <Pagination.Link disabled {...raw}>Page</Pagination.Link>
      <Button {...raw} onClick={() => record('b')}>Both</Button>
      <Search {...raw} onOpen={() => record('s')} />
      <CitationChip {...raw} index={3} onClick={(i) => record(String(i))} />
      <output>{hits}</output>
    </section>
  );
}

// Distinguish hydration from a render that merely reuses the input node.
function Draft() {
  const [value, setValue] = useState('');
  return (
    <input
      aria-label='Draft'
      value={value}
      onInput={(e) => setValue(e.currentTarget.value)}
    />
  );
}

function Data() {
  const [items] = useState(() =>
    createCollection(localOnlyCollectionOptions({
      getKey: (row: { id: number; label: string }) => row.id,
      initialData: [{ id: 1, label: 'First' }],
    }))
  );
  const { data } = useLiveQuery(items);
  const query = useQuery({
    queryKey: ['status'],
    staleTime: Infinity,
    queryFn: () => Promise.resolve('Refetched'),
  });
  return (
    <>
      <Button id='db' onClick={() => items.insert({ id: 2, label: 'Second' })}>
        {data.map((item) => item.label).join(',')}
      </Button>
      <Button id='query' onClick={() => void query.refetch()}>{query.data}</Button>
    </>
  );
}

function Surface() {
  const [store] = useState(() => {
    const store = createA2uiSurfaceStore({ catalogs: [FRESH_UI_A2UI_CATALOG] });
    const result = store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'main',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [
          { id: 'root', component: 'Column', children: ['heading', 'badge'] },
          { id: 'heading', component: 'Text', text: { '@path': '/heading' } },
          {
            id: 'badge',
            '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
            component: 'Badge',
            label: 'Healthy',
            variant: 'success',
            emphasis: 'subtle',
          },
        ],
        dataModel: { heading: 'Initial' },
      },
    });
    if (!result.ok) throw Error(JSON.stringify(result.errors));
    return store;
  });
  return (
    <>
      <section id='surface'>
        <A2uiSurface store={store} surfaceId='main' catalogs={[FRESH_UI_A2UI_CATALOG]} />
      </section>
      <Button
        id='update'
        onClick={() =>
          store.processMessage({
            version: '1.0',
            updateDataModel: { surfaceId: 'main', path: '/heading', value: 'Updated' },
          })}
      >
        Update
      </Button>
    </>
  );
}

const guest = `<!doctype html><body><script>
  addEventListener('message', ({data}) => {
    if (data?.id === 1 && data.result?.protocolVersion) {
      document.body.textContent = 'Guest ready';
      parent.postMessage({jsonrpc:'2.0', method:'ui/notifications/initialized', params:{}}, '*');
    }
  });
  parent.postMessage({jsonrpc:'2.0', id:1, method:'ui/initialize', params:{
    protocolVersion:'2026-01-26', appInfo:{name:'test',version:'1.0.0'},appCapabilities:{}
  }}, '*');
</script>`;

interface Props {
  state: DehydratedState;
  host: string;
  proxy: string;
}

export default function Stack({ state, host, proxy }: Props): JSX.Element {
  const [client] = useState(() => new QueryClient());
  const [open, setOpen] = useState(false);
  return (
    <>
      <ModalHarness scenario='interactive' />
      <Draft />
      <QueryClientProvider client={client}>
        <HydrationBoundary state={state}>
          <Data />
        </HydrationBoundary>
      </QueryClientProvider>
      <Surface />
      <Button id='load' onClick={() => setOpen(true)}>Load app</Button>
      <McpAppFrame
        hostOrigin={host}
        sandboxProxyUrl={proxy}
        resourceHtml={open ? guest : undefined}
      />
      <McpAppFrame hostOrigin={host} sandboxProxyUrl={host} resourceHtml={guest} />
      <div id='overlay' />
      <Actions />
    </>
  );
}
