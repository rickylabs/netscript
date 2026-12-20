import { assertEquals, assertStringIncludes } from '@std/assert';

const read = (path: string): Promise<string> => Deno.readTextFile(new URL(path, import.meta.url));

Deno.test('the app has a font file for each family that the theme names', async () => {
  const theme = await read('../../../packages/fresh-ui/registry/theme/presets/netscript.css');
  const fonts = await read('../assets/fonts.css');
  const named = [...theme.matchAll(/--ns-font-[\w-]+: '([^']+)'/g)].map(([, family]) => family);
  const loaded = [...fonts.matchAll(/font-family: '([^']+)'/g)].map(([, family]) => family);
  assertEquals(new Set(loaded), new Set(named));
  for (const [, file] of fonts.matchAll(/url\('([^']+)'\)/g)) {
    await Deno.stat(new URL(`../static${file}`, import.meta.url));
  }
  assertEquals(fonts.match(/font-display: swap/g)?.length, loaded.length);
});

Deno.test('the page has the theme and loads the text font first', async () => {
  const app = await read('../routes/_app.tsx');
  assertStringIncludes(app, "data-theme='netscript'");
  const [, file] = app.match(/TEXT_FONT = '([^']+)'/) ?? [];
  assertStringIncludes(await read('../assets/fonts.css'), `url('/${file}')`);
});
