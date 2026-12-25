import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  FONT_CATALOG,
  TEXT_FONT_IDS,
} from '../../../../packages/fresh-ui/src/tokens/theme/font-catalog.ts';
import { THEME_SETTINGS } from '../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { type ComponentCatalog, ICON_LIBRARIES } from '../catalog.ts';
import { assertBuilderCoverage } from '../check.ts';
import { FONT_PAIRS, FONT_SETTINGS } from '../font-choices.ts';
import { presetChoices } from '../generate.ts';
import { partOf, PARTS } from './edit/parts.ts';
import { isFont, valuesOf } from './edit/values.ts';
import { CLI, FRONT_FONTS, PAGE, type PageFacts } from './facts.ts';
import { colorName, pageFacts } from './facts-build.ts';
import { groupOf, GROUPS } from './groups.ts';
import { findRows, ROWS } from './list/rows.ts';
import { morphNames } from './morph-build.ts';
import { withRelease } from './page.ts';

const catalog: ComponentCatalog = {
  inputHash: 'current',
  componentCssSources: [],
  styleCssSources: {},
  components: [],
  presets: await presetChoices(),
};
const facts = pageFacts(catalog, CLI.stable);
const rows = Object.values(ROWS).flat();
const names = THEME_SETTINGS.map(({ name }): string => name);

Deno.test('the page knows every theme, and the check misses a theme or a picture', () => {
  const html = (data: PageFacts) =>
    `<script type="application/json" id="${PAGE.facts}">${JSON.stringify(data)}</script>`;
  const pictures = facts.themes.flatMap(({ id }) =>
    ['light', 'dark'].flatMap((
      scheme,
    ) => [`${id}-${scheme}-desktop.webp`, `${id}-${scheme}-phone.webp`])
  );
  assertBuilderCoverage(catalog, html(facts), new Set(pictures));
  assertEquals(new Set(facts.themes.map(({ name }) => name)).size, facts.themes.length);
  const [first, ...others] = facts.themes;
  assertThrows(
    () => assertBuilderCoverage(catalog, html({ ...facts, themes: others }), new Set(pictures)),
    Error,
    `missing presets: ${first.id}`,
  );
  assertThrows(
    () => assertBuilderCoverage(catalog, html(facts), new Set(pictures.slice(1))),
    Error,
    `no picture ${pictures[0]}`,
  );
  assertThrows(() => assertBuilderCoverage(catalog, '', new Set(pictures)), Error, 'no facts');
});

Deno.test('every setting of a theme code has one row in its group', () => {
  // The contrast and the pair of fonts are rows without a setting of their own.
  assertEquals(rows.map(({ id }) => id).sort(), [...names, 'contrast', 'pair'].sort());
  for (const { id } of GROUPS) {
    for (const row of ROWS[id]) if (names.includes(row.id)) assertEquals(groupOf(row.id), id);
  }
});

Deno.test('a row that opens in the app has a part there with every value of the setting', () => {
  for (const { id } of rows.filter(({ inApp }) => inApp)) {
    assert(partOf(id), `${id} has no part`);
    const { values } = THEME_SETTINGS.find(({ name }) => name === id)!;
    assertEquals(valuesOf(id).filter(Boolean), [...values!], id);
  }
  // Every other setting of a part has values for its tab too.
  for (const { settings } of PARTS) {
    for (const name of settings) {
      assert(names.includes(name), `${name} is not a setting`);
      const { values } = THEME_SETTINGS.find((setting) => setting.name === name)!;
      const offered = valuesOf(name).filter(Boolean);
      assert(offered.length > 1, name);
      for (const value of offered) if (values) assert(values.includes(value), `${name} ${value}`);
    }
  }
});

Deno.test('fonts of the front, the pairs and the window are fonts that a theme code takes', () => {
  const ids = FONT_CATALOG.map(({ id }) => id);
  for (const { id, fonts } of facts.themes) {
    for (const name of FONT_SETTINGS) {
      assert((name === 'body' ? TEXT_FONT_IDS : ids).includes(fonts[name]), `${id} ${name}`);
    }
  }
  for (const pair of FONT_PAIRS) {
    assert(pair.body && TEXT_FONT_IDS.includes(pair.body) && pair.heading, JSON.stringify(pair));
    for (const id of Object.values(pair)) assert(ids.includes(id), id);
  }
  assertEquals(new Set(FONT_PAIRS.map((pair) => JSON.stringify(pair))).size, FONT_PAIRS.length);
  for (const id of FRONT_FONTS) assert(ids.includes(id), id);
  for (const name of FONT_SETTINGS.filter(isFont)) {
    for (const id of valuesOf(name).filter(Boolean)) assert(ids.includes(id), `${name} ${id}`);
  }
  assertEquals(valuesOf('icons'), [...ICON_LIBRARIES]);
});

Deno.test('a command of a preview release starts the CLI of this release', () => {
  const html = withRelease(`${CLI.preview} init, ${CLI.preview} ui:apply`, '1.2.0-rc.1');
  const started = html.match(/@netscript\/cli\S*/g);
  assertEquals(started, ['@netscript/cli@1.2.0-rc.1', '@netscript/cli@1.2.0-rc.1']);
  assertEquals(withRelease(CLI.stable, '1.2.0'), CLI.stable);
});

Deno.test('a search finds rows by title, by other words and by their values', () => {
  const found = (text: string) =>
    findRows(text, () => '').flatMap(({ rows }) => rows.map(({ id }) => id));
  for (const { id, title } of rows) assertEquals(found(title)[0], id, title);
  assert(found('heatmap').includes('chart-hours'));
  assert(found('Grey').includes('gray'));
  assert(found('typeface').length > 3);
  assertEquals(found('round corners button')[0], 'button-corners');
  assertEquals(found('nothing like this'), []);
  assertEquals(found('  '), []);
});

Deno.test('the name of a color comes from the color', () => {
  const cases = {
    '#0b5fff': 'Blue',
    '#16a34a': 'Green',
    '#dc2626': 'Tomato',
    '#ffd400': 'Yellow',
    '#7c3aed': 'Violet',
    '#111111': 'Ink',
    '#888888': 'Gray',
    '#ffffff': 'White',
  };
  for (const [color, name] of Object.entries(cases)) assertEquals(colorName(color), name, color);
});

Deno.test('a token moves to its next value only as a color or a length of its own', () => {
  const looks = [
    { size: '4px', paint: 'oklch(50% 0.1 200)', same: '4px', rule: '1px solid red', unread: '1px' },
    { size: '0', paint: '#ffffff', same: '4px', rule: '2px solid red', unread: '2px' },
  ];
  const css = ['size', 'paint', 'same', 'rule'].map((name) => `.x { y: var(--ns-${name}) }`).join(
    '',
  );
  assertEquals(morphNames(looks, css), { lengths: ['--ns-size'], colors: ['--ns-paint'] });
  // The browser leaves out a token that the last or the next look does not have.
  assertEquals(morphNames([...looks, { paint: '#000000' }], css).lengths, ['--ns-size']);
  assertEquals(morphNames([...looks, { size: '#000000' }], css).lengths, []);
});
