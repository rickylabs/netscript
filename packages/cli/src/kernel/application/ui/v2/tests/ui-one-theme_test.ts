import { assertEquals, assertRejects } from '@std/assert';
import type { Registry, RegistryItem } from '@netscript/fresh-ui/registry-v2';
import { MemoryFileSystemAdapter } from '../../../../adapters/scaffold/memory-fs.ts';
import type { UiLock } from '../../../../domain/ui/ui-lock.ts';
import { readUiConfig, readUiLock, writeUiMetadata } from '../config-lock.ts';
import { installUiRegistry } from '../install-registry.ts';
import { applyUiPreset } from '../presets/apply-preset.ts';
import { removeUiRegistry, updateUiRegistry } from '../registry-lifecycle.ts';

const TOKENS = '/app/assets/tokens.css';

const skill = (id: string) => `/app/.agents/skills/fresh-ui-theme-${id}/SKILL.md`;

/** Two components that depend on the seed theme, as in Fresh UI, and two more themes. */
function registry(...more: readonly RegistryItem[]): Registry {
  const component = (name: string): RegistryItem => ({
    name,
    type: 'registry:component',
    registryDependencies: ['theme-seed'],
    files: [{
      path: `${name}.tsx`,
      type: 'registry:component',
      target: `@ui/${name}.tsx`,
      content: `export const ${name} = 1;\n`,
    }],
  });
  const theme = (id: string, files: RegistryItem['files'] = []): RegistryItem => ({
    name: `theme-${id}`,
    type: 'registry:theme',
    files: [
      {
        path: `${id}/tokens.css`,
        type: 'registry:file',
        target: '@assets/tokens.css',
        content: `${id}\n`,
      },
      {
        path: `${id}/SKILL.md`,
        type: 'registry:file',
        target: `.agents/skills/fresh-ui-theme-${id}/SKILL.md`,
        content: `Build in ${id}.\n`,
      },
      ...files,
    ],
  });
  return {
    items: [
      component('button'),
      component('card'),
      theme('seed'),
      theme('one', [{
        path: 'one/logo.css',
        type: 'registry:file',
        target: '@assets/logo.css',
        content: '.logo {}\n',
      }]),
      theme('two'),
      ...more,
    ],
  };
}

function app(...more: readonly RegistryItem[]) {
  const fs = new MemoryFileSystemAdapter();
  const deps = { fs, builtin: () => Promise.resolve({ registry: registry(...more), content: {} }) };
  const add = (names: readonly string[], theme?: string) =>
    installUiRegistry({ root: '/app', names, theme }, deps);
  const lock = async () => (await readUiLock('/app', fs))!;
  return { fs, deps, add, lock };
}

const themes = (lock: UiLock) => Object.keys(lock.items).filter((ref) => ref.startsWith('theme-'));

Deno.test('a component that is added later keeps the theme of the app', async () => {
  const { fs, deps, add, lock } = app();
  await add(['button'], 'theme-one');
  await add(['card']);
  assertEquals(await fs.readFile(TOKENS), 'one\n');
  assertEquals(themes(await lock()), ['theme-one']);
  assertEquals((await lock()).items.card.registryDependencies, ['theme-one']);
  assertEquals(await fs.exists(skill('seed')), false);
  assertEquals(await updateUiRegistry('/app', [], deps), { updated: [], drifted: [] });
});

Deno.test('a new theme takes the place of the earlier one and removes its instructions', async () => {
  const { fs, deps, add, lock } = app();
  await add(['button'], 'theme-two');
  await add(['theme-one']);
  assertEquals(await fs.readFile(TOKENS), 'one\n');
  assertEquals(themes(await lock()), ['theme-one']);
  assertEquals((await lock()).items.button.registryDependencies, ['theme-one']);
  assertEquals([await fs.exists(skill('two')), await fs.exists(skill('one'))], [false, true]);
  assertEquals(await updateUiRegistry('/app', [], deps), { updated: [], drifted: [] });
});

Deno.test('a file of the app and an edited document stay when the theme changes', async () => {
  const { fs, deps, add, lock } = app();
  await add(['button'], 'theme-one');
  await fs.writeFile(skill('one'), 'Our own rules.\n');
  await add(['theme-two']);
  assertEquals(await fs.readFile(skill('one')), 'Our own rules.\n');
  assertEquals(await fs.readFile('/app/assets/logo.css'), '.logo {}\n');
  assertEquals(
    (await lock()).items['theme-one'].files.map((file) => file.target),
    ['assets/logo.css'],
  );
  assertEquals((await lock()).items.button.registryDependencies, ['theme-two']);
  await removeUiRegistry('/app', 'theme-one', deps);
  assertEquals(await fs.exists('/app/assets/logo.css'), false);
});

Deno.test('a document that another item also owns stays when the theme changes', async () => {
  const { fs, add, lock } = app({
    name: 'guide',
    type: 'registry:file',
    files: [{
      path: 'one/SKILL.md',
      type: 'registry:file',
      target: '.agents/skills/fresh-ui-theme-one/SKILL.md',
      content: 'Build in one.\n',
    }],
  });
  await add(['button', 'guide'], 'theme-one');
  await add(['theme-two']);
  assertEquals(await fs.readFile(skill('one')), 'Build in one.\n');
  assertEquals((await lock()).items.guide.files.length, 1);
});

Deno.test('one command selects one theme', async () => {
  const { fs, add } = app();
  await assertRejects(() => add(['theme-one', 'theme-two']), Error, 'An app has one theme.');
  assertEquals(await fs.exists(TOKENS), false);
});

Deno.test('a base item from a URL takes the place of the theme', async () => {
  const { fs, deps, add, lock } = app();
  await fs.writeFile('/app/deno.json', '{}');
  await add(['button'], 'theme-two');
  const url = 'https://example.com/base.json';
  const base: RegistryItem = {
    name: 'base',
    type: 'registry:base',
    files: [{
      path: 'tokens.css',
      type: 'registry:file',
      target: '@assets/tokens.css',
      content: 'base\n',
    }],
  };
  const fetched = {
    ...deps,
    transport: { read: () => Promise.resolve(JSON.stringify(base)) },
  };
  await applyUiPreset({ root: '/app', preset: url }, fetched);
  assertEquals(await fs.readFile(TOKENS), 'base\n');
  assertEquals(Object.keys((await lock()).items).sort(), ['button', url]);
  assertEquals((await updateUiRegistry('/app', [], fetched)).drifted, []);
  assertEquals(await fs.readFile(TOKENS), 'base\n');
});

Deno.test('an update works in an app whose history holds more than one theme', async () => {
  const { fs, deps, add, lock } = app();
  await add(['button']);
  const { items: { 'theme-seed': seed } } = await lock();
  await add(['theme-one']);
  const current = await lock();
  const items = { ...current.items, 'theme-seed': seed };
  await writeUiMetadata('/app', await readUiConfig('/app', fs), { ...current, items }, fs);
  assertEquals(themes(await lock()), ['theme-one', 'theme-seed']);
  assertEquals(await updateUiRegistry('/app', [], deps), { updated: [], drifted: [] });
  assertEquals(themes(await lock()), ['theme-one']);
  assertEquals(await fs.readFile(TOKENS), 'one\n');
});
