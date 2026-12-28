import { assert, assertEquals, assertStrictEquals, assertThrows } from '@std/assert';
import { h, hydrate, render as renderDom } from 'preact';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import {
  flushPreactTicks,
  installMinimalDom,
  type MinimalElement,
} from './_fixtures/minimal-dom.ts';
import {
  type BuiltInIconName,
  defineIconSet,
  Icon,
  ICON_PATHS,
  ICON_SETS,
  type IconGlyph,
  type IconName,
  IconProvider,
  type IconSet,
  useIconSet,
} from '../primitives.tsx';

// Applications widen IconName through declaration merging on the published module.
declare module '../primitives.tsx' {
  interface IconNameRegistry {
    'test-brand-mark': true;
  }
}

const brandSet = defineIconSet({
  id: 'test-brand',
  viewBox: '0 0 16 16',
  strokeLinecap: 'butt',
  strokeLinejoin: 'bevel',
  glyphs: {
    'test-brand-mark': ['M2 2h12v12H2Z', 'M5 8h6'],
    check: { paths: ['M3 8l3 3 7-7'], strokeLinecap: 'square' },
    plus: { paths: ['M7 2h2v12H7Z', 'M2 7h12v2H2Z'], filled: true, fillRule: 'evenodd' },
  },
});

function attributeValues(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'g'))].map((match) => match[1]);
}

function pathData(html: string): string[] {
  return [...html.matchAll(/<path [^>]*\bd="([^"]*)"/g)].map((match) => match[1]);
}

Deno.test('Icon paths keep the token stroke width in screen pixels at every size', () => {
  for (const size of [14, 16, 20, 24, '1em']) {
    const html = render(<Icon name='file-text' size={size} />);
    const paths = html.match(/<path /g) ?? [];
    assertEquals(paths.length, ICON_PATHS['file-text'].length);
    assertEquals(
      attributeValues(html, 'vector-effect'),
      paths.map(() => 'non-scaling-stroke'),
      `every glyph path at size ${size} must use a non-scaling stroke`,
    );
    assertEquals(attributeValues(html, 'stroke-width'), ['var(--ns-icon-stroke-width, 2)']);
  }
});

Deno.test('Icon keeps the root/glyph anatomy and the decorative-vs-img rule', () => {
  const decorative = render(<Icon name='check' />);
  assert(decorative.includes('data-part="root"') && decorative.includes('data-scope="icon"'));
  assert(decorative.includes('aria-hidden="true"'));
  assert(!decorative.includes('role='));
  assertEquals(attributeValues(decorative, 'data-part'), ['root', 'glyph']);

  for (
    const props of [
      { title: 'Done' },
      { 'aria-label': 'Done' },
      { 'aria-labelledby': 'done-label' },
    ]
  ) {
    const named = render(<Icon name='check' iconSet={brandSet} {...props} />);
    assert(named.includes('role="img"'), JSON.stringify(props));
    assert(!named.includes('aria-hidden'), JSON.stringify(props));
  }
});

Deno.test('Icon renders the default Lucide set without a provider', () => {
  const html = render(<Icon name='check' />);
  assertEquals(pathData(html), [...ICON_PATHS.check]);
  assertEquals(attributeValues(html, 'viewBox'), ['0 0 24 24']);
  assertEquals(attributeValues(html, 'stroke-linecap'), ['round']);
  assertEquals(attributeValues(html, 'stroke-linejoin'), ['round']);
});

Deno.test('IconProvider switches glyphs, grid and stroke defaults for descendants', () => {
  const html = render(
    <IconProvider iconSet={brandSet}>
      <span>
        <Icon name='test-brand-mark' size={16} />
      </span>
    </IconProvider>,
  );
  assertEquals(pathData(html), ['M2 2h12v12H2Z', 'M5 8h6']);
  assertEquals(attributeValues(html, 'viewBox'), ['0 0 16 16']);
  assertEquals(attributeValues(html, 'stroke-linecap'), ['butt']);
  assertEquals(attributeValues(html, 'stroke-linejoin'), ['bevel']);
});

Deno.test('Icon iconSet prop overrides the provider, and nested providers win', () => {
  const html = render(
    <IconProvider iconSet={brandSet}>
      <Icon name='menu' iconSet={ICON_SETS.minimal} />
      <IconProvider iconSet={ICON_SETS.sharp}>
        <Icon name='menu' />
      </IconProvider>
    </IconProvider>,
  );
  const [minimal, sharp] = html.split('</svg>');
  assertEquals(pathData(minimal), [...(ICON_SETS.minimal.glyphs.menu as readonly string[])]);
  assertEquals(pathData(sharp), [...ICON_PATHS.menu]);
  assertEquals(attributeValues(sharp, 'stroke-linecap'), ['square']);
  assertEquals(attributeValues(sharp, 'stroke-linejoin'), ['miter']);
});

Deno.test('Icon applies per-glyph overrides and paints filled glyphs without a stroke', () => {
  const check = render(<Icon name='check' iconSet={brandSet} />);
  assertEquals(attributeValues(check, 'stroke-linecap'), ['square']);
  assertEquals(attributeValues(check, 'stroke-linejoin'), ['bevel']);

  const plus = render(<Icon name='plus' iconSet={brandSet} />);
  const paths = plus.match(/<path [^>]*>/g) ?? [];
  assertEquals(paths.length, 2);
  for (const path of paths) {
    assert(path.includes('fill="currentColor"'), path);
    assert(path.includes('stroke="none"'), path);
    assert(path.includes('fill-rule="evenodd"'), path);
  }
});

Deno.test('Icon falls back to Lucide for names a custom set does not define', () => {
  const html = render(<Icon name='search' iconSet={brandSet} />);
  assertEquals(pathData(html), [...ICON_PATHS.search]);
  assertEquals(attributeValues(html, 'viewBox'), ['0 0 24 24']);
  assertEquals(attributeValues(html, 'stroke-linecap'), ['round']);
});

Deno.test('useIconSet returns the nearest provided set', () => {
  let seen: IconSet | undefined;
  function Probe() {
    seen = useIconSet();
    return null;
  }
  render(<Probe />);
  assertStrictEquals(seen, ICON_SETS.lucide);
  render(
    <IconProvider iconSet={ICON_SETS.geometric}>
      <Probe />
    </IconProvider>,
  );
  assertStrictEquals(seen, ICON_SETS.geometric);
});

Deno.test('built-in icon sets cover every built-in name with distinct styles', () => {
  const names = Object.keys(ICON_PATHS) as BuiltInIconName[];
  assertEquals(Object.keys(ICON_SETS), ['lucide', 'minimal', 'geometric', 'sharp']);
  for (const [id, set] of Object.entries(ICON_SETS)) {
    assertStrictEquals(set.id, id);
    assertStrictEquals(set.viewBox, '0 0 24 24');
    assert(Object.isFrozen(set) && Object.isFrozen(set.glyphs), `${id} must be immutable`);
    // Built-in sets skip runtime validation to keep it out of render-only bundles; prove each one
    // passes it unchanged.
    assertEquals(defineIconSet(set), set);
    for (const name of names) {
      assert(set.glyphs[name] !== undefined, `${id} must define ${name}`);
      const html = render(<Icon name={name} iconSet={set} />);
      assert(pathData(html).length > 0, `${id}/${name} must render glyph paths`);
    }
  }
  assertEquals(
    Object.values(ICON_SETS).map((set) => [set.strokeLinecap, set.strokeLinejoin]),
    [['round', 'round'], ['round', 'round'], ['butt', 'miter'], ['square', 'miter']],
  );
  const changed = (set: IconSet<BuiltInIconName>) =>
    names.filter((name) => JSON.stringify(set.glyphs[name]) !== JSON.stringify(ICON_PATHS[name]))
      .length;
  assert(changed(ICON_SETS.minimal) >= 10, 'minimal must simplify a curated subset');
  assert(changed(ICON_SETS.geometric) >= 10, 'geometric must rebuild a curated subset');
  assertStrictEquals(changed(ICON_SETS.lucide), 0);
  assertStrictEquals(changed(ICON_SETS.sharp), 0);
});

Deno.test('defineIconSet rejects malformed definitions', () => {
  assertThrows(() => defineIconSet({ id: ' ', viewBox: '0 0 24 24', glyphs: {} }), TypeError);
  for (const viewBox of ['0 0 24', '0 0 0 24', '0 0 24 -1', 'a b c d']) {
    assertThrows(() => defineIconSet({ id: 'bad', viewBox, glyphs: {} }), TypeError, 'viewBox');
  }
  assertThrows(
    () => defineIconSet({ id: 'bad', viewBox: '0 0 24 24', glyphs: { a: [] } }),
    TypeError,
    'non-empty path',
  );
  assertThrows(
    () =>
      defineIconSet({
        id: 'bad',
        viewBox: '0 0 24 24',
        glyphs: { a: { paths: ['M0 0h1'], viewBox: '0 0 0 0' } },
      }),
    TypeError,
    'viewBox',
  );
});

Deno.test('defineIconSet accepts only SVG number syntax in a viewBox', () => {
  // `Number()` accepts every one of these; the SVG number grammar accepts none of them.
  for (
    const viewBox of [
      '0x10 0 24 24',
      '0 0 0x18 24',
      '0b1 0 24 24',
      '0o7 0 24 24',
      'Infinity 0 24 24',
      '0 0 Infinity 24',
      '-Infinity 0 24 24',
      'NaN 0 24 24',
      '0 0 24 1e999',
      '0 0 24 24px',
      '0 0 24 1_000',
      '0 0 24 +',
      '0 0 24 .',
      '0 0 24 1e',
      '0,,0,24,24',
      ',0 0 24 24',
      '0 0 24 24,',
    ]
  ) {
    assertThrows(
      () => defineIconSet({ id: 'bad', viewBox, glyphs: {} }),
      TypeError,
      'viewBox',
      `viewBox "${viewBox}" must be rejected`,
    );
    assertThrows(
      () =>
        defineIconSet({
          id: 'bad',
          viewBox: '0 0 24 24',
          glyphs: { a: { paths: ['M0 0h1'], viewBox } },
        }),
      TypeError,
      'viewBox',
      `glyph viewBox "${viewBox}" must be rejected`,
    );
  }
  for (
    const viewBox of [
      '0 0 24 24',
      ' -2.5,+1.5 1e1 .5e+2 ',
      '0,0,16,16',
      '0, 0, 16, 16',
      '1. 2. 3. 4.',
      '0\t0\n32\r32',
      '-0 -0 1E2 2e-1',
    ]
  ) {
    assertEquals(defineIconSet({ id: 'ok', viewBox, glyphs: {} }).viewBox, viewBox);
  }
});

Deno.test('defineIconSet freezes a deep copy that caller mutation cannot change', () => {
  const plain = ['M2 2h12', 'M2 8h12'];
  const definitionPaths = ['M3 8l3 3 7-7'];
  const definition = { paths: definitionPaths, strokeLinecap: 'square' as const };
  const glyphs: Record<string, string[] | typeof definition> = { menu: plain, check: definition };
  const set = defineIconSet({ id: 'mutable-source', viewBox: '0 0 16 16', glyphs });
  const before = render(<Icon name='menu' iconSet={set} />) +
    render(<Icon name='check' iconSet={set} />);

  // Every level of the registered set is frozen and detached from the caller's objects.
  const menu = set.glyphs.menu as readonly string[];
  const check = set.glyphs.check as { readonly paths: readonly string[] };
  assert(Object.isFrozen(set) && Object.isFrozen(set.glyphs));
  assert(Object.isFrozen(menu) && Object.isFrozen(check) && Object.isFrozen(check.paths));
  assert(menu !== plain && check !== definition && check.paths !== definitionPaths);
  assertThrows(() => (menu as string[]).push('M0 0h1'), TypeError);
  assertThrows(() => ((check.paths as string[])[0] = 'M0 0h1'), TypeError);

  // Mutating the caller's arrays and objects after registration changes nothing.
  plain.push('M2 14h12');
  plain[0] = 'M0 0h16';
  definitionPaths.splice(0, 1, 'M0 0 16 16');
  definition.strokeLinecap = 'butt' as 'square';
  glyphs.menu = ['M1 1h1'];
  delete glyphs.check;
  const after = render(<Icon name='menu' iconSet={set} />) +
    render(<Icon name='check' iconSet={set} />);
  assertStrictEquals(after, before);
  assertEquals(pathData(after), ['M2 2h12', 'M2 8h12', 'M3 8l3 3 7-7']);
  assert(after.includes('stroke-linecap="square"'));

  // Built-in sets are detached from the exported ICON_PATHS arrays as well.
  assert(ICON_SETS.lucide.glyphs.check !== ICON_PATHS.check);
  assert(Object.isFrozen(ICON_SETS.geometric.glyphs.info));
});

Deno.test('a filled glyph gives each path its own color and keeps currentColor for the others', () => {
  const fills = ['var(--side)', undefined, undefined];
  const set = defineIconSet({
    id: 'surfaces',
    viewBox: '0 0 32 32',
    glyphs: { check: { paths: ['M0 8V24', 'M8 0H24', 'M0 0H8'], fills, filled: true } },
  });
  fills[1] = 'red';
  const html = render(<Icon name='check' iconSet={set} />);
  assertEquals(attributeValues(html, 'fill'), [
    'none',
    'var(--side)',
    'currentColor',
    'currentColor',
  ]);
  assert(Object.isFrozen((set.glyphs.check as { readonly fills: readonly string[] }).fills));
  // A surface can reach over the grid of the glyph.
  assertEquals(attributeValues(html, 'overflow'), ['visible']);
  assertEquals(attributeValues(render(<Icon name='check' />), 'overflow'), []);
});

Deno.test('defineIconSet rejects fills that are not one color for each path', () => {
  for (
    const fills of [
      'red',
      ['red'],
      ['red', 'red', 'red'],
      ['red', ''],
      ['red', ' '],
      ['red', 1],
      ['red', null],
      ['red', 'url(https://example.com/a.svg#a)'],
      ['red', 'URL (#a)'],
    ]
  ) {
    const check = { paths: ['M0 8V24', 'M8 0H24'], filled: true, fills } as unknown as IconGlyph;
    assertThrows(
      () => defineIconSet({ id: 'surfaces', viewBox: '0 0 32 32', glyphs: { check } }),
      TypeError,
      'Icon "check" in set "surfaces" must define one CSS color or undefined for each path.',
      JSON.stringify(fills),
    );
  }
});

Deno.test('dot glyphs paint a visible dot in every butt-capped built-in set', () => {
  // A zero-length `h.01`/`v.01` subpath only paints with a round or square cap.
  const zeroLengthDot = /^M[\d.\s-]+[hv]\.01$/;
  for (const set of Object.values(ICON_SETS)) {
    for (const [name, glyph] of Object.entries(set.glyphs)) {
      const definition = Array.isArray(glyph) ? { paths: glyph as readonly string[] } : glyph as {
        paths: readonly string[];
        strokeLinecap?: string;
      };
      const cap = (definition as { strokeLinecap?: string }).strokeLinecap ?? set.strokeLinecap;
      if (cap !== 'butt') continue;
      for (const path of definition.paths) {
        assert(
          !zeroLengthDot.test(path),
          `${set.id}/${name} paints no dot under butt caps: ${path}`,
        );
      }
    }
  }
  // The geometric info dot is an explicit closed square centred on the Lucide dot position.
  const info = render(<Icon name='info' iconSet={ICON_SETS.geometric} />);
  assert(info.includes('stroke-linecap="butt"'));
  assertEquals(pathData(info), [
    'M12 16v-4',
    'M11.75 7.75h.5v.5h-.5Z',
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
  ]);
  for (const name of ['alert-triangle', 'circle-alert', 'shield-alert'] as const) {
    assert(
      pathData(render(<Icon name={name} iconSet={ICON_SETS.geometric} />)).some((d) =>
        /^M11\.75 \d+\.75h\.5v\.5h-\.5Z$/.test(d)
      ),
      `geometric ${name} must draw its dot as a square`,
    );
  }
  // Round- and square-capped sets keep the Lucide dot, which their caps paint.
  assert(pathData(render(<Icon name='info' />)).includes('M12 8h.01'));
});

Deno.test('an island that provides its own icon set keeps it across SSR and hydration', async () => {
  // The documented pattern: the island takes the set as a serializable prop and provides it itself.
  function Toolbar({ iconSet }: { iconSet?: IconSet }) {
    const icon = <Icon name='test-brand-mark' title='Brand' />;
    return iconSet ? <IconProvider iconSet={iconSet}>{icon}</IconProvider> : icon;
  }
  const brandPaths = ['M2 2h12v12H2Z', 'M5 8h6'];
  // Fresh serializes island props as JSON; the hydrated island never sees server-side context.
  const islandProps: { iconSet?: IconSet } = JSON.parse(JSON.stringify({ iconSet: brandSet }));
  const serverPage = (props: { iconSet?: IconSet }) =>
    render(
      <IconProvider iconSet={brandSet}>
        <Toolbar {...props} />
      </IconProvider>,
    );

  // SSR: the page-level provider reaches the island markup either way.
  assertEquals(pathData(serverPage(islandProps)), brandPaths);
  assertEquals(pathData(serverPage({})), brandPaths);

  const dom = installMinimalDom();
  try {
    const glyphs = () =>
      dom.container.querySelectorAll((element: MinimalElement) => element.localName === 'path')
        .map((element) => element.getAttribute('d'));
    const root = () =>
      dom.container.querySelector((element: MinimalElement) => element.localName === 'svg');

    // Hydration renders only the island, from its serialized props: its own provider still applies.
    hydrate(h(Toolbar, islandProps), dom.container as unknown as Element);
    await flushPreactTicks();
    assertEquals(glyphs(), brandPaths);
    assertEquals(root()?.getAttribute('viewBox'), '0 0 16 16');
    assertEquals(root()?.getAttribute('stroke-linecap'), 'butt');
    renderDom(null, dom.container as unknown as Element);

    // Negative control: relying on the page-level provider loses the set once hydrated.
    const contextOnly: { iconSet?: IconSet } = {};
    hydrate(h(Toolbar, contextOnly), dom.container as unknown as Element);
    await flushPreactTicks();
    assertEquals(glyphs(), []);
    assertEquals(root()?.getAttribute('viewBox'), '0 0 24 24');
    renderDom(null, dom.container as unknown as Element);
  } finally {
    dom.restore();
  }
});

Deno.test('IconName accepts augmented names and still rejects unknown names', () => {
  const name: IconName = 'test-brand-mark';
  const html = render(<Icon name={name} iconSet={brandSet} />);
  assertEquals(pathData(html), ['M2 2h12v12H2Z', 'M5 8h6']);
  // An augmented name without a glyph in the active or default set renders an empty root.
  const missing = render(<Icon name={name} />);
  assertEquals(pathData(missing), []);
  assert(missing.includes('data-scope="icon"'));
  // @ts-expect-error names outside IconNameRegistry stay rejected.
  render(<Icon name='not-registered' />);
});
