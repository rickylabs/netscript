/** The documentation hub: its words and links, the shapes of its figure, and what a search shows. */
import { assert, assertEquals, assertGreater, assertThrows } from '@std/assert';
import { HubIndex, type HubState, rowsShown } from '../client/hub-state.ts';
import { type Hit, rank } from '../client/rank.ts';
import { HUB_PATH, type HubLink, SUGGESTIONS } from '../content/hub-model.ts';
import { PACKAGE_ROWS } from '../content/hub-packages.ts';
import { kindOf, KINDS, logicalPath } from '../content/page-kind.ts';
import {
  armPath,
  FIGURE_WIDTH,
  layOutSystem,
  ROW,
  standingArmPath,
  trunkHalf,
  trunkLine,
  trunkPath,
} from '../content/system-figure.ts';
import { checkHub } from '../tasks/search-study.ts';
import { readHub } from './read-hub.ts';

const { manifest, index, hub: content } = await readHub();
const { HUB } = content;
const hub = new HubIndex(HUB);
const pages = new Map(manifest.pages.map((page) => [page.logicalUrl, page]));
const packages = HUB.groups.flatMap((group) => group.packages);
const figure = layOutSystem(HUB.groups.map(({ name, packages }) => ({
  name,
  packages: packages.map(({ id }) => id),
})));

/** The state after the reader has asked and the answer is here. */
function answer(state: HubState): HubState {
  const entries = hub.within(index, state.area);
  const hits = state.query.trim()
    ? rank(entries, state.query)
    : entries.filter(({ kind }) => kind === 'Title');
  return hub.reduce(state, { type: 'answer', hits, isWhole: true });
}
const ask = (query: string, state = hub.rest()) =>
  answer(hub.reduce(state, { type: 'write', query }));

const firstOf = (state: HubState) => hub.shownGroups(state)[0].rows[0];

Deno.test('every page is of one of the four kinds', () => {
  const counts = new Map(KINDS.map((kind) => [kind, 0]));
  for (const path of pages.keys()) counts.set(kindOf(path), counts.get(kindOf(path))! + 1);
  assertEquals(counts.size, 4);
  for (const [kind, count] of counts) assertGreater(count, 10, kind);
  for (
    const [path, kind] of [
      ['/quickstart/', 'Tutorials'],
      ['/tutorials/storefront/05-checkout-saga/', 'Tutorials'],
      ['/how-to/', 'How-to'],
      ['/web-layer/how-to/theme-your-app/', 'How-to'],
      ['/upgrade/', 'How-to'],
      ['/durable-workflows/expo-streams/', 'How-to'],
      ['/reference/sdk/', 'Reference'],
      ['/cli-reference/', 'Reference'],
      ['/glossary/', 'Reference'],
      ['/create/', 'Reference'],
      ['/explore/', 'Reference'],
      ['/benchmarks/', 'Reference'],
      ['/design-system/components/button/', 'Reference'],
      ['/explanation/architecture/', 'Explanation'],
      ['/why/', 'Explanation'],
      ['/comparisons/backend/', 'Explanation'],
      ['/durable-workflows/sagas/', 'Explanation'],
    ] as const
  ) assertEquals(kindOf(path), kind, path);
  // A page can stand in the group of its kind on the hub only.
  for (const { title, pages: entries } of content.HUB_KINDS) {
    for (const { href } of entries) {
      const kind = kindOf(hub.pathOf(href));
      assertEquals(kind === 'How-to' ? 'How-to guides' : kind, title, href);
    }
  }
});

Deno.test('the address of a page does not depend on the place of the site', () => {
  for (
    const href of [
      '/netscript/next/reference/sdk/#client',
      'https://example.com/netscript/next/reference/sdk/?a=1',
    ]
  ) assertEquals(logicalPath(href, '/netscript/next/'), '/reference/sdk/');
  assertEquals(logicalPath('/reference/sdk/', '/'), '/reference/sdk/');
  assertEquals(logicalPath('/netscript/next/docs/', '/netscript/next/'), HUB_PATH);
});

Deno.test('each published package has a row, a short line and its pages', () => {
  const ids = packages.map(({ id }) => id);
  assertEquals(ids.length, 54);
  assertEquals(ids.toSorted(), Object.keys(PACKAGE_ROWS).toSorted());
  for (const { id, line, area, reference, howTo, explanation } of packages) {
    assert(line.length > 0 && line.length <= 76, `${id} has a line of ${line.length} characters`);
    assert(hub.areas.has(area), `${id} opens ${area}`);
    assertEquals(
      hub.pathOf(reference),
      id === 'bench'
        ? '/benchmarks/'
        : `/reference/${id.replace(/^plugin-(sagas|workers|triggers|streams)$/, '$1')}/`,
    );
    if (howTo) assertEquals(kindOf(hub.pathOf(howTo.href)), 'How-to', id);
    if (explanation) assertEquals(kindOf(hub.pathOf(explanation.href)), 'Explanation', id);
  }
});

Deno.test('a page is named once on the hub', () => {
  const named = content.namedPages();
  assertEquals(new Set(named.map(([path]) => path)).size, named.length);
  assertGreater(named.length, 100);
  for (const [path] of named) {
    const page = path.split('#')[0];
    assert(page === '/benchmarks/' || pages.has(page), path);
  }
});

Deno.test('a page has the name that the site gives it', () => {
  const plain = (text: string) => text.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&');
  const links: readonly HubLink[] = [
    ...HUB.paths.flatMap(({ steps }) => steps),
    ...content.HUB_KINDS.flatMap(({ pages }) => pages),
    ...content.HUB_AREAS.flatMap(({ pages }) => pages),
    ...packages.flatMap(({ howTo, explanation }) => [howTo, explanation]).filter((link) => !!link),
  ];
  for (const { name, href, isCode } of links) {
    const path = hub.pathOf(href);
    if (path === '/benchmarks/') continue;
    const page = pages.get(path)!;
    const section = href.split('#')[1];
    if (section) {
      // The name of a step is a part of its heading, in the same order of words.
      const words = name.toLowerCase().replaceAll(',', '').split(' ').filter((w) => w !== 'and');
      const heading = page.headings.find(({ id }) => id === section)!.text.toLowerCase();
      let from = 0;
      for (const word of words) {
        from = heading.indexOf(word, from);
        assert(from >= 0, `"${name}" is not in "${heading}"`);
      }
      continue;
    }
    const titles = [page.navTitle, page.title, plain(page.articleHtml.match(/<h1>(.*?)<\/h1>/)![1])]
      .map((title) => title.replace(/^@netscript\//, ''));
    assert(titles.includes(name), `${path} is "${name}" on the hub, and ${titles.join(' or ')}`);
    assertEquals(Boolean(isCode), /^\/reference\/[^/]+\/$|\/components\/./.test(path), path);
  }
});

Deno.test('the paths and the areas follow the architecture', () => {
  assertEquals(HUB.paths.map(({ title }) => title.replace('\u00a0', ' ')), [
    'First workspace and service',
    'Design system and themes',
    'Durable workers, sagas and streams',
    'From Prisma to Drizzle ORM v1',
  ]);
  const order = content.HUB_AREAS.map(({ id }) => id);
  const known = ['services-sdk', 'data-persistence', 'web-layer', 'durable-workflows'];
  const later = ['identity-access', 'ai', 'orchestration-runtime', 'benchmarks'];
  const wanted = [...known, ...later];
  assertEquals(order.filter((id) => wanted.includes(id)), wanted);
});

Deno.test('the links to measurements lead to the benchmarks', () => {
  const text = content.hubMarkdown() + JSON.stringify(HUB) + JSON.stringify(content.HUB_AREAS);
  assertEquals(/comparisons\/(?:benchmarks|enterprise-recovery)/.test(text), false);
  assert(text.includes('/netscript/next/benchmarks/'));
});

Deno.test('the tools for agents are the ones of the reference', () => {
  const text = pages.get('/reference/mcp/')!.markdownTwin!.content;
  assert(text.includes(`the ${content.AGENTS.toolCount} tools`));
  for (const tool of content.AGENTS.tools) assert(text.includes(tool), tool);
});

Deno.test('the figure gives each name a row of 24 px and room in its box', () => {
  assertEquals(figure.places.size, packages.length);
  assertEquals(figure.columns.flat().length, packages.length);
  for (const column of figure.columns) {
    const rows = column.map((id) => figure.places.get(id)!.y);
    for (const [i, y] of rows.entries()) {
      if (i) assert(y - rows[i - 1] >= ROW, column[i]);
      assert(y >= ROW / 2 && y <= figure.height - ROW / 2);
    }
  }
  for (const { x, y, r } of figure.bodies.values()) {
    assert(x - r > 0 && x + r < FIGURE_WIDTH && y - r > 0 && y + r < figure.height);
  }
  assertThrows(
    () => layOutSystem([{ name: 'Services', packages: ['service'] }]),
    Error,
    'which has no packages',
  );
  assertThrows(
    () =>
      layOutSystem([...HUB.groups.map(({ name }) => ({ name, packages: [] })), {
        name: 'Other',
        packages: [],
      }]),
    Error,
    'no place for the group Other',
  );
});

type Point = readonly [x: number, y: number];
const other = (id: string) => [
  ...new Set(
    [...hub.packages.get(id)!.uses, ...hub.usedBy(id)].map(hub.groupOf)
      .filter((group) => group !== hub.groupOf(id)),
  ),
];

/** The free part of a trunk. Within 4 px of a body all of its trunks are one root. */
function trunkBetween(from: string, to: string): readonly Point[] {
  const [a, b] = [figure.bodies.get(from)!, figure.bodies.get(to)!];
  const [line] = trunkLine(figure, from, to);
  return Array.from({ length: 121 }, (_, i): Point => {
    const [x, y] = line(i / 120);
    return [x, y];
  }).filter(([x, y]) =>
    Math.hypot(x - a.x, y - a.y) > a.r + 4 && Math.hypot(x - b.x, y - b.y) > b.r + 4
  );
}

function cross(p: readonly Point[], q: readonly Point[]): boolean {
  const turn = (a: Point, b: Point, c: Point) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return p.some((b, i) =>
    i > 0 && q.some((d, j) => {
      if (!j) return false;
      const [a, c] = [p[i - 1], q[j - 1]];
      return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
    })
  );
}

Deno.test('for no package do two trunks cross, and none comes near another body', () => {
  const drawn = new Map<string, readonly Point[]>();
  for (const { id, uses } of packages) {
    const own = hub.groupOf(id);
    const trunks = other(id).map((group) => {
      const key = [own, group].toSorted().join('|');
      if (!drawn.has(key)) drawn.set(key, trunkBetween(own, group));
      const count = [...uses, ...hub.usedBy(id)].filter((id) => hub.groupOf(id) === group).length;
      return { group, count, points: drawn.get(key)! };
    });
    for (const [i, { group, count, points }] of trunks.entries()) {
      for (const next of trunks.slice(i + 1)) {
        assertEquals(cross(points, next.points), false, `${id}: ${group} and ${next.group}`);
      }
      for (const [name, { x, y, r }] of figure.bodies) {
        if (name === own || name === group) continue;
        const away = Math.min(...points.map(([a, b]) => Math.hypot(a - x, b - y)));
        const space = away - r - trunkHalf(count);
        assert(space >= 13, `${id}: the trunk to ${group} is ${space.toFixed(1)} px from ${name}`);
      }
    }
  }
});

Deno.test('every outline is a short path of curves', () => {
  let size = 0;
  for (const { id } of packages) {
    for (const path of [armPath(figure, id, false), standingArmPath(figure, id)]) {
      assert(/^m[-\d. acl]+z$/.test(path), path.slice(0, 60));
      assert(/[ac]/.test(path));
      assertEquals(/\d\.\d\d/.test(path), false, 'one decimal is enough');
    }
    size += armPath(figure, id, false).length;
    for (const group of other(id)) {
      assert(/^m[-\d. acl]+z$/.test(trunkPath(figure, hub.groupOf(id), group, 3)));
    }
  }
  assert(size < 16_000, `the arms have ${size} characters`);
});

Deno.test('a suggested search has a result, and a package is found by its name', () => {
  checkHub(index);
  for (const query of SUGGESTIONS) {
    const { hits, active } = ask(query);
    assertGreater(hits.length, 0, query);
    assert(active, query);
  }
  for (
    const [query, id] of [
      ['saga', 'plugin-sagas-core'],
      ['sagas', 'plugin-sagas'],
      ['drizzle', 'database-drizzle'],
      ['fresh ui', 'fresh-ui'],
      ['@netscript/kv', 'kv'],
    ]
  ) {
    const state = ask(query);
    assertEquals(state.focus, id, query);
    assertEquals(firstOf(state).package?.id, id, query);
    assertEquals(hub.shownGroups(state)[0].kind, 'Reference');
  }
});

Deno.test('the search moves the figure, and the figure keeps the search', () => {
  const found = ask('saga');
  assertEquals(hub.matchesOf(found), ['plugin-sagas', 'plugin-sagas-core']);
  const looked = hub.reduce(found, { type: 'look', id: 'telemetry' });
  assertEquals([looked.query, looked.active, looked.focus, looked.home], [
    'saga',
    found.active,
    'telemetry',
    'plugin-sagas-core',
  ]);
  assertEquals(hub.reduce(looked, { type: 'reset' }).focus, 'plugin-sagas-core');
  assertEquals(ask('terraform', looked).focus, 'service');
  const second = hub.shownGroups(found)[0].rows.find(({ package: node }) =>
    node?.id === 'plugin-sagas'
  )!;
  const selected = hub.reduce(looked, { type: 'select', url: second.hit.url });
  assertEquals([selected.focus, selected.home], ['plugin-sagas', 'plugin-sagas']);
  // More text results for the same words leave the selected row alone.
  assertEquals(answer(selected).active, second.hit.url);
  assertEquals(hub.reduce(found, { type: 'back' }), hub.rest());
});

Deno.test('a kind that has no result any more falls back to all of them', () => {
  const tutorials = hub.reduce(ask('saga'), { type: 'kind', kind: 'Tutorials' });
  assertEquals(hub.shownGroups(tutorials).map(({ kind }) => kind), ['Tutorials']);
  assertEquals(hub.countsOf(tutorials).All, ask('saga').hits.length);
  const queries = [...SUGGESTIONS, 'directory-ldap', 'sms', 'service'];
  const [some, none] = [true, false].map((wanted) =>
    queries.filter((query) => hub.countsOf(ask(query)).Tutorials > 0 === wanted)
  );
  assert(some.length > 0 && none.length > 0);
  for (const query of some) assertEquals(ask(query, tutorials).kind, 'Tutorials', query);
  for (const query of none) assertEquals(ask(query, tutorials).kind, 'All', query);
});

Deno.test('an area shows its pages and its packages', () => {
  for (const { id } of HUB.areas) {
    const state = answer(hub.reduce(hub.rest(), { type: 'open area', area: id }));
    const counts = hub.countsOf(state);
    assertGreater(counts.All, 0, id);
    assertEquals(counts.All, KINDS.reduce((sum, kind) => sum + counts[kind], 0));
    const own = packages.filter(({ area }) => area === id).map(({ id }) => id);
    assertEquals(hub.matchesOf(state).toSorted(), own.toSorted());
    assert(own.includes(state.focus), id);
    assertEquals(state.active, undefined);
    // The kinds follow their own order while nothing is searched.
    const order = hub.shownGroups(state).map(({ kind }) => KINDS.indexOf(kind));
    assertEquals(order, order.toSorted());
  }
  const chosen = hub.reduce(hub.rest(), { type: 'look', id: 'plugin-triggers' });
  const area = answer(hub.reduce(chosen, { type: 'open area', area: 'durable-workflows' }));
  assertEquals([area.focus, area.home], ['plugin-triggers', 'plugin-triggers']);
  const query = ask('retry', area);
  assert(query.hits.every(({ url }) => hub.isInArea('durable-workflows', hub.pathOf(url))));
  const emptied = answer(hub.reduce(query, { type: 'back' }));
  assertEquals([emptied.query, emptied.area], ['', 'durable-workflows']);
  assertEquals(hub.reduce(emptied, { type: 'back' }), hub.rest());
});

Deno.test('the address keeps the view', () => {
  const looked = hub.reduce(ask('saga'), { type: 'look', id: 'telemetry' });
  const area = answer(hub.reduce(hub.rest(), { type: 'open area', area: 'durable-workflows' }));
  const alone = hub.reduce(hub.rest(), { type: 'look', id: 'kv' });
  for (const state of [hub.rest(), ask('saga'), looked, area, ask('retry', area), alone]) {
    const restored = hub.reduce(hub.rest(), {
      type: 'restore',
      state: hub.read(hub.write(state)),
    });
    const again = restored.query || restored.area ? answer(restored) : restored;
    assertEquals(
      [again.query, again.area, again.focus, hub.write(again)],
      [state.query, state.area, state.focus, hub.write(state)],
    );
  }
  assertEquals(hub.write(hub.rest()), '');
  assertEquals(hub.write(looked), '?q=saga&package=telemetry');
  assertEquals(hub.write(hub.read('?area=nowhere&package=nothing')), '');
});

Deno.test('a group hides more than one row or none', () => {
  assertEquals([3, 4, 5].map((count) => rowsShown(count, true)), [3, 4, 3]);
  assertEquals([2, 3, 4].map((count) => rowsShown(count, false)), [2, 3, 2]);
  assertEquals([3, 4].map((count) => rowsShown(count, true, true)), [3, 2]);
  assertEquals([2, 3].map((count) => rowsShown(count, false, true)), [2, 1]);
});

Deno.test('the page for agents holds what the hub holds', () => {
  const text = content.hubMarkdown();
  assert(text.startsWith('# NetScript Documentation\n'));
  for (const { id, line } of packages) {
    assert(text.includes(`@netscript/${id}`) && text.includes(line));
  }
  for (const [path] of content.namedPages()) {
    assert(text.includes(`https://example.com/netscript/next${path})`), path);
  }
  assertEquals(/undefined|\]\(\/|deprecated|experimental/i.test(text), false);
});

Deno.test('the hub finds every page but itself', () => {
  const paths = (hits: readonly Hit[]) => new Set(hits.map(({ url }) => hub.pathOf(url)));
  assert(paths(index).has(HUB_PATH));
  assertEquals(paths(hub.within(index)).has(HUB_PATH), false);
  assertEquals(paths(hub.within(index)).size, paths(index).size - 1);
});
