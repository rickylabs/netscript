import { assert, assertEquals, assertNotEquals } from '@std/assert';
import { FORM_NAMES } from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import { CHART_RULES } from '../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { THEME_SETTINGS } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { findSettings } from './builder-search.ts';
import { shuffle } from './builder-shuffle.ts';
import {
  changeSetting,
  INITIAL_VALUES,
  type Look,
  type PartName,
  record,
  redo,
  startHistory,
  switchTheme,
  undo,
  withFonts,
  withSetting,
} from './builder-state.ts';
import {
  FONT_PAIRS,
  FONT_SETTINGS,
  fontInUse,
  type FontSettingName,
  sameFonts,
} from './font-choices.ts';
import { SHAPE_SETTINGS } from './shape-choices.ts';

const utility: Look = { theme: 'studio-utility', settings: {} };
const cloud: Look = { theme: 'studio-cloud', settings: {} };
const COLORS: Readonly<Record<string, string>> = {
  'studio-utility': '#111111',
  'studio-cloud': '#0a6ed1',
  'studio-signal': '#c8f04b',
};
/** The value that a setting shows: the one of the theme, or a dark color made from an own one. */
const OF_THEME: Readonly<Record<string, string>> = {
  gray: 'slate',
  tint: 'high',
  ground: 'soft',
  body: 'figtree',
  heading: 'manrope',
  'label-font': 'figtree',
  'number-font': 'figtree',
  sidebar: 'page',
  topbar: 'page',
  errors: 'red',
  scheme: 'device',
  corners: 'large',
  'card-corners': 'large',
  'button-corners': 'round',
  'field-corners': 'medium',
  density: 'comfortable',
  shadows: 'float',
  borders: 'thin',
  lines: 'quiet',
};
const shown = (look: Look) => (name: string): string | undefined =>
  name === 'icons' || name.startsWith('chart-') || FORM_NAMES.some((key) => key === name)
    ? undefined
    : name in OF_THEME
    ? look.settings[name as keyof Look['settings']] ??
      (name.endsWith('-corners') ? look.settings.corners : undefined) ?? OF_THEME[name]
    : (look.settings.primary ?? COLORS[look.theme]) + (name === 'primary' ? '' : 'dark');
const CHOICES = {
  themes: Object.keys(COLORS),
  colors: ['#2563eb', '#dc2626', '#16a34a'],
  grays: ['neutral', 'sand', 'mist'],
  tints: ['low', 'medium', 'high'],
  grounds: ['white', 'soft', 'paper'],
  areas: ['light', 'dark', 'brand'],
  fonts: FONT_PAIRS,
  corners: ['sharp', 'medium', 'round'],
  densities: ['dense', 'airy'],
  shadows: ['none', 'soft', 'offset'],
  borders: ['thin', 'thick'],
  lines: ['quiet', 'ink'],
  icons: ['lucide', 'sharp', 'geometric'],
};
/** The same numbers in each run. */
const numbers = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

Deno.test('a setting with the value of every theme is not an own setting', () => {
  // The page cannot load the table of settings at its start, so the two must agree.
  for (const { name, initial } of THEME_SETTINGS) assertEquals(INITIAL_VALUES[name], initial);
  const sharp = withSetting(cloud, 'icons', 'sharp');
  assertEquals(sharp, { theme: 'studio-cloud', settings: { icons: 'sharp' } });
  assertEquals(withSetting(sharp, 'icons', 'lucide'), cloud);
  assertEquals(withSetting(sharp, 'icons', ''), cloud);
  assertEquals(cloud.settings, {});
});

Deno.test('undo and redo go through every change, and a new change ends redo', () => {
  const blue = withSetting(cloud, 'primary', '#2563eb');
  let history = record(record(startHistory(utility), cloud), blue);
  history = undo(history);
  assertEquals(history.look, cloud);
  history = undo(history);
  assertEquals(history.look, utility);
  assertEquals(undo(history), history);
  history = redo(redo(history));
  assertEquals(history.look, blue);
  assertEquals(redo(history), history);
  history = record(undo(history), withSetting(cloud, 'icons', 'sharp'));
  assertEquals(history.future, []);
  // The same look again is not a step.
  assertEquals(record(history, { ...history.look }).past.length, history.past.length);
});

Deno.test('the values of one drag are one step', () => {
  const color = (value: string): Look => withSetting(cloud, 'primary', value);
  let history = startHistory(cloud);
  for (const value of ['#111111', '#222222', '#333333']) {
    history = record(history, color(value), 'primary');
  }
  // Letting go sends the last value once more.
  history = record(history, color('#333333'));
  assertEquals(history.past, [cloud]);
  history = record(history, color('#444444'), 'primary');
  assertEquals(undo(history).look, color('#333333'));
  assertEquals(undo(undo(history)).look, cloud);
});

Deno.test('the history has a limit', () => {
  let history = startHistory(utility);
  for (let step = 0; step < 150; step++) {
    history = record(history, withSetting(utility, 'primary', `#${step}`));
  }
  assertEquals(history.past.length, 100);
  assertEquals(history.past[0].settings.primary, '#49');
});

Deno.test('another theme keeps own settings, and a lock keeps the value that shows now', () => {
  const own = withSetting(withSetting(utility, 'primary', '#2563eb'), 'icons', 'sharp');
  const into = (look: Look, theme: string, ...locks: PartName[]) =>
    switchTheme(look, theme, new Set(locks), shown(look)).settings;
  assertEquals(into(own, 'studio-cloud'), own.settings);
  assertEquals(into(cloud, 'studio-signal'), {});
  assertEquals(into(cloud, 'studio-signal', 'primary', 'icons'), { primary: '#0a6ed1' });
  assertEquals(into(cloud, 'studio-signal', 'primary-dark'), { 'primary-dark': '#0a6ed1dark' });
  // Each theme can make another dark color from the same brand color.
  assertEquals(into(own, 'studio-cloud', 'primary-dark'), {
    ...own.settings,
    'primary-dark': '#2563ebdark',
  });
});

Deno.test('a locked gray takes its tint along, and a locked tint alone writes nothing', () => {
  const into = (look: Look, ...locks: PartName[]) =>
    switchTheme(look, 'studio-signal', new Set(locks), shown(look)).settings;
  assertEquals(into(cloud, 'gray'), { gray: 'slate', tint: 'high' });
  // The row shows Medium, and with a lock it still does in the other theme.
  assertEquals(into(cloud, 'tint'), {});
  assertEquals(into(cloud, 'gray', 'tint'), { gray: 'slate' });
  assertEquals(into(cloud, 'ground'), { ground: 'soft' });
  // With an own gray the tint is what the reader sees in its row.
  const sand = withSetting(cloud, 'gray', 'sand');
  assertEquals(into(sand, 'gray'), { gray: 'sand' });
  assertEquals(into(withSetting(sand, 'tint', 'low'), 'gray'), { gray: 'sand', tint: 'low' });
});

Deno.test('a place follows the text font where the theme has one font for both', () => {
  const ofTheme = (name: FontSettingName): string => OF_THEME[name];
  const inter = { body: 'inter' };
  assertEquals(fontInUse('label-font', {}, ofTheme), 'figtree');
  assertEquals(fontInUse('label-font', inter, ofTheme), 'inter');
  assertEquals(fontInUse('heading', inter, ofTheme), 'manrope');
  assertEquals(fontInUse('label-font', { ...inter, 'label-font': 'lora' }, ofTheme), 'lora');
});

Deno.test('shuffle changes unlocked charts and keeps the start mode and locked chart settings', () => {
  const look: Look = {
    ...cloud,
    settings: { scheme: 'dark', 'chart-time': 'bars', 'chart-marks': 'ticks' },
  };
  const next = shuffle(
    look,
    new Set(['chart-time']),
    { ...CHOICES, charts: CHART_RULES },
    shown(look),
    () => 0,
  );
  assertEquals(next.settings.scheme, 'dark');
  assertEquals(next.settings['chart-time'], 'bars');
  assertEquals(next.settings['chart-marks'], 'solid');
});

Deno.test('shuffle gives a tint only to a gray with a color', () => {
  const random = numbers(7);
  let look = cloud;
  const seen = { gray: 0, tint: 0, ground: 0 };
  for (let round = 0; round < 300; round++) {
    look = shuffle(look, new Set(), CHOICES, shown(look), random);
    const { gray, tint, ground } = look.settings;
    if (tint) assert(gray && gray !== 'neutral', `${gray} ${tint}`);
    for (const [name, value] of Object.entries({ gray, tint, ground })) {
      if (value) seen[name as 'gray']++;
    }
  }
  // Most results keep what the theme was designed with, so the themes stay recognizable.
  assert(seen.gray > 80 && seen.gray < 160, `${seen.gray}`);
  assert(seen.ground > 60 && seen.ground < 130, `${seen.ground}`);
  assert(seen.tint > 12, `${seen.tint}`);
});

Deno.test('shuffle colors the sidebar and the top bar in some results and never the start mode', () => {
  const random = numbers(5);
  let look: Look = { ...cloud, settings: { errors: 'crimson', scheme: 'dark' } };
  let [sidebars, topbars] = [0, 0];
  for (let round = 0; round < 300; round++) {
    look = shuffle(look, new Set(), CHOICES, shown(look), random);
    if (look.settings.sidebar) sidebars++;
    if (look.settings.topbar) {
      topbars++;
      const { sidebar, topbar } = look.settings;
      assertEquals(sidebar ?? topbar, topbar);
    }
    // An error color was chosen for one brand color. The next one can be too close to it.
    assertEquals(look.settings.errors, undefined);
    assertEquals(look.settings.scheme, 'dark');
  }
  assert(sidebars > 60 && sidebars < 120, `${sidebars}`);
  assert(topbars > 25 && topbars < 65, `${topbars}`);
});

Deno.test('another brand color leaves a locked color for dark mode alone', () => {
  const change = (look: Look, value: string, ...locks: PartName[]) =>
    changeSetting(look, 'primary', value, new Set(locks), shown(look)).settings;
  assertEquals(change(cloud, '#2563eb'), { primary: '#2563eb' });
  assertEquals(change(cloud, '#2563eb', 'primary-dark'), {
    primary: '#2563eb',
    'primary-dark': '#0a6ed1dark',
  });
  const both = { ...cloud, settings: { primary: '#111111', 'primary-dark': '#eeeeee' } };
  assertEquals(change(both, '', 'primary-dark'), { 'primary-dark': '#eeeeee' });
});

Deno.test('each corner lock survives changing, resetting and shuffling Corners with the theme locked', () => {
  const parts = ['card-corners', 'button-corners', 'field-corners'] as const;
  for (const part of parts) {
    const locks = new Set<PartName>(['theme', part]);
    const edit = (look: Look, value: string) =>
      changeSetting(look, 'corners', value, locks, shown(look));
    const sharp = edit(cloud, 'sharp');
    assertEquals(sharp.settings, { corners: 'sharp', [part]: OF_THEME[part] });
    assertEquals(edit(sharp, 'small').settings[part], OF_THEME[part]);
    const small = withSetting(cloud, 'corners', 'small');
    assertEquals(edit(small, '').settings, { [part]: 'small' });
    assertEquals(edit(cloud, ''), cloud);
    const next = shuffle(cloud, locks, CHOICES, shown(cloud), () => 0);
    assertEquals(next.settings.corners, 'sharp');
    assertEquals(next.settings[part], OF_THEME[part]);
  }
});

const SAME_RULE = ['topbar', 'errors', ...SHAPE_SETTINGS, ...FORM_NAMES] as const;

Deno.test('shuffle changes the look each time and leaves locked parts alone', () => {
  const start = withSetting(withSetting(cloud, 'primary', '#2563eb'), 'icons', 'sharp');
  const parts: PartName[] = [
    'theme',
    'primary',
    'primary-dark',
    'gray',
    'tint',
    'ground',
    'body',
    'heading',
    'label-font',
    'number-font',
    'icons',
    'sidebar',
  ];
  for (let mask = 0; mask < 2 ** parts.length; mask++) {
    const locks = new Set(parts.filter((_, index) => mask & (1 << index)));
    const all = locks.size === parts.length;
    // Each of these follows the same rule, so one lock for all keeps the number of runs low.
    if (locks.has('sidebar')) { for (const name of SAME_RULE) locks.add(name); }
    const random = numbers(mask + 1);
    let look = start;
    for (let round = 0; round < 12; round++) {
      const next = shuffle(look, locks, CHOICES, shown(look), random);
      if (locks.has('theme')) assertEquals(next.theme, look.theme);
      else assertNotEquals(next.theme, look.theme);
      if (locks.has('primary')) assertEquals(next.settings.primary, look.settings.primary);
      if (locks.has('primary-dark')) {
        const before = look.settings['primary-dark'] ?? shown(look)('primary-dark');
        assertEquals(next.settings['primary-dark'] ?? shown(next)('primary-dark'), before);
      }
      for (
        const name of ['gray', 'ground', 'sidebar', ...SAME_RULE, ...FONT_SETTINGS] as const
      ) {
        if (!locks.has(name)) continue;
        const before = look.settings[name] ?? shown(look)(name);
        assertEquals(next.settings[name] ?? shown(next)(name), before);
      }
      if (locks.has('tint')) assertEquals(next.settings.tint, look.settings.tint);
      if (locks.has('icons')) assertEquals(next.settings.icons, look.settings.icons);
      else assertNotEquals(next.settings.icons ?? 'lucide', look.settings.icons ?? 'lucide');
      if (all) assertEquals(next, look);
      look = next;
    }
  }
});

Deno.test('shuffle can change the strength of a locked gray, if that is not locked too', () => {
  const sand = withSetting(cloud, 'gray', 'sand');
  const locks = new Set<PartName>([
    'theme',
    'primary',
    'primary-dark',
    'gray',
    'ground',
    'sidebar',
    'topbar',
    ...FONT_SETTINGS,
    ...SHAPE_SETTINGS,
    ...FORM_NAMES,
    'icons',
  ]);
  const random = numbers(3);
  const tints = new Set(
    Array.from({ length: 40 }, () => shuffle(sand, locks, CHOICES, shown(sand), random))
      .map(({ settings }) => JSON.stringify(settings)),
  );
  assertEquals([...tints].sort(), [
    '{"gray":"sand","tint":"high"}',
    '{"gray":"sand","tint":"low"}',
    '{"gray":"sand"}',
  ]);
});

Deno.test('a pair sets every font, and shuffle takes only pairs or the fonts of the theme', () => {
  const tech = FONT_PAIRS.find((pair) => pair['number-font'])!;
  const plain = FONT_PAIRS.find((pair) => !pair['number-font'] && !pair['label-font'])!;
  const both = withFonts(withFonts(cloud, tech), plain);
  assert(sameFonts(both.settings, plain));
  assertEquals(both.settings, { body: plain.body, heading: plain.heading });
  assertEquals(withFonts(both, {}), cloud);

  const random = numbers(11);
  let look = cloud;
  let own = 0;
  for (let round = 0; round < 300; round++) {
    look = shuffle(look, new Set(), CHOICES, shown(look), random);
    const pair = FONT_PAIRS.some((fonts) => sameFonts(fonts, look.settings));
    assert(pair || sameFonts(look.settings, {}), JSON.stringify(look.settings));
    if (pair) own++;
  }
  assert(own > 60 && own < 150, `${own}`);
});

Deno.test('shuffle changes the shape of some looks, and corners of one part only for buttons', () => {
  const random = numbers(5);
  const counts: Record<string, number> = {};
  let look = cloud;
  for (let round = 0; round < 400; round++) {
    look = shuffle(look, new Set(), CHOICES, shown(look), random);
    for (const name of SHAPE_SETTINGS) {
      if (look.settings[name]) counts[name] = (counts[name] ?? 0) + 1;
    }
  }
  assertEquals(
    Object.keys(counts).sort(),
    ['borders', 'button-corners', 'corners', 'density', 'lines', 'shadows'],
  );
  for (const [name, count] of Object.entries(counts)) {
    assert(count > 20 && count < 200, `${name} ${count}`);
  }
});

Deno.test('search finds settings and values by the beginning of a word', () => {
  const entries = [
    { name: 'primary', words: 'Brand color', values: [{ value: '#00f', words: 'Blue' }] },
    { name: 'theme', words: 'Theme', values: [{ value: 'cloud', words: 'Studio Cloud Blue' }] },
    { name: 'radius', words: 'Corners', values: [{ value: '999px', words: 'Pill' }] },
  ];
  assertEquals([...findSettings('', entries)], []);
  assertEquals([...findSettings('  ', entries)], []);
  assertEquals([...findSettings('corner', entries)], [['radius', 'all']]);
  assertEquals([...findSettings('pill', entries)], [['radius', new Set(['999px'])]]);
  assertEquals([...findSettings('BLUE', entries)], [
    ['primary', new Set(['#00f'])],
    ['theme', new Set(['cloud'])],
  ]);
  // Both spellings, accents and the name of the setting together with a value.
  assertEquals([...findSettings('colour blue', entries)], [['primary', new Set(['#00f'])]]);
  assertEquals([...findSettings('cörners', entries)], [['radius', 'all']]);
  // Letters inside a word do not count: "oud" is not a way to look for Cloud.
  assertEquals([...findSettings('oud', entries)], []);
  // "Sans serif" is one name, so "serif" does not find it.
  const fonts = [{
    name: 'body',
    words: 'Text font',
    values: [{ value: 'inter', words: 'Inter Sans serif' }, { value: 'lora', words: 'Lora Serif' }],
  }];
  assertEquals([...findSettings('serif', fonts)], [['body', new Set(['lora'])]]);
  assertEquals([...findSettings('sans-serif', fonts)], [['body', new Set(['inter'])]]);
  assert(!findSettings('zebra', entries).size);
});
