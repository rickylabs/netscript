import { assert, assertEquals, assertNotEquals } from '@std/assert';
import { THEME_SETTINGS } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import {
  findSettings,
  INITIAL_VALUES,
  type Look,
  type PartName,
  record,
  redo,
  shuffle,
  startHistory,
  switchTheme,
  undo,
  withSetting,
} from './builder-state.ts';

const utility: Look = { theme: 'studio-utility', settings: {} };
const cloud: Look = { theme: 'studio-cloud', settings: {} };
const COLORS: Readonly<Record<string, string>> = {
  'studio-utility': '#111111',
  'studio-cloud': '#0a6ed1',
  'studio-signal': '#c8f04b',
};
const themeValue = (theme: string, name: string): string | undefined =>
  name === 'icons' ? undefined : COLORS[theme] + (name === 'primary' ? '' : 'dark');
const CHOICES = {
  themes: Object.keys(COLORS),
  colors: ['#2563eb', '#dc2626', '#16a34a'],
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

Deno.test('another theme keeps own settings, and a lock keeps the value of the theme before', () => {
  const own = withSetting(withSetting(utility, 'primary', '#2563eb'), 'icons', 'sharp');
  assertEquals(switchTheme(own, 'studio-cloud', new Set(), themeValue).settings, own.settings);
  assertEquals(switchTheme(cloud, 'studio-signal', new Set(), themeValue).settings, {});
  assertEquals(switchTheme(cloud, 'studio-signal', new Set(['primary', 'icons']), themeValue), {
    theme: 'studio-signal',
    settings: { primary: '#0a6ed1' },
  });
  assertEquals(
    switchTheme(cloud, 'studio-signal', new Set(['primary-dark']), themeValue).settings,
    { 'primary-dark': '#0a6ed1dark' },
  );
  // The color for dark mode follows from an own brand color, so there is nothing to keep.
  assertEquals(
    switchTheme(own, 'studio-cloud', new Set(['primary-dark']), themeValue).settings,
    own.settings,
  );
});

Deno.test('shuffle changes the look each time and leaves locked parts alone', () => {
  const start = withSetting(withSetting(cloud, 'primary', '#2563eb'), 'icons', 'sharp');
  const parts: PartName[] = ['theme', 'primary', 'primary-dark', 'icons'];
  for (let mask = 0; mask < 2 ** parts.length; mask++) {
    const locks = new Set(parts.filter((_, index) => mask & (1 << index)));
    const random = numbers(mask + 1);
    let look = start;
    for (let round = 0; round < 25; round++) {
      const next = shuffle(look, locks, CHOICES, themeValue, random);
      if (locks.has('theme')) assertEquals(next.theme, look.theme);
      else assertNotEquals(next.theme, look.theme);
      if (locks.has('primary')) assertEquals(next.settings.primary, look.settings.primary);
      if (locks.has('icons')) assertEquals(next.settings.icons, look.settings.icons);
      else assertNotEquals(next.settings.icons ?? 'lucide', look.settings.icons ?? 'lucide');
      if (locks.size === parts.length) assertEquals(next, look);
      look = next;
    }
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
  assert(!findSettings('zebra', entries).size);
});
