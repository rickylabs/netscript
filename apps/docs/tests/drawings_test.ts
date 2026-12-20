import { assert, assertEquals, assertThrows } from '@std/assert';
import { readThemes, STARTERS, THEME_COUNT } from '../content/choices.ts';
import { crashTimes } from '../content/drawings.ts';
import type { Page } from '../content/page.ts';
import { partsOf, readPageStyles } from '../tasks/page-styles.ts';
import { FRONT_MATTER, read } from './read-site.ts';

const CONTENT = new URL('../../../docs/content/', import.meta.url);
const readText = (path: string): Promise<string> => Deno.readTextFile(new URL(path, CONTENT));

const THEMES =
  '[{ "id": "studio-utility", "hint": "Default" }, { "id": "brutal", "hint": "Thick" }]';
const REFERENCE = FRONT_MATTER.replace('type: guide', 'type: reference')
  .replace(/touches:\n.*\n/, '');

async function readPage(blocks: string, data: Record<string, string> = {}): Promise<Page> {
  const { pages } = await read({ 'a.md': `${REFERENCE}\n${blocks}`, ...data });
  return pages[0];
}

Deno.test('the lists of a command have the starters and themes of the CLI', async () => {
  const themes = readThemes(JSON.parse(await readText('_data/themes.json')));
  assertEquals(themes[0], { id: 'studio-utility', name: 'Studio Utility', hint: 'Default' });
  assert(STARTERS.some(({ id }) => id === 'shop'));
  assertThrows(() => readThemes([{ id: 'none', hint: '' }]), Error, 'The CLI has no theme "none"');
  assertThrows(() => readThemes([{ id: 'brutal', hint: '' }]), Error, 'The first theme is the');
});

Deno.test('the home page names the number of themes that the CLI has', async () => {
  const [, count] = /NetScript has (\d+) themes/.exec(await readText('index.md')) ?? [];
  assertEquals(Number(count), THEME_COUNT);
});

Deno.test('each theme of the home page has its four pictures', async () => {
  const themes: { id: string }[] = JSON.parse(await readText('_data/themes.json'));
  const pictures = new Set(
    Array.from(Deno.readDirSync(new URL('../static/themes', import.meta.url)), ({ name }) => name),
  );
  for (const { id } of themes) {
    const own = [...pictures].filter((name) => name.startsWith(`${id}-`));
    assertEquals(own.length, 4, `${id}: ${own.join(', ')}`);
  }
});

Deno.test('the times of a crash are seconds since the request', () => {
  assertEquals(
    crashTimes({
      invited: '23:59:00.000',
      started: '23:59:00.061',
      killed: '23:59:00.130',
      claimed: '23:59:58.500',
      finished: '23:59:59.000',
      leaseSeconds: 60,
    }),
    {
      started: '0.06 s',
      killed: '0.13 s',
      gap: '58.4 s',
      claimed: '58.50 s',
      finished: '59.00 s',
      lease: '60 s',
    },
  );
});

Deno.test('a page has the styles of its own parts only', async () => {
  const plain = await readPage('<!-- role: body -->\nText.\n');
  assertEquals(partsOf(plain), []);
  const page = await readPage(
    `<!-- role: facts -->
- **Lease:** 60 s

<!-- role: figure -->
<!-- drawing: placement, inside -->
A caption.

<!-- role: code -->
<!-- file: Terminal -->
<!-- choices: theme -->
\`\`\`bash
deno run init
\`\`\`
`,
    { '_data/themes.json': THEMES },
  );
  assertEquals(partsOf(page), ['choices', 'facts', 'drawing']);
  const styles = await readPageStyles([plain, page]);
  assertEquals(Object.keys(styles), ['a']);
  assert(styles.a.startsWith(':root{') && styles.a.endsWith('}') && !styles.a.includes('/*'));
});
