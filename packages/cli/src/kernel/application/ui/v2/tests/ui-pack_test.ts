import { assert, assertEquals, assertRejects } from '@std/assert';
import type { Registry, RegistryPack } from '@netscript/fresh-ui/registry-v2';
import { UiConfigSchema } from '../../../../domain/ui/ui-config.ts';
import { planUiCopies } from '../copy-files.ts';
import { createUiRegistryClient } from '../registry-client.ts';

const CORE: Registry = {
  items: [
    { name: 'theme-seed', type: 'registry:theme' },
    {
      name: 'card',
      type: 'registry:ui',
      registryDependencies: ['theme-seed'],
      files: [{ path: 'registry/components/ui/card.tsx', type: 'registry:ui' }],
    },
  ],
  meta: { collections: [{ name: 'foundation', items: ['theme-seed', 'card'] }] },
};

const CORE_CONTENT = {
  'registry/components/ui/card.tsx': 'export const Card = "core";\n',
  'registry/components/charts/series.ts': 'export const series = "core";\n',
};

const CHARTS: Registry = {
  items: [
    {
      name: 'series',
      type: 'registry:lib',
      files: [{ path: 'registry/components/charts/series.ts', type: 'registry:lib' }],
    },
    {
      name: 'line-chart',
      type: 'registry:ui',
      registryDependencies: ['series', '@netscript/fresh-ui/card'],
      files: [{ path: 'registry/components/charts/line-chart.tsx', type: 'registry:ui' }],
    },
  ],
  meta: { collections: [{ name: 'charts', items: ['series', 'line-chart'] }] },
};

const CHARTS_CONTENT = {
  'registry/components/charts/series.ts': 'export const series = "pack";\n',
  'registry/components/charts/line-chart.tsx': "import { series } from './series.ts';\n",
};

function chartsPack(loads: { count: number }): RegistryPack {
  return {
    namespace: '@netscript/charts',
    load: () => {
      loads.count++;
      return Promise.resolve({ registry: CHARTS, content: CHARTS_CONTENT });
    },
  };
}

function offlineTransport() {
  return {
    read: (url: string): Promise<string> => {
      throw new Error(`Packs must not reach the network: ${url}`);
    },
  };
}

async function packClient(loads = { count: 0 }) {
  return await createUiRegistryClient(UiConfigSchema.parse({}), {
    transport: offlineTransport(),
    builtin: () => Promise.resolve({ registry: CORE, content: CORE_CONTENT }),
    packs: [chartsPack(loads)],
  });
}

Deno.test('pack items resolve beside core items, with pack-local and core dependencies', async () => {
  const loads = { count: 0 };
  const client = await packClient(loads);
  const graph = await client.resolve(['@netscript/charts/line-chart']);
  assertEquals(graph.map((entry) => entry.ref), [
    '@netscript/charts/series',
    'theme-seed',
    'card',
    '@netscript/charts/line-chart',
  ]);
  // `builtin:` names only core items; a pack item keeps its pack identity for style resolution.
  assertEquals(graph.map((entry) => entry.source), [
    'builtin-pack:@netscript/charts/series',
    'builtin:theme-seed',
    'builtin:card',
    'builtin-pack:@netscript/charts/line-chart',
  ]);
  assertEquals(graph[3].resolvedDependencies, ['@netscript/charts/series', 'card']);
  assertEquals(loads.count, 1, 'A pack loads once per client, on first reference');
});

Deno.test('pack file bytes come from the pack, never from a coinciding core path', async () => {
  const client = await packClient();
  const series = await client.item('@netscript/charts/series');
  assertEquals(series.files[0].content, CHARTS_CONTENT['registry/components/charts/series.ts']);
  const card = await client.item('card');
  assertEquals(card.files[0].content, CORE_CONTENT['registry/components/ui/card.tsx']);
});

Deno.test('the core namespace alias resolves to the bare core item without duplicates', async () => {
  const client = await packClient();
  const graph = await client.resolve(['@netscript/fresh-ui/card', 'card']);
  assertEquals(graph.map((entry) => entry.ref), ['theme-seed', 'card']);
  assertEquals((await client.item('@netscript/fresh-ui/card')).ref, 'card');
});

Deno.test('pack catalogs and collections are addressed by the pack namespace', async () => {
  const client = await packClient();
  assertEquals(
    (await client.catalog('@netscript/charts')).items.map((item) => item.name),
    ['series', 'line-chart'],
  );
  assertEquals(await client.collections('@netscript/charts'), [
    {
      name: '@netscript/charts/charts',
      items: ['@netscript/charts/series', '@netscript/charts/line-chart'],
    },
  ]);
  assertEquals((await client.collections()).map((entry) => entry.name), ['foundation']);
  // The qualified collection name `collections()` returns resolves back to its members.
  assertEquals(
    (await client.resolve(['@netscript/charts/charts'])).map((entry) => entry.ref),
    ['@netscript/charts/series', 'theme-seed', 'card', '@netscript/charts/line-chart'],
  );
});

Deno.test('pack references fail closed for unknown packs and items', async () => {
  const client = await packClient();
  await assertRejects(
    () => client.item('@netscript/blocks/hero'),
    Error,
    'Unknown registry pack: @netscript/blocks',
  );
  await assertRejects(
    () => client.item('@netscript/charts/missing'),
    Error,
    'Unknown registry item: @netscript/charts/missing',
  );
});

Deno.test('pack registration rejects invalid, reserved and duplicate namespaces', async () => {
  const config = UiConfigSchema.parse({});
  const load = () => Promise.resolve({ registry: { items: [] }, content: {} });
  for (
    const [namespace, message] of [
      ['@netscript/fresh-ui', 'Invalid registry pack namespace'],
      ['charts', 'Invalid registry pack namespace'],
    ] as const
  ) {
    await assertRejects(
      // Runtime registration guards values that bypass the template-literal type.
      () => createUiRegistryClient(config, { packs: [{ namespace, load } as RegistryPack] }),
      Error,
      message,
    );
  }
  await assertRejects(
    () =>
      createUiRegistryClient(config, {
        packs: [{ namespace: '@netscript/charts', load }, { namespace: '@netscript/charts', load }],
      }),
    Error,
    'Duplicate registry pack namespace: @netscript/charts',
  );
});

Deno.test('pack catalogs are validated before any item resolves from them', async () => {
  const client = await createUiRegistryClient(UiConfigSchema.parse({}), {
    packs: [{
      namespace: '@netscript/charts',
      load: () =>
        Promise.resolve({
          // Untrusted pack JSON: the client must validate it, whatever the declared type says.
          registry: JSON.parse('{"items":[{"name":"broken","type":"registry:made-up"}]}'),
          content: {},
        }),
    }],
  });
  await assertRejects(() => client.item('@netscript/charts/broken'), Error, 'Invalid registry');
});

Deno.test('pack relative imports rewrite inside the pack, isolated from core sources', async () => {
  const client = await packClient();
  const config = UiConfigSchema.parse({});
  const coreSeries = {
    ref: 'core-series',
    source: 'builtin:core-series',
    item: { name: 'core-series', type: 'registry:lib' as const },
    files: [{
      path: 'registry/components/charts/series.ts',
      type: 'registry:lib' as const,
      target: '@lib/core-series.ts',
      content: CORE_CONTENT['registry/components/charts/series.ts'],
    }],
  };
  const graph = await client.resolve(['@netscript/charts/line-chart']);
  // The core item comes last: a shared scope would let its identical source path win.
  const files = planUiCopies('/app', [...graph, coreSeries], config);
  const lineChart = files.find((file) => file.owner === '@netscript/charts/line-chart');
  assert(lineChart, 'Pack item must be planned');
  assertEquals(lineChart.content, "import { series } from '../../lib/series.ts';\n");
});
