/**
 * Pack collections that name core items, pack-namespace validation, and target collisions with
 * locally edited files, through the real builtin catalog and its default Utility style.
 */
import { assert, assertEquals, assertRejects } from '@std/assert';
import type { Registry, RegistryPack } from '@netscript/fresh-ui/registry-v2';
import { FRESH_UI_REGISTRY_CONTENT, freshUiRegistryJson } from '@netscript/fresh-ui/registry';
import { MemoryFileSystemAdapter } from '../../../../adapters/scaffold/memory-fs.ts';
import { readUiLock } from '../config-lock.ts';
import { installUiRegistry } from '../install-registry.ts';
import type { UiRegistryDependencies } from '../registry-client.ts';
import { updateUiRegistry } from '../registry-lifecycle.ts';
import {
  addUiRegistrySource,
  listUiRegistry,
  validateUiRegistrySource,
} from '../registry-queries.ts';

const CARD_TSX = '/app/components/ui/card.tsx';

const DASH: Registry = {
  items: [
    {
      name: 'series',
      type: 'registry:lib',
      files: [{
        path: 'registry/dash/series.ts',
        type: 'registry:lib',
        target: '@lib/dash/series.ts',
      }],
    },
    {
      // A distinct pack item whose target is the core card's copy.
      name: 'card',
      type: 'registry:component',
      files: [{
        path: 'registry/dash/card.tsx',
        type: 'registry:component',
        target: '@ui/card.tsx',
      }],
    },
  ],
  meta: {
    collections: [
      { name: 'dashboard', items: ['series', '@netscript/fresh-ui/card'] },
      { name: 'core-only', items: ['@netscript/fresh-ui/card'] },
    ],
  },
};

const DASH_PACK: RegistryPack = {
  namespace: '@netscript/dash',
  load: () =>
    Promise.resolve({
      registry: DASH,
      content: {
        'registry/dash/series.ts': 'export const series = "pack";\n',
        'registry/dash/card.tsx': 'export const DashCard = "pack";\n',
      },
    }),
};

async function newApp(
  extra: Pick<UiRegistryDependencies, 'transport'> = {},
): Promise<UiRegistryDependencies & { readonly fs: MemoryFileSystemAdapter }> {
  const deps = { ...extra, fs: new MemoryFileSystemAdapter(), packs: [DASH_PACK] };
  await deps.fs.writeFile('/app/deno.json', '{}');
  return deps;
}

const coreCard = (() => {
  const file = freshUiRegistryJson.items.find((item) => item.name === 'card')!.files!
    .find((entry) => entry.path.endsWith('.tsx'))!;
  return FRESH_UI_REGISTRY_CONTENT[file.path.replace(/^packages\/fresh-ui\//, '')];
})();

Deno.test('updating a pack collection restores the core items it names', async () => {
  const deps = await newApp();
  await installUiRegistry({ root: '/app', names: ['@netscript/dash/dashboard'] }, deps);
  const lock = await readUiLock('/app', deps.fs);
  assert(lock);
  assert(Object.hasOwn(lock.items, 'card'));
  assert(Object.hasOwn(lock.items, '@netscript/dash/series'));

  await deps.fs.remove(CARD_TSX);
  const result = await updateUiRegistry('/app', ['@netscript/dash/dashboard'], deps);
  assert(result.updated.includes(CARD_TSX), 'the core card member must be restored');
  assertEquals(await deps.fs.readFile(CARD_TSX), coreCard);
});

Deno.test('a pack collection of only core items updates right after ui:add', async () => {
  const deps = await newApp();
  await installUiRegistry({ root: '/app', names: ['@netscript/dash/core-only'] }, deps);
  await deps.fs.remove(CARD_TSX);
  const result = await updateUiRegistry('/app', ['@netscript/dash/core-only'], deps);
  assertEquals(result.drifted, []);
  assertEquals(await deps.fs.readFile(CARD_TSX), coreCard);
});

Deno.test('validate accepts a registered pack namespace as a catalog', async () => {
  const deps = await newApp();
  assertEquals(
    await validateUiRegistrySource('/app', '@netscript/dash', deps),
    { valid: true, kind: 'registry', items: DASH.items.length },
  );
  assertEquals(
    await validateUiRegistrySource('/app', '@netscript/dash/series', deps),
    { valid: true, kind: 'item', items: 1 },
  );
});

for (const edited of [false, true]) {
  Deno.test(`a pack item never takes over a core target (core copy edited: ${edited})`, async () => {
    const deps = await newApp();
    await installUiRegistry({ root: '/app', names: ['card'] }, deps);
    const local = edited ? `${coreCard}// local edit\n` : coreCard;
    await deps.fs.writeFile(CARD_TSX, local);
    const before = await readUiLock('/app', deps.fs);

    await assertRejects(
      () => installUiRegistry({ root: '/app', names: ['@netscript/dash/card'] }, deps),
      Error,
      'Registry target is shared with installed item card: components/ui/card.tsx',
    );
    assertEquals(await readUiLock('/app', deps.fs), before);
    assertEquals(await deps.fs.readFile(CARD_TSX), local);
  });
}

Deno.test('a remote item never takes over an edited core target', async () => {
  const deps = await newApp({
    transport: {
      read: (url) => {
        if (url !== 'https://registry.test/items/panel.json') {
          throw new Error(`Unexpected fixture request: ${url}`);
        }
        return Promise.resolve(JSON.stringify({
          name: 'panel',
          type: 'registry:lib',
          files: [{
            path: 'panel.tsx',
            type: 'registry:lib',
            target: '@ui/card.tsx',
            content: 'export const Panel = "remote";\n',
          }],
        }));
      },
    },
  });
  await installUiRegistry({ root: '/app', names: ['card'] }, deps);
  await addUiRegistrySource('/app', '@acme', 'https://registry.test/items/{name}.json', deps);
  await deps.fs.writeFile(CARD_TSX, `${coreCard}// local edit\n`);
  const before = await readUiLock('/app', deps.fs);

  await assertRejects(
    () => installUiRegistry({ root: '/app', names: ['@acme/panel'] }, deps),
    Error,
    'Registry target is shared with installed item card: components/ui/card.tsx',
  );
  assertEquals(await readUiLock('/app', deps.fs), before);
});

Deno.test('the core namespace lists the builtin catalog under bare lock names', async () => {
  const deps = await newApp();
  await installUiRegistry({ root: '/app', names: ['card'] }, deps);
  const listed = await listUiRegistry('/app', deps, '@netscript/fresh-ui');
  const card = listed.items.find((item) => item.name === 'card');
  assertEquals(card?.ref, 'card');
  assertEquals(card?.installed, true);
  assertEquals(
    await validateUiRegistrySource('/app', '@netscript/fresh-ui', deps),
    { valid: true, kind: 'registry', items: freshUiRegistryJson.items.length },
  );
});

Deno.test('updating an unregistered pack ref fails closed instead of reaching a remote registry', async () => {
  const deps = await newApp();
  await installUiRegistry({ root: '/app', names: ['card'] }, deps);
  await addUiRegistrySource('/app', '@netscript', 'https://registry.test/items/{name}.json', deps);
  await assertRejects(
    () => updateUiRegistry('/app', ['@netscript/blocks/hero'], deps),
    Error,
    'Unknown registry pack: @netscript/blocks',
  );
});
