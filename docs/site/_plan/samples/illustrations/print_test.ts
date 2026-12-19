import { deepStrictEqual as same, strictEqual as is } from 'node:assert/strict';
import { mount } from './src/engine.ts';
import { advance, PRINT, type Print, send, start } from './src/print.model.ts';
import { printView } from './src/print.view.ts';
import { element, Figure, install } from './tools/dom.ts';

const add = (s: Print) => send(s, { k: 'add' });

Deno.test('example: one document is printed at a time, in order', () => {
  let s = add(add(add(start())));
  s = advance(s, PRINT * 1.5);
  same([s.done, s.busy?.n, s.line], [[1], 2, [3]]);
  s = advance(s, PRINT * 3);
  same([s.done, s.busy], [[1, 2, 3], null]);
});

Deno.test('example: the size of the clock steps does not change the result', () => {
  let a = add(add(start())), b = a;
  a = advance(a, 5_000);
  for (let t = 0; t <= 5_000; t += 7) b = advance(b, t);
  same(advance(b, 5_000), a);
});

Deno.test('example: a document keeps its place in the page while it moves', () => {
  install();
  const root = new Figure('print', ['add']), live = root.querySelector('.live');
  const { sim } = mount(element(root), { start, send, advance }, printView);
  sim.act({ k: 'add' });
  sim.run(PRINT + 2_000);
  const at = live.all().filter((e) => e.attrs.get('class') === 'o done');
  is(at.length, 1);
  is(at[0].attrs.get('transform'), 'translate(678 38)');
});
