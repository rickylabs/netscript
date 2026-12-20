import { assert, assertEquals } from '@std/assert';
import { FRESH_UI_THEME_REGISTRY_CONTENT } from '../mod.ts';

/** Keys are relative to the fresh-ui package root, the base its registry copies from. */
const FRESH_UI_ROOT = new URL('../../fresh-ui/', import.meta.url);

const THEME_KEY_PREFIXES = [
  'registry/theme/presets/',
  '../../docs/design-system/themes/',
  '../../docs/design-system/token-presets/',
] as const;

type RegistryJsonFile = { readonly path: string };
type RegistryJsonItem = { readonly type: string; readonly files?: readonly RegistryJsonFile[] };

function isThemeKey(path: string): boolean {
  return path === 'registry/theme/tokens.json' ||
    THEME_KEY_PREFIXES.some((prefix) => path.startsWith(prefix));
}

async function source(path: string): Promise<string> {
  return await Deno.readTextFile(new URL(path, FRESH_UI_ROOT));
}

/** Preset files that the items of one registry file declare. */
async function presetFiles(registryFile: string): Promise<ReadonlySet<string>> {
  const registry: { readonly items: readonly RegistryJsonItem[] } = JSON.parse(
    await source(registryFile),
  );
  return new Set(
    registry.items.flatMap((item) => item.files ?? [])
      .map((file) => file.path.replace(/^packages\/fresh-ui\//, ''))
      .filter((path) => path.startsWith('registry/theme/presets/')),
  );
}

Deno.test('theme carrier holds non-empty content for theme-owned paths only', () => {
  const keys = Object.keys(FRESH_UI_THEME_REGISTRY_CONTENT);
  assert(keys.length > 0, 'Theme carrier must not be empty');
  for (const key of keys) {
    assert(isThemeKey(key), `Theme carrier holds a non-theme path: ${key}`);
    assert(FRESH_UI_THEME_REGISTRY_CONTENT[key].length > 0, `Empty theme content: ${key}`);
  }
});

Deno.test('theme carrier matches the generated token catalog byte for byte', async () => {
  assertEquals(
    FRESH_UI_THEME_REGISTRY_CONTENT['registry/theme/tokens.json'],
    await source('registry/theme/tokens.json'),
    'Stale tokens.json; run deno task gen:assets-barrel',
  );
});

Deno.test('theme carrier ships every preset file byte for byte', async () => {
  const authored: string[] = [];
  for await (const entry of Deno.readDir(new URL('registry/theme/presets/', FRESH_UI_ROOT))) {
    if (entry.isFile) authored.push(`registry/theme/presets/${entry.name}`);
  }
  // The theme of the documentation site is not published.
  const ofTheDocs = await presetFiles('registry.docs.json');
  assert(ofTheDocs.size > 0, 'registry.docs.json must declare the preset of the documentation');
  const presets = authored.filter((path) => !ofTheDocs.has(path)).sort();
  assert(presets.some((path) => path.endsWith('.css')), 'Preset inventory must include CSS');
  const shipped = Object.keys(FRESH_UI_THEME_REGISTRY_CONTENT)
    .filter((path) => path.startsWith('registry/theme/presets/'))
    .sort();
  assertEquals(shipped, presets, 'Carrier must ship exactly the authored preset files');
  for (const path of presets) {
    assertEquals(
      FRESH_UI_THEME_REGISTRY_CONTENT[path],
      await source(path),
      `Stale preset: ${path}; run deno task gen:assets-barrel`,
    );
  }
});

Deno.test('theme carrier ships every theme document a registry theme item declares', async () => {
  const registry: { readonly items: readonly RegistryJsonItem[] } = JSON.parse(
    await source('registry.json'),
  );
  const declared = [
    ...new Set(
      registry.items.filter((item) => item.type === 'registry:theme')
        .flatMap((item) => item.files ?? [])
        .map((file) => file.path)
        .filter((path) => path.startsWith('docs/design-system/'))
        .map((path) => `../../${path}`),
    ),
  ].sort();
  assert(declared.length > 0, 'Registry theme items must declare theme documents');
  const shipped = Object.keys(FRESH_UI_THEME_REGISTRY_CONTENT)
    .filter((path) => path.startsWith('../../'))
    .sort();
  assertEquals(shipped, declared, 'Carrier must ship exactly the declared theme documents');
  for (const path of declared) {
    assertEquals(FRESH_UI_THEME_REGISTRY_CONTENT[path], await source(path), `Stale doc: ${path}`);
  }
});
