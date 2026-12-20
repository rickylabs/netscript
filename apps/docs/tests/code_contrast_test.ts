import { assert, assertEquals } from '@std/assert';
import { AA_TEXT_CONTRAST, contrastRatio } from '../../../tools/docs-site/contrast.ts';

const read = (path: string): Promise<string> => Deno.readTextFile(new URL(path, import.meta.url));

/** Parts without a text: the walls of the box, the bar of a marked line and the line of a tab. */
const WITHOUT_TEXT = new Set([
  '--ns-brand',
  '--ns-depth-bottom-quiet',
  '--ns-depth-edge',
  '--ns-depth-left-quiet',
  '--ns-depth-wall-right',
  '--ns-depth-wall-top',
]);

/** The values of the theme in one colour scheme. */
async function readTheme(scheme: 'light' | 'dark'): Promise<(name: string) => string> {
  const css = await read('../../../packages/fresh-ui/registry/theme/presets/netscript.css');
  const values = new Map<string, string>();
  const blocks = ["[data-theme='netscript'] {", "[data-theme='netscript'][data-scheme='dark'] {"];
  for (const selector of scheme === 'light' ? blocks.slice(0, 1) : blocks) {
    const start = css.indexOf(`\n${selector}`);
    assert(start >= 0, selector);
    const block = css.slice(start, css.indexOf('\n}', start));
    for (const [, name, value] of block.matchAll(/(--ns-[\w-]+): ([^;]+);/g)) {
      values.set(name, value);
    }
  }
  return function resolve(name): string {
    const value = values.get(name);
    assert(value, `The theme has no ${name}.`);
    const other = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    return other ? resolve(other) : value;
  };
}

function namesOf(css: string, property: string): string[] {
  const found = css.matchAll(new RegExp(`(?<![\\w-])${property}: var\\((--ns-[\\w-]+)`, 'g'));
  return [...new Set([...found].map(([, name]) => name))].sort();
}

Deno.test('each colour in a code block is readable on each background of a code block', async () => {
  const css = await read('../assets/code.css') + await read('../assets/parts/code-types.css') +
    await read('../assets/parts/versions.css');
  const colours = namesOf(css, 'color');
  const backgrounds = namesOf(css, 'background').filter((name) => !WITHOUT_TEXT.has(name));
  const syntax = [
    'comment',
    'function',
    'keyword',
    'number',
    'property',
    'punctuation',
    'string',
    'tag',
    'type',
  ];
  assertEquals(
    colours.filter((name) => name.includes('-syntax-')),
    syntax.map((kind) => `--ns-code-syntax-${kind}`),
  );
  const surfaces = [
    '--ns-depth-plate',
    '--ns-depth-well',
    '--ns-depth-focus-line',
    '--ns-success-subtle',
    '--ns-destructive-subtle',
    '--ns-depth-float',
  ];
  // code-bg aliases depth-well today. Check both even if the alias changes.
  backgrounds.push('--ns-depth-well');
  for (const surface of surfaces) assert(backgrounds.includes(surface), surface);
  const failed: string[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    const valueOf = await readTheme(scheme);
    for (const colour of colours) {
      for (const background of backgrounds) {
        const ratio = contrastRatio(valueOf(colour), valueOf(background));
        const minimum = colour.includes('-syntax-') && surfaces.includes(background)
          ? (scheme === 'light' ? 5.2 : 6.6)
          : AA_TEXT_CONTRAST;
        if (ratio < minimum) {
          failed.push(`${colour} on ${background} in ${scheme}: ${ratio.toFixed(2)}`);
        }
      }
    }
  }
  assertEquals(failed, []);
});

Deno.test('diagram labels have 4.5:1 contrast on each surface in both schemes', async () => {
  const { roles } = await import('../content/diagrams/svg.ts');
  for (const scheme of ['light', 'dark'] as const) {
    const value = await readTheme(scheme);
    for (const ink of ['ink', 'muted']) {
      for (const paper of ['canvas', 'plate', 'well']) {
        const ratio = contrastRatio(value('--ns-' + roles[ink]), value('--ns-' + roles[paper]));
        assert(ratio >= AA_TEXT_CONTRAST, `${ink} on ${paper} in ${scheme}: ${ratio}`);
      }
    }
  }
});
