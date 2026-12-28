import { assert, assertEquals, assertThrows } from '@std/assert';
import { diagramFigure, diagramName } from './diagram-figure.ts';

const FIGURES = new URL('../../docs/site/_diagrams/figures/', import.meta.url);

Deno.test('a committed figure gets the words of its page and ids of its own', async () => {
  const words = 'A contract & its "types" <T>';
  const seen: string[] = [];
  for await (const { name } of Deno.readDir(FIGURES)) {
    const source = await Deno.readTextFile(new URL(name, FIGURES));
    const figure = diagramFigure(source, name.replace('.html', ''), words);
    const drawings = [...figure.matchAll(/<svg class="dg from-\d+"[^>]*>/g)].map(([tag]) => tag);
    assert(drawings.length > 0, `${name} has a drawing`);
    for (const drawing of drawings) {
      assert(drawing.includes('role="img"'));
      assert(
        drawing.includes('aria-label="A contract &amp; its &quot;types&quot; &lt;T&gt;"'),
      );
    }
    assert(!/%\w+%/.test(figure), `${name} keeps no placeholder`);
    assert(!figure.includes('\n\n'), `${name} stays one block of Markdown`);
    assert(
      !/(?:fill|stroke|color)\s*[:=]\s*["']?(?:#[\da-f]{3,8}|rgba?\()/i.test(figure),
      `${name} takes its colours from the page`,
    );
    const ids = [...figure.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
    const described = [...figure.matchAll(/aria-describedby="([^"]+)"/g)].map((m) => m[1]);
    assert(described.every((id) => ids.includes(id)), `${name} describes with its own list`);
    seen.push(...ids);
  }
  assert(seen.length > 20);
  assertEquals(seen.length, new Set(seen).size, 'two figures of one page share no id');
});

Deno.test('a figure needs a known source, a list and an alt text', () => {
  assertEquals(diagramName('/assets/diagrams/auth-flow.svg'), 'auth-flow');
  assertEquals(diagramName('/netscript/next/assets/diagrams/auth-flow.svg'), 'auth-flow');
  assertThrows(() => diagramName('/assets/auth-flow.svg'), Error, 'Unsupported diagram source');
  assertThrows(() => diagramName('/assets/diagrams/auth-flow.png'), Error, 'Unsupported diagram');
  assertThrows(() => diagramFigure('<div id="%id%-text">', 'a', ' '), Error, 'needs an alt text');
  assertThrows(() => diagramFigure('<svg/>', 'a', 'Words'), Error, 'has no list');
});
