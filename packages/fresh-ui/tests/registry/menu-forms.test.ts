import { assert, assertEquals } from '@std/assert';
import { buildRegistryCss } from '../../css.ts';

const FORMS = new URL('../../registry/forms/menus/', import.meta.url);
const HOVER = '@media (hover: hover)';

/** The rules of a sheet inside and outside of the condition for a pointer that can hover. */
function split(css: string): readonly [inside: string, outside: string] {
  const inside: string[] = [];
  let outside = css;
  for (let start = outside.indexOf(HOVER); start >= 0; start = outside.indexOf(HOVER)) {
    let end = outside.indexOf('{', start) + 1;
    for (let depth = 1; depth > 0; end++) {
      if (outside[end] === '{') depth++;
      if (outside[end] === '}') depth--;
    }
    inside.push(outside.slice(start, end));
    outside = outside.slice(0, start) + outside.slice(end);
  }
  return [inside.join('\n'), outside];
}

Deno.test('every form of the menus marks the row of an open submenu, and no row after a tap', async () => {
  const names = [...Deno.readDirSync(FORMS)].map(({ name }) => name).sort();
  assertEquals(names.length, 7);
  for (const name of names) {
    const [inside, outside] = split(await Deno.readTextFile(new URL(name, FORMS)));
    assert(inside.includes(':hover'), name);
    assert(!outside.includes(':hover'), name);
    assert(outside.includes("[data-state='open']"), name);
  }
});

Deno.test('the CSS of a theme keeps what a form of the menus reads', () => {
  const build = (menus?: 'sheet') =>
    buildRegistryCss({
      theme: { version: 2, theme: 'ns-one', settings: menus ? { menus } : {} },
      components: ['menubar'],
    });
  assert(!build().includes('--ns-menu-ground'));
  assert(build('sheet').includes('--ns-menu-ground: var(--ns-menu-near)'));
});
