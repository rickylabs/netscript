import { assert, assertEquals, assertStrictEquals, assertThrows } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import {
  type BuiltInIconName,
  defineIconSet,
  Icon,
  ICON_PATHS,
  ICON_SETS,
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
    names.filter((name) => set.glyphs[name] !== ICON_PATHS[name]).length;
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
