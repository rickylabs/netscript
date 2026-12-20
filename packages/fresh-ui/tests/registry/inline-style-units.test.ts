import { assertEquals } from '@std/assert';
import registry from '../../registry.json' with { type: 'json' };

// Preact 11 no longer adds `px`: in the browser, `height: 320` has no effect.
const LENGTH =
  /\b(?:(?:min|max)?-?(?:height|width|inlineSize|blockSize)|(?:min|max)(?:Height|Width|InlineSize|BlockSize)|(?:row|column)?gap|(?:margin|padding|inset)\w*|top|left|right|bottom|fontSize|borderRadius)\s*:\s*[1-9][\d.]*\s*[,}]/gi;

Deno.test('inline styles and their examples give a length a unit', async () => {
  const root = new URL('../../../../', import.meta.url);
  const paths = new Set([
    'packages/fresh-ui/README.md',
    'packages/fresh-ui/src/contracts/README.md',
    ...registry.items.flatMap((item) => (item.files ?? []).map((file) => file.path)).filter(
      (path) => path.endsWith('.tsx'),
    ),
  ]);
  const found: string[] = [];
  for (const path of paths) {
    const source = await Deno.readTextFile(new URL(path, root));
    for (const [style] of source.matchAll(/style=\{\{[\s\S]*?\}\}/g)) {
      for (const [length] of style.matchAll(LENGTH)) found.push(`${path}: ${length}`);
    }
  }
  assertEquals(found, []);
});
