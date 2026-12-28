/** Code in an article has the colours of the landing page, and everybody can read them. */
import { assert, assertEquals } from '@std/assert';
import { AA_TEXT_CONTRAST, contrastRatio } from '../../../tools/docs-site/contrast.ts';
import type { Syntax } from '../content/code/highlight.ts';
import { paletteFor } from '../tasks/palette.ts';

const css = await Deno.readTextFile(new URL('../assets/code.css', import.meta.url));
const palette = paletteFor(css);
const SCHEMES = { light: palette.light, dark: palette.dark };

const SYNTAX: readonly Syntax[] = [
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
/** The block itself, a line that a diff adds or removes, the card of a type, and code in a sentence. */
const GROUNDS = ['--well', '--ok-soft', '--err-soft', '--canvas', '--hover'];

/** The variable that gives a kind of code its colour. */
function colourOf(kind: string): string {
  const rule = css.match(new RegExp(`\\.code-${kind}\\b[^{}]*\\{\\s*color: var\\((--\\w+)\\);`));
  assert(rule, `code.css has no colour for ${kind}.`);
  return rule[1];
}

Deno.test('every kind of code has a colour of its own', () => {
  assertEquals(new Set(SYNTAX.map(colourOf)).size, SYNTAX.length);
});

for (const [scheme, values] of Object.entries(SCHEMES)) {
  Deno.test(`code is readable on each of its grounds in the ${scheme} scheme`, () => {
    const valueOf = (name: string): string => {
      const value = values.get(name);
      assert(value, `The ${scheme} palette has no ${name}.`);
      return value.length > 4 ? value : value.replace(/[^#]/g, '$&$&');
    };
    const failed: string[] = [];
    const check = (name: string, ground: string) => {
      const ratio = contrastRatio(valueOf(name), valueOf(ground));
      if (ratio < AA_TEXT_CONTRAST) failed.push(`${name} on ${ground}: ${ratio.toFixed(2)}`);
    };
    for (const ground of GROUNDS) {
      for (const kind of SYNTAX) check(colourOf(kind), ground);
      check('--ink', ground);
    }
    // The path, the button, a tab, the text of a card, and code in the text of a card.
    for (const ground of ['--well', '--canvas', '--hover']) check('--muted', ground);
    // The signs of a diff.
    check('--ok', '--ok-soft');
    check('--err', '--err-soft');
    // A name with an open card.
    check('--canvas', '--ink');
    assertEquals(failed, []);
  });
}
