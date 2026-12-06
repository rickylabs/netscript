/**
 * End-to-end `ui:add` / `ui:update` / `ui:remove` of first-party pack items through the real
 * builtin catalog and its default Utility style: style resolution, disk writes and the lock.
 */
import { assert, assertEquals, assertInstanceOf, assertRejects } from '@std/assert';
import { join } from '@std/path';
import type { Registry, RegistryPack } from '@netscript/fresh-ui/registry-v2';
import { FRESH_UI_REGISTRY_CONTENT, freshUiRegistryJson } from '@netscript/fresh-ui/registry';
import { DenoFileSystem } from '../../../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../../../adapters/scaffold/memory-fs.ts';
import {
  PathContainmentError,
  type PathContainmentViolation,
} from '../../../../domain/errors/path-containment-error.ts';
import {
  UI_CONFIG_FILE,
  UI_DEFAULT_STYLE,
  UI_LOCK_FILE,
  UiConfigSchema,
} from '../../../../domain/ui/ui-config.ts';
import { readUiLock, writeUiMetadata } from '../config-lock.ts';
import { installUiRegistry } from '../install-registry.ts';
import type { UiRegistryDependencies } from '../registry-client.ts';
import { removeUiRegistry, updateUiRegistry } from '../registry-lifecycle.ts';
import { infoUiRegistry, listUiRegistry } from '../registry-queries.ts';

const CHARTS: Registry = {
  items: [
    {
      name: 'series',
      type: 'registry:lib',
      files: [{
        path: 'registry/charts/series.ts',
        type: 'registry:lib',
        target: '@lib/charts/series.ts',
      }],
    },
    {
      name: 'line-chart',
      type: 'registry:ui',
      registryDependencies: ['series', '@netscript/fresh-ui/card'],
      files: [{
        path: 'registry/charts/line-chart.tsx',
        type: 'registry:ui',
        target: '@ui/charts/line-chart.tsx',
      }],
    },
    {
      // Same bare name and type as the core `card` component, but a distinct pack item.
      name: 'card',
      type: 'registry:component',
      files: [{
        path: 'registry/charts/card.tsx',
        type: 'registry:component',
        target: '@ui/charts/card.tsx',
      }],
    },
  ],
  meta: { collections: [{ name: 'charts', items: ['series', 'line-chart'] }] },
};

const CHARTS_CONTENT = {
  'registry/charts/series.ts': 'export const series = "pack";\n',
  'registry/charts/line-chart.tsx': "import { series } from './series.ts';\nexport { series };\n",
  'registry/charts/card.tsx': 'export const ChartCard = "pack";\n',
};

const CHARTS_PACK: RegistryPack = {
  namespace: '@netscript/charts',
  load: () => Promise.resolve({ registry: CHARTS, content: CHARTS_CONTENT }),
};

/** Real builtin catalog and Utility style; only the pack is injected. */
function appDeps(): UiRegistryDependencies & { readonly fs: MemoryFileSystemAdapter } {
  return { fs: new MemoryFileSystemAdapter(), packs: [CHARTS_PACK] };
}

async function newApp(): Promise<
  UiRegistryDependencies & { readonly fs: MemoryFileSystemAdapter }
> {
  const deps = appDeps();
  await deps.fs.writeFile('/app/deno.json', '{}');
  return deps;
}

function coreFile(path: string): string {
  const content = FRESH_UI_REGISTRY_CONTENT[path.replace(/^packages\/fresh-ui\//, '')];
  assert(content !== undefined, `Core registry content is missing: ${path}`);
  return content;
}

const coreCardTsx = freshUiRegistryJson.items.find((item) => item.name === 'card')!.files!
  .find((file) => file.path.endsWith('.tsx'))!;

Deno.test('the real Utility catalog exercises an identity mapping for core card', () => {
  const style = freshUiRegistryJson.items.find((item) => item.name === UI_DEFAULT_STYLE);
  const components = style?.meta?.components as Record<string, string> | undefined;
  // The collision test below is meaningful only while Utility maps the bare name `card`.
  assertEquals(components?.card, 'card');
  assertEquals(components?.['line-chart'], undefined);
});

Deno.test('ui:add installs a pack component under the real Utility style', async () => {
  const deps = await newApp();
  const result = await installUiRegistry(
    { root: '/app', names: ['@netscript/charts/line-chart'] },
    deps,
  );
  assertEquals(result.config.style, UI_DEFAULT_STYLE);

  const lineChart = await deps.fs.readFile('/app/components/ui/charts/line-chart.tsx');
  assertEquals(
    lineChart,
    "import { series } from '../../../lib/charts/series.ts';\nexport { series };\n",
  );
  assertEquals(
    await deps.fs.readFile('/app/lib/charts/series.ts'),
    CHARTS_CONTENT['registry/charts/series.ts'],
  );
  // The `@netscript/fresh-ui/card` dependency installs the real core component bytes.
  assertEquals(await deps.fs.readFile('/app/components/ui/card.tsx'), coreFile(coreCardTsx.path));

  const lock = await readUiLock('/app', deps.fs);
  assert(lock);
  assertEquals(lock.appliedStyle, UI_DEFAULT_STYLE);
  const entry = lock.items['@netscript/charts/line-chart'];
  assertEquals(entry.source, 'builtin-pack:@netscript/charts/line-chart');
  assertEquals(entry.requested, true);
  assertEquals(entry.registryDependencies, ['@netscript/charts/series', 'card']);
  assertEquals(entry.files.map((file) => file.target), ['components/ui/charts/line-chart.tsx']);
  assertEquals(
    lock.items['@netscript/charts/series'].source,
    'builtin-pack:@netscript/charts/series',
  );
  assertEquals(lock.items.card.source, 'builtin:card');
  assertEquals(Object.hasOwn(lock.items, '@netscript/fresh-ui/card'), false);
});

Deno.test('a pack item named card never takes the core card source, and both install side by side', async () => {
  const deps = await newApp();
  await installUiRegistry({ root: '/app', names: ['@netscript/charts/card'] }, deps);
  assertEquals(
    await deps.fs.readFile('/app/components/ui/charts/card.tsx'),
    CHARTS_CONTENT['registry/charts/card.tsx'],
  );
  assertEquals(await deps.fs.exists('/app/components/ui/card.tsx'), false);

  await installUiRegistry({ root: '/app', names: ['card'] }, deps);
  assertEquals(await deps.fs.readFile('/app/components/ui/card.tsx'), coreFile(coreCardTsx.path));
  assertEquals(
    await deps.fs.readFile('/app/components/ui/charts/card.tsx'),
    CHARTS_CONTENT['registry/charts/card.tsx'],
  );

  const lock = await readUiLock('/app', deps.fs);
  assert(lock);
  assertEquals(lock.items['@netscript/charts/card'].source, 'builtin-pack:@netscript/charts/card');
  assertEquals(
    lock.items['@netscript/charts/card'].files.map((file) => file.target),
    ['components/ui/charts/card.tsx'],
  );
  assertEquals(lock.items.card.source, 'builtin:card');

  // A bulk update re-resolves both through the style without swapping their sources.
  const before = new Map(deps.fs.getFiles());
  assertEquals((await updateUiRegistry('/app', [], deps)).drifted, []);
  assertEquals(
    await deps.fs.readFile('/app/components/ui/charts/card.tsx'),
    before.get('/app/components/ui/charts/card.tsx'),
  );
  assertEquals(
    await deps.fs.readFile('/app/components/ui/card.tsx'),
    before.get('/app/components/ui/card.tsx'),
  );
});

Deno.test('a qualified pack collection installs, updates and diagnoses like a core collection', async () => {
  const deps = await newApp();
  await installUiRegistry({ root: '/app', names: ['@netscript/charts/charts'] }, deps);
  const lock = await readUiLock('/app', deps.fs);
  assert(lock);
  assertEquals(Object.hasOwn(lock.items, '@netscript/charts/charts'), false);
  for (const member of ['@netscript/charts/series', '@netscript/charts/line-chart', 'card']) {
    assert(Object.hasOwn(lock.items, member), `Collection member is not locked: ${member}`);
  }
  assertEquals(Object.hasOwn(lock.items, '@netscript/charts/card'), false);

  await deps.fs.remove('/app/lib/charts/series.ts');
  const result = await updateUiRegistry('/app', ['@netscript/charts/charts'], deps);
  assert(result.updated.includes('/app/lib/charts/series.ts'));
  assertEquals(
    await deps.fs.readFile('/app/lib/charts/series.ts'),
    CHARTS_CONTENT['registry/charts/series.ts'],
  );

  await assertRejects(
    () => installUiRegistry({ root: '/app', names: ['@netscript/charts/missing'] }, deps),
    Error,
    'Unknown registry item: @netscript/charts/missing',
  );
});

Deno.test('a pack item is removed by its qualified ref without touching the core namesake', async () => {
  const deps = await newApp();
  await installUiRegistry({ root: '/app', names: ['@netscript/charts/card'] }, deps);
  await installUiRegistry({ root: '/app', names: ['card'] }, deps);
  await removeUiRegistry('/app', '@netscript/charts/card', deps);
  assertEquals(await deps.fs.exists('/app/components/ui/charts/card.tsx'), false);
  assertEquals(await deps.fs.readFile('/app/components/ui/card.tsx'), coreFile(coreCardTsx.path));
  const lock = await readUiLock('/app', deps.fs);
  assert(lock);
  assertEquals(Object.hasOwn(lock.items, '@netscript/charts/card'), false);
  assert(Object.hasOwn(lock.items, 'card'));
});

Deno.test('a style replaces a pack item only when it maps the qualified pack ref', async () => {
  const style = (components: Record<string, string>) => ({
    name: 'style-pack-test',
    type: 'registry:style' as const,
    meta: { components },
  });
  const core = (components: Record<string, string>): Registry => ({
    items: [
      style(components),
      {
        name: 'card',
        type: 'registry:component',
        files: [{
          path: 'core-card.tsx',
          type: 'registry:component',
          target: '@ui/card.tsx',
          content: 'export const Card = "core";\n',
        }],
      },
      {
        name: 'styled-chart-card',
        type: 'registry:component',
        files: [{
          path: 'styled-chart-card.tsx',
          type: 'registry:component',
          target: '@ui/charts/card.tsx',
          content: 'export const ChartCard = "styled";\n',
        }],
      },
    ],
  });
  for (
    const [components, expected] of [
      // A bare `card` mapping belongs to the core item; the pack namesake keeps its own bytes.
      [{ card: 'card' }, CHARTS_CONTENT['registry/charts/card.tsx']],
      [
        { card: 'card', '@netscript/charts/card': 'styled-chart-card' },
        'export const ChartCard = "styled";\n',
      ],
    ] as const
  ) {
    const fs = new MemoryFileSystemAdapter();
    const registry = core(components);
    const deps: UiRegistryDependencies = {
      fs,
      packs: [CHARTS_PACK],
      builtin: () => Promise.resolve({ registry, content: {} }),
    };
    await writeUiMetadata(
      '/app',
      UiConfigSchema.parse({ style: 'style-pack-test' }),
      { version: 1, items: {} },
      fs,
    );
    await installUiRegistry({ root: '/app', names: ['@netscript/charts/card'] }, deps);
    assertEquals(await fs.readFile('/app/components/ui/charts/card.tsx'), expected);
    const lock = await readUiLock('/app', fs);
    assert(lock);
    assert(Object.hasOwn(lock.items, '@netscript/charts/card'));
  }
});

/** One pack item per hostile copy target (RFC 0005 §9 G-1), each with the violation it must raise. */
const HOSTILE_TARGETS: Readonly<Record<string, readonly [string, PathContainmentViolation]>> = {
  absolute: ['/etc/x', 'absolute'],
  parent: ['../../x', 'escape'],
  alias: ['@ui/../../x', 'escape'],
  'app-root': ['~/', 'escape'],
  'app-absolute': ['~//etc/x', 'absolute'],
};

const HOSTILE_PACK: RegistryPack = {
  namespace: '@netscript/hostile',
  load: () =>
    Promise.resolve({
      registry: {
        items: Object.entries(HOSTILE_TARGETS).map(([name, [target]]) => ({
          name,
          type: 'registry:ui' as const,
          files: [{ path: `registry/hostile/${name}.ts`, type: 'registry:ui' as const, target }],
        })),
      },
      content: Object.fromEntries(
        Object.keys(HOSTILE_TARGETS).map((name) => [`registry/hostile/${name}.ts`, 'export {};\n']),
      ),
    }),
};

Deno.test('G-1: pack install rejects absolute, parent and alias escapes before writing anything', async (t) => {
  for (const [name, [target, violation]] of Object.entries(HOSTILE_TARGETS)) {
    await t.step(`${name}: ${target}`, async () => {
      const deps: UiRegistryDependencies & { readonly fs: MemoryFileSystemAdapter } = {
        fs: new MemoryFileSystemAdapter(),
        packs: [HOSTILE_PACK],
      };
      await deps.fs.writeFile('/app/deno.json', '{}');
      const before = new Map(deps.fs.getFiles());
      const error = await assertRejects(() =>
        installUiRegistry({ root: '/app', names: [`@netscript/hostile/${name}`] }, deps)
      );
      assertInstanceOf(error, PathContainmentError);
      assertEquals(error.violation, violation);
      assertEquals(error.target, target);
      assertEquals(deps.fs.getFiles(), before);
    });
  }
});

/** A real app whose `components/ui` alias directory is a symbolic link to a sibling directory. */
async function linkedApp(): Promise<{ root: string; outside: string; dispose(): Promise<void> }> {
  const fixture = await Deno.makeTempDir({ prefix: 'netscript-ui-pack-containment-' });
  const root = join(fixture, 'app');
  const outside = join(fixture, 'outside');
  await Deno.mkdir(join(root, 'components'), { recursive: true });
  await Deno.mkdir(outside);
  await Deno.writeTextFile(join(root, 'deno.json'), '{}');
  return {
    root,
    outside,
    dispose: () => Deno.remove(fixture, { recursive: true }),
  };
}

async function entries(directory: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(directory)) names.push(entry.name);
  return names.sort();
}

Deno.test('G-1: pack install refuses a copy target that escapes through a symlink', async () => {
  const app = await linkedApp();
  try {
    await Deno.symlink(app.outside, join(app.root, 'components', 'ui'));
    // No path port is injected: physical containment comes from the filesystem port itself.
    const deps: UiRegistryDependencies = { fs: new DenoFileSystem(), packs: [CHARTS_PACK] };
    const error = await assertRejects(() =>
      installUiRegistry({ root: app.root, names: ['@netscript/charts/card'] }, deps)
    );
    assertInstanceOf(error, PathContainmentError);
    assertEquals(error.violation, 'link-escape');
    assertEquals(await entries(app.outside), []);
    assertEquals(await entries(app.root), ['components', 'deno.json']);
  } finally {
    await app.dispose();
  }
});

Deno.test('G-1: pack remove never deletes through a symlink escape', async () => {
  const app = await linkedApp();
  try {
    const deps: UiRegistryDependencies = { fs: new DenoFileSystem(), packs: [CHARTS_PACK] };
    await installUiRegistry({ root: app.root, names: ['@netscript/charts/card'] }, deps);
    const charts = join(app.root, 'components', 'ui', 'charts');
    const copy = await Deno.readTextFile(join(charts, 'card.tsx'));
    // Swap the installed directory for a link to an identical copy outside the app.
    await Deno.mkdir(join(app.outside, 'charts'));
    await Deno.writeTextFile(join(app.outside, 'charts', 'card.tsx'), copy);
    await Deno.remove(charts, { recursive: true });
    await Deno.symlink(join(app.outside, 'charts'), charts);
    const error = await assertRejects(() =>
      removeUiRegistry(app.root, '@netscript/charts/card', deps)
    );
    assertInstanceOf(error, PathContainmentError);
    assertEquals(error.violation, 'link-escape');
    assertEquals(await Deno.readTextFile(join(app.outside, 'charts', 'card.tsx')), copy);
  } finally {
    await app.dispose();
  }
});

/** The real filesystem, recording every path read so a test can prove a file was never read. */
class ReadRecordingFileSystem extends DenoFileSystem {
  readonly reads: string[] = [];

  override readFile(path: string): Promise<string> {
    this.reads.push(path);
    return super.readFile(path);
  }
}

type UiOperation = (root: string, deps: UiRegistryDependencies) => Promise<unknown>;

const METADATA_READERS: Readonly<Record<string, Readonly<Record<string, UiOperation>>>> = {
  [UI_CONFIG_FILE]: {
    list: (root, deps) => listUiRegistry(root, deps),
    info: (root, deps) => infoUiRegistry(root, deps),
  },
  [UI_LOCK_FILE]: {
    list: (root, deps) => listUiRegistry(root, deps),
    info: (root, deps) => infoUiRegistry(root, deps),
    update: (root, deps) => updateUiRegistry(root, ['@netscript/charts/card'], deps),
    remove: (root, deps) => removeUiRegistry(root, '@netscript/charts/card', deps),
  },
};

for (const [file, operations] of Object.entries(METADATA_READERS)) {
  Deno.test(`G-1: v2 registry operations never read a ${file} linked out of the app`, async (t) => {
    const app = await linkedApp();
    try {
      const external = join(app.outside, file);
      await Deno.writeTextFile(external, '{}\n');
      await Deno.symlink(external, join(app.root, file));
      for (const [name, run] of Object.entries(operations)) {
        await t.step(name, async () => {
          const fs = new ReadRecordingFileSystem();
          const error = await assertRejects(() => run(app.root, { fs, packs: [CHARTS_PACK] }));
          assertInstanceOf(error, PathContainmentError);
          assertEquals(error.violation, 'link-escape');
          assertEquals(fs.reads.filter((path) => path.endsWith(file)), []);
          assertEquals(await Deno.readTextFile(external), '{}\n');
        });
      }
    } finally {
      await app.dispose();
    }
  });
}

for (const linked of ['deno.json', 'assets/styles.css']) {
  Deno.test(`G-1: v2 install never reads or writes ${linked} linked out of the app`, async () => {
    const app = await linkedApp();
    try {
      const external = join(app.outside, 'external');
      await Deno.writeTextFile(external, '{}\n');
      await Deno.mkdir(join(app.root, 'assets'));
      await Deno.remove(join(app.root, 'deno.json'));
      if (linked !== 'deno.json') await Deno.writeTextFile(join(app.root, 'deno.json'), '{}');
      await Deno.symlink(external, join(app.root, linked));
      const fs = new ReadRecordingFileSystem();
      const error = await assertRejects(() =>
        installUiRegistry({ root: app.root, names: ['@netscript/charts/card'] }, {
          fs,
          packs: [CHARTS_PACK],
        })
      );
      assertInstanceOf(error, PathContainmentError);
      assertEquals(error.violation, 'link-escape');
      assertEquals(fs.reads.filter((path) => path.endsWith(linked)), []);
      assertEquals(await Deno.readTextFile(external), '{}\n');
    } finally {
      await app.dispose();
    }
  });
}
