import { assertEquals, assertThrows } from '@std/assert';
import { dirname, join } from '@std/path';
import { assertPageWeight, gzipSize, weighPage } from '../tasks/page-weight.ts';

const BASE_URL = 'https://example.com/docs/';

Deno.test('a page weighs the scripts, styles and fonts that load with it', async () => {
  const dist = await Deno.makeTempDir();
  const files: Record<string, string> = {
    'guides/first/index.html': `<link rel="preload" href="/docs/fonts/text.woff2" as="font"/>
      <link rel="stylesheet" href="/docs/assets/entry.css"/><style data-page>p{top:0}</style><img src="/docs/image.png"/>
      <script type="module" src="/docs/assets/entry.js"></script>
      <script type="module">import {boot} from "/docs/assets/boot.js";boot()</script>
      <script src="https://example.org/other.js"></script><style>ol{color:red}</style>`,
    'assets/entry.css':
      `@font-face{src:url(/docs/fonts/text.woff2)}@font-face{src:url("/docs/fonts/code.woff2")}`,
    'assets/entry.js': `import"./shared.js";`,
    'assets/boot.js': `import{a as b}from"./shared.js";export const boot=()=>import("./later.js");`,
    'assets/shared.js': `export const a=1;`,
    'assets/later.js': `export const later=${'1'.repeat(5000)};`,
    'fonts/text.woff2': 'x'.repeat(300),
    'fonts/code.woff2': 'x'.repeat(200),
  };
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(dist, name);
      await Deno.mkdir(dirname(path), { recursive: true });
      await Deno.writeTextFile(path, content);
    }
    const size = async (...names: string[]) => {
      let total = 0;
      for (const name of names) total += await gzipSize(new TextEncoder().encode(files[name]));
      return total;
    };
    assertEquals(await weighPage(dist, 'guides/first/index.html', BASE_URL), {
      scripts: await size('assets/entry.js', 'assets/boot.js', 'assets/shared.js'),
      styles: await size('assets/entry.css') +
        await gzipSize(new TextEncoder().encode('p{top:0}ol{color:red}')),
      fonts: 500,
    });
  } finally {
    await Deno.remove(dist, { recursive: true });
  }
});

Deno.test('a page over a limit names the part and the limit', () => {
  const limits = { scripts: 40, styles: 12, fonts: 80 };
  const full = { scripts: 40 * 1024, styles: 12 * 1024, fonts: 80 * 1024 };
  assertPageWeight('index.html', full, limits);
  for (const part of ['scripts', 'styles', 'fonts'] as const) {
    assertThrows(
      () => assertPageWeight('index.html', { ...full, [part]: full[part] + 1024 }, limits),
      Error,
      `index.html loads ${limits[part] + 1}.0 KB of ${part}. The limit is ${limits[part]} KB.`,
    );
  }
});

Deno.test('only the landing page has a 24 KB style allowance', () => {
  const size = { styles: 24 * 1024, scripts: 40 * 1024, fonts: 0 };
  assertPageWeight('index.html', size);
  assertThrows(() => assertPageWeight(join('quickstart', 'index.html'), size));
  for (const field of ['scripts', 'styles'] as const) {
    assertThrows(() => assertPageWeight('index.html', { ...size, [field]: size[field] + 1 }));
  }
});

Deno.test('only the benchmark dashboard has a 60 KB script allowance', () => {
  const size = { styles: 12 * 1024, scripts: 60 * 1024, fonts: 0 };
  assertPageWeight(join('benchmarks', 'index.html'), size);
  assertThrows(() => assertPageWeight('index.html', size));
  for (const field of ['scripts', 'styles'] as const) {
    assertThrows(() =>
      assertPageWeight(join('benchmarks', 'index.html'), { ...size, [field]: size[field] + 1 })
    );
  }
});
