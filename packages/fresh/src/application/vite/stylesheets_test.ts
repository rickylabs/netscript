import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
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
  const refused = [
    'export default 1;',
    'const css = `a{}`;',
    'export default `a{}`;',
    // Two literals, and a literal that ends too early.
    'const old = `b{}`;\nconst css = `a{}`;\nexport default css;',
    sheet('a{}`; const b = `b{}'),
    // A part that only exists at run time.
    sheet('a{color:${color}}'),
    sheet('a{}') + 'console.log(css);',
    sheet('a{}').replace('default css', 'default other'),
  ];
  for (const code of refused) {
    assertThrows(() => readStylesheetModule(code, 'a.sheet.ts'), Error, 'stylesheet in a.sheet.ts');
  }
});

Deno.test('the comments in front of a stylesheet can contain any character', () => {
  const header = '// Written by `styles:build`.\n// Change the `.css` files instead.\n\n';
  assertEquals(readStylesheetModule(header + sheet('a{}'), 'a.sheet.ts'), 'a{}');
});

Deno.test('a long stylesheet is read without a problem of memory', () => {
  const css = "a::before{content:'\\2713';color:red}".repeat(20_000);
  assertEquals(readStylesheetModule(sheet(css.replaceAll('\\', '\\\\')), 'a.sheet.ts'), css);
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

Deno.test('the manifest of a package can have comments', async () => {
  const folder = await Deno.makeTempDir();
  try {
    const path = join(folder, 'a.sheet.ts');
    const manifest = (text: string) => Deno.writeTextFile(join(folder, 'deno.json'), text);
    const transform = () => call(stylesheetPlugin(), 'transform', sheet('a{}'), path);
    await manifest('{\n  // The name on JSR.\n  "name": "@netscript/stylesheet-fixture",\n}\n');
    const id = '/__netscript/sheets/@netscript/stylesheet-fixture/a.css';
    assertEquals((await transform()).code, `import "${id}";\nexport default '';\n`);
    await manifest('{ "name": ');
    await assertRejects(transform, Error, `package name in ${join(folder, 'deno.json')}`);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
