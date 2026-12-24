import { assert, assertEquals, assertRejects } from '@std/assert';
import { writeCopy } from '../content/copies.ts';
import { cached, pictureKey } from '../tasks/theme-pictures.ts';
import { FRONT_MATTER, read } from './read-site.ts';

Deno.test('a diagram has the same list in the Markdown copy and the HTML tree', async () => {
  const site = await read({
    'jobs.md': FRONT_MATTER +
      '\n# Jobs\n\n```mermaid\nflowchart LR\n a[Queue] -->|lease| b[Worker]\n```',
  });
  const node = site.pages[0].blocks[0].nodes.at(-1)!;
  assert(node.type === 'list' && node.data?.figure && 'diagram' in node.data.figure);
  assert(node.data.figure.diagram.includes('<svg class="dg'));
  const copy = writeCopy(site.pages[0], site.baseUrl);
  assert(
    copy.includes('1. Queue') && copy.includes('lease → Worker') && copy.includes('2. Worker'),
  );
  assert(!/mermaid|<svg/.test(copy));
});

Deno.test('unknown drawing names, unfinished blocks and empty diagrams fail at the source line', async () => {
  for (
    const fence of [
      'drawing\nother',
      'mermaid\nstateDiagram-v2\nnote right of waiting',
      'mermaid\nerDiagram\nAuthUser {\n  String id',
      'mermaid\nflowchart LR\n',
    ]
  ) {
    await assertRejects(
      () => read({ 'jobs.md': FRONT_MATTER + '\n```' + fence + '\n```' }),
      Error,
      'jobs.md',
    );
  }
});

Deno.test('theme pictures change with their own theme or a shared component and require all files', async () => {
  const key = await pictureKey('A', 'button');
  assertEquals(key, await pictureKey('A', 'button'));
  assert(key !== await pictureKey('B', 'button'));
  assert(key !== await pictureKey('A', 'badge'));
  const file = await Deno.makeTempFile();
  try {
    assert(!await cached([file]));
    await Deno.writeTextFile(file, 'jpg');
    assert(await cached([file]));
    assert(!await cached([file, file + '.missing']));
  } finally {
    await Deno.remove(file);
  }
});
