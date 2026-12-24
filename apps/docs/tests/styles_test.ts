import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { chartAssets } from '../tasks/chart-assets.ts';
import { benchmarkCharts, buildPalette, minifyCss } from '../tasks/styles.ts';

/** The two blocks of a palette, light and dark. */
function schemes(css: string) {
  return Array.from(css.matchAll(/\{([^}]*)\}/g), ([, body]) => body);
}

Deno.test('a sheet takes only the colors that it uses, and those that they point to', () => {
  const [light, dark] = schemes(buildPalette('a{color:var(--ink)}'));
  for (const scheme of [light, dark]) {
    assertStringIncludes(scheme, '--ink:');
    assertFalse(scheme.includes('--sig:'));
  }
  assert(light !== dark);
  const wide = buildPalette('div{width:var(--wide)}');
  assertStringIncludes(wide, '--m:');
});

Deno.test('a sheet that arrives later leaves the sizes of the frame alone', () => {
  const css = buildPalette('div{top:var(--bar-h);color:var(--ink)}');
  assertStringIncludes(css, '--ink:');
  assertFalse(css.includes('--bar-h'));
});

Deno.test('the color of a hairline has a name of its own', () => {
  const css = buildPalette('hr{border:1px solid var(--hair)}');
  assertStringIncludes(css, '--hair:#');
  assertFalse(/--line\b/.test(css));
});

Deno.test('minified styles keep their strings', () => {
  assertEquals(
    minifyCss("a::before { content: '/*  */' ; }\n/* note */ b { margin: 0 ; }"),
    "a::before{content:'/*  */'}b{margin:0}",
  );
});

Deno.test('the rules of the page follow the styles of the charts in one file', async () => {
  const dist = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(dist, 'assets'));
    await Deno.mkdir(join(dist, 'docs-ui'));
    const sheet = '@layer ns-chart.base{i{color:red}}';
    await Deno.writeTextFile(join(dist, 'assets/a.css'), sheet);
    await Deno.writeTextFile(join(dist, 'assets/b.css'), sheet);
    await Deno.writeTextFile(join(dist, 'assets/other.css'), 'p{margin:0}');
    const own = benchmarkCharts();
    assert(own.length > 1000);
    const clean = await chartAssets(dist, 'https://example.com/docs/', own);
    assertEquals(await Deno.readTextFile(join(dist, 'docs-ui/charts.css')), sheet + own);
    const link = (name: string) => `<link rel="stylesheet" href="/docs/assets/${name}.css"/>`;
    assertEquals(clean(link('a') + link('b') + link('other')), link('other'));
  } finally {
    await Deno.remove(dist, { recursive: true });
  }
});
