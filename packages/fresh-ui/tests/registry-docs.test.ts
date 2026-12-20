import { assertEquals } from '@std/assert';
import { buildRegistry } from '../registry-v2.ts';
import { FRESH_UI_REGISTRY_CONTENT, freshUiRegistryJson } from '../registry.ts';
import { freshUiRegistryManifest } from '../registry.manifest.ts';
import { TOKEN_PRESETS } from '../src/tokens/domain/token-presets.ts';
import docs from '../registry.docs.json' with { type: 'json' };

const repository = new URL('../../../', import.meta.url);

Deno.test('the items of the documentation are complete registry items', async () => {
  const built = await buildRegistry({
    registry: docs,
    readSource: (path) => Deno.readTextFile(new URL(path, repository)),
  });
  assertEquals(Object.keys(built), [
    'registry.json',
    'netscript-icons.json',
    'style-netscript.json',
    'theme-netscript.json',
  ]);
});

// The installer, the MCP server and the hosted catalog read the registry, `/design` reads the
// manifest, and `/create/` and `ui:theme` read the presets.
Deno.test('no list that a user sees has an item of the documentation', () => {
  const own = docs.items.map((item) => item.name);
  const offered = {
    registry: freshUiRegistryJson.items.map((item) => item.name),
    manifest: freshUiRegistryManifest.items.map((item) => item.name),
    presets: TOKEN_PRESETS.map((preset) => `theme-${preset.id}`),
  };
  for (const [list, names] of Object.entries(offered)) {
    assertEquals(names.filter((name) => own.includes(name)), [], list);
  }
  assertEquals(
    Object.keys(FRESH_UI_REGISTRY_CONTENT).filter((path) => path.includes('netscript')),
    [],
    'files in the published packages',
  );
});
