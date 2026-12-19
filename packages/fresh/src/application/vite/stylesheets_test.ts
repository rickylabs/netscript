import { assertEquals, assertThrows } from '@std/assert';
import { fromFileUrl } from '@std/path';
import type { Plugin } from 'vite';
import { readStylesheetModule, stylesheetPlugin } from './stylesheets.ts';

const fixture = fromFileUrl(
  new URL('../../../tests/fixtures/stylesheet-package/styles/badge.sheet.ts', import.meta.url),
);
const sheet = (css: string) => `const css: string = \`${css}\`;\nexport default css;\n`;

/** Call one hook of the plugin. None of these hooks reads its Vite context. */
async function call(plugin: Plugin, name: 'resolveId' | 'load' | 'transform', ...args: unknown[]) {
  const hook = plugin[name];
  const run = typeof hook === 'function' ? hook : hook?.handler;
  return await Reflect.apply(run!, undefined, args);
}

Deno.test('a stylesheet module gives back the characters that its generator escapes', () => {
  const code = sheet("a::after { content: '\\\\2713\\`\\${x}' }");
  assertEquals(readStylesheetModule(code, 'a.sheet.ts'), "a::after { content: '\\2713`${x}' }");
});

Deno.test('a module without one generated template literal is refused', () => {
  for (const code of ['export default 1;', 'const css = `a{}`;', 'export default `a{}`;']) {
    assertThrows(() => readStylesheetModule(code, 'a.sheet.ts'), Error, 'stylesheet in a.sheet.ts');
  }
});

Deno.test('a stylesheet module of a workspace package becomes an import of CSS', async () => {
  const plugin = stylesheetPlugin();
  const id = '/__netscript/sheets/@netscript/stylesheet-fixture/styles/badge.css';
  const result = await call(plugin, 'transform', await Deno.readTextFile(fixture), fixture);
  assertEquals(result.code, `import "${id}";\nexport default '';\n`);
  assertEquals(await call(plugin, 'resolveId', id), id);
  const css = await call(plugin, 'load', id + '?direct');
  assertEquals(css.startsWith('@layer ns-fixture.base, ns-fixture.badge;'), true);
});

Deno.test('a stylesheet module from JSR keeps the version in its address', async () => {
  const plugin = stylesheetPlugin();
  const path = '/app/.fresh/jsr/https%3A%2F%2Fjsr.io/@netscript/charts/1.2.3/src/a.sheet.ts';
  const result = await call(plugin, 'transform', sheet('a{}'), '\0' + path + '?v=1');
  const id = '/__netscript/sheets/@netscript/charts/1.2.3/src/a.css';
  assertEquals(result.code, `import "${id}";\nexport default '';\n`);
  assertEquals(await call(plugin, 'load', id), 'a{}');
});

Deno.test('other modules and other packages stay as they are', async () => {
  const plugin = stylesheetPlugin();
  const other = '/app/.fresh/jsr/https%3A%2F%2Fjsr.io/@acme/ui/1.2.3/src/a.sheet.ts';
  assertEquals(await call(plugin, 'transform', sheet('a{}'), other), undefined);
  assertEquals(await call(plugin, 'transform', sheet('a{}'), '/app/a.sheet.ts'), undefined);
  assertEquals(await call(plugin, 'transform', 'export {};', fixture + 'x'), undefined);
  assertEquals(await call(plugin, 'resolveId', './a.css'), undefined);
  assertEquals(await call(plugin, 'load', '/app/a.css'), undefined);
});
