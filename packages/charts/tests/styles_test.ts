import { assert, assertEquals } from '@std/assert';
import { join } from '@std/path';
import { SHEETS, stylesheetModule } from '../scripts/build-styles.ts';

const styles = join(import.meta.dirname ?? '', '../src/styles');
const sheets = await Promise.all(
  Object.keys(SHEETS).map(async (name) => ({
    name,
    css: (await import(`../src/styles/${name}.sheet.ts`)).default as string,
  })),
);
const all = sheets.map(({ css }) => css).join('\n');
/** The rules without comments. */
const rules = all.replace(/\/\*[\s\S]*?\*\//g, '');

Deno.test('every stylesheet module is as new as its sources', async () => {
  for (const { name } of sheets) {
    const module = await Deno.readTextFile(join(styles, `${name}.sheet.ts`));
    assertEquals(module, await stylesheetModule(name), `Run \`deno task styles:build\`: ${name}`);
  }
});

Deno.test('every rule stands in the layer of the package', () => {
  for (const { name, css } of sheets) {
    assert(/@layer [\w., -]+/.test(css), name);
    const outside = css.replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@layer [^{;]+;/g, '');
    let depth = 0;
    let head = '';
    for (const letter of outside) {
      if (letter === '{') {
        if (!depth++) assert(/^\s*(@layer|@property|@position-try)/.test(head), `${name}: ${head}`);
        head = '';
      } else if (letter === '}') depth--;
      else if (!depth) head += letter;
    }
    assertEquals(depth, 0, name);
  }
});

Deno.test('no color is fixed, because the theme decides', () => {
  // A mask reads only how opaque a color is, so its black has no look.
  const visible = rules.replace(/-?-?[\w-]*mask[\w-]*:[^;}]*/g, '');
  assertEquals(visible.match(/#[0-9a-f]{3,8}\b/gi) ?? [], []);
  // A color that is made from a role with `from` is not fixed.
  assertEquals(visible.match(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\((?!from )/g) ?? [], []);
  assertEquals(visible.match(/:\s*(?:black|white|red|green|blue|gray|grey)\b/g) ?? [], []);
});

Deno.test('every color of a chart reads a role of the theme', () => {
  const series = Array.from({ length: 8 }, (_, i) => `chart-${i + 1}`);
  const parts = ['surface', 'ink', 'label', 'grid', 'axis', 'track'].map((part) => `chart-${part}`);
  for (const role of [...series, ...parts, 'card', 'card-fg', 'muted-fg']) {
    assert(rules.includes(`var(--ns-${role}`), role);
  }
});

Deno.test('a rule of the theme wins without a special selector', () => {
  assertEquals(rules.match(/!important/g) ?? [], []);
});

Deno.test('the ground of a figure stays off a series of bars and under the rules of each shape', () => {
  const [selector] = rules.match(/\.ns-plot \[data-shape\][^{]*(?=\{--ink:var\(--tone\))/) ?? [];
  assertEquals(selector, ".ns-plot [data-shape]:where(:not([data-part='series']))");
});

Deno.test('a pattern stays out of the bands of a narrow flow, where names cover them', () => {
  const flow = sheets.find(({ name }) => name === 'flow')?.css ?? '';
  const [before] = flow.split('mask-composite');
  // The band with the mask is the first rule after the condition.
  assertEquals(
    /@container ns-plot \(inline-size\s*>=\s*30rem\)\s*\{[^{]*\[data-part='band'\]:not\(\[data-thin\]\)\{mask:var\(--mask\);$/
      .test(before),
    true,
  );
});

Deno.test('the pattern or the outline of a theme stays off a thin band of a flow', () => {
  const flow = sheets.find(({ name }) => name === 'flow')?.css ?? '';
  const themed = flow.slice(flow.indexOf('@scope ([data-chart-marks'));
  assert(themed.includes("[data-part='band']:not([data-thin])>path{"));
  assertEquals(themed.match(/\[data-part='band'\]\s*>\s*path/g), null);
});

Deno.test('a long number gets smaller in a narrow chart instead of being cut', () => {
  assert(rules.includes('font-size:min(var(--plot-figure),14cqi)'));
});

Deno.test('the lines of a hatching are whole pixels apart, so all of them look the same', () => {
  const hatchings =
    rules.match(/repeating-linear-gradient\(-?(?:135|45)deg(?:[^()]|\([^()]*\))*\)/g) ?? [];
  assert(hatchings.length > 5);
  for (const hatching of hatchings) {
    const across = Number(/([\d.]+)px\)$/.exec(hatching)?.[1]) * Math.SQRT2;
    assert(Math.abs(across - Math.round(across)) < 0.001, hatching);
  }
});

Deno.test('a pattern stays out of the small bars beside a number', () => {
  const fills = sheets.find(({ name }) => name === 'base')?.css ?? '';
  for (const marks of ['ticks', 'squares', 'hatch']) {
    const [, end] =
      new RegExp(`@scope \\(\\[data-chart-marks='${marks}'\\]\\)\\s*to \\(([^{]*)\\)\\s*\\{`).exec(
        fills,
      ) ?? [];
    assert(end?.includes("[data-chart='trend']"), marks);
  }
});
