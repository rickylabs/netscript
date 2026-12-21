import { assertEquals, assertThrows } from '@std/assert';
import { ICON_SETS } from '../../mod.ts';
import {
  formatThemeCode,
  parseThemeCode,
  TEXT_FONT_IDS,
  THEME_CODE_MAX_LENGTH,
  THEME_FONT_IDS,
  THEME_SETTINGS,
  ThemeCodeError,
  TOKEN_PRESETS,
} from '../../token-config.ts';

Deno.test('a theme code reads and writes without a difference, for every theme and every value', () => {
  for (const { id } of TOKEN_PRESETS) {
    assertEquals(parseThemeCode(`ns2_${id}`), { theme: id, settings: {} });
    for (const { name, values, initial } of THEME_SETTINGS) {
      for (const value of values ?? ['0f7a5a', '000000']) {
        const code = `ns2_${id}.${name}-${value}`;
        const choice = parseThemeCode(code);
        assertEquals(formatThemeCode(choice), value === initial ? `ns2_${id}` : code);
      }
    }
  }
  assertEquals(
    parseThemeCode(
      'ns2_studio-cloud.primary-0f7a5a.primary-dark-93c5fd.gray-sand.tint-high.ground-tinted.sidebar-dark.topbar-brand.scheme-dark.errors-magenta.body-figtree.heading-newsreader.label-font-space-mono.number-font-geist-mono.corners-sharp.card-corners-large.button-corners-round.field-corners-small.density-airy.shadows-offset.borders-thick.lines-ink.icons-sharp',
    ),
    {
      theme: 'studio-cloud',
      settings: {
        primary: '#0f7a5a',
        'primary-dark': '#93c5fd',
        gray: 'sand',
        tint: 'high',
        ground: 'tinted',
        sidebar: 'dark',
        topbar: 'brand',
        scheme: 'dark',
        errors: 'magenta',
        body: 'figtree',
        heading: 'newsreader',
        'label-font': 'space-mono',
        'number-font': 'geist-mono',
        corners: 'sharp',
        'card-corners': 'large',
        'button-corners': 'round',
        'field-corners': 'small',
        density: 'airy',
        shadows: 'offset',
        borders: 'thick',
        lines: 'ink',
        icons: 'sharp',
      },
    },
  );
  for (const hue of ['hue-0', 'hue-7', 'hue-180', 'hue-359']) {
    const code = `ns2_studio-utility.gray-${hue}`;
    assertEquals(parseThemeCode(code), { theme: 'studio-utility', settings: { gray: hue } });
    assertEquals(formatThemeCode(parseThemeCode(code)), code);
  }
});

Deno.test('equal choices give equal codes', () => {
  const code = 'ns2_tonal.primary-1d4ed8.icons-minimal';
  assertEquals(formatThemeCode(parseThemeCode('ns2_tonal.icons-minimal.primary-1d4ed8')), code);
  assertEquals(
    formatThemeCode({ theme: 'tonal', settings: { icons: 'minimal', primary: '#1D4ED8' } }),
    code,
  );
  assertEquals(formatThemeCode({ theme: 'tonal', settings: { icons: 'lucide' } }), 'ns2_tonal');
  assertEquals(formatThemeCode({ theme: 'tonal', settings: { tint: 'medium' } }), 'ns2_tonal');
  assertEquals(parseThemeCode('ns2_tonal.tint-medium'), { theme: 'tonal', settings: {} });
  assertEquals(formatThemeCode({ theme: 'tonal', settings: { scheme: 'device' } }), 'ns2_tonal');
  assertEquals(parseThemeCode('ns2_tonal.scheme-device'), { theme: 'tonal', settings: {} });

  const full =
    'ns2_studio-utility.primary-c2500a.primary-dark-f59e0b.gray-sand.tint-high.ground-tinted.sidebar-dark.topbar-brand.scheme-dark.errors-magenta.body-figtree.heading-newsreader.label-font-space-mono.number-font-geist-mono.corners-sharp.card-corners-large.button-corners-round.field-corners-small.density-dense.shadows-block.borders-thick.lines-ink.icons-sharp';
  assertEquals(
    formatThemeCode(
      parseThemeCode(
        'ns2_studio-utility.icons-sharp.lines-ink.borders-thick.shadows-block.density-dense.field-corners-small.button-corners-round.card-corners-large.corners-sharp.number-font-geist-mono.label-font-space-mono.heading-newsreader.body-figtree.errors-magenta.scheme-dark.topbar-brand.sidebar-dark.ground-tinted.tint-high.gray-sand.primary-dark-f59e0b.primary-c2500a',
      ),
    ),
    full,
  );
  assertEquals(
    THEME_SETTINGS.map(({ name }) => name),
    [
      'primary',
      'primary-dark',
      'gray',
      'tint',
      'ground',
      'sidebar',
      'topbar',
      'scheme',
      'errors',
      'body',
      'heading',
      'label-font',
      'number-font',
      'corners',
      'card-corners',
      'button-corners',
      'field-corners',
      'density',
      'shadows',
      'borders',
      'lines',
      'icons',
      ...[
        'marks',
        'axis',
        'grid',
        'readout',
        'curve',
        'highlight',
        'time',
        'trend',
        'share',
        'goal',
        'hours',
        'days',
        'cohort',
        'funnel',
        'ranking',
        'spread',
        'compare',
        'rows',
      ].map((key) => 'chart-' + key),
      'buttons',
      'fields',
      'checks',
      'switches',
      'choices',
      'tabs',
      'badges',
      'menus',
      'dialogs',
      'messages',
      'paging',
      'meters',
      'steps',
      'dates',
      'avatars',
      'empty',
      'focus',
    ],
  );
});

Deno.test('a code that cannot be read names the part and what it can be', () => {
  for (
    const [code, message] of [
      ['studio-cloud', 'starts with ns2_'],
      ['ns2_', 'starts with ns2_'],
      ['ns2_studio-cloud.', 'starts with ns2_'],
      ['ns2_Studio-Cloud', 'small letters'],
      ['ns2_studio-cloud.primary-"; echo', 'small letters'],
      ['ns2_studio-cloud\n', 'small letters'],
      ['ns2_studio-sky', 'no theme "studio-sky". Themes: ns-one, '],
      ['ns2_studio-cloud.unknown-large', 'no setting "unknown-large". Settings: primary, '],
      [
        'ns2_studio-cloud.corners-pill',
        '"pill" is not a value of "corners". It takes one of sharp, small, medium, large, round.',
      ],
      [
        'ns2_studio-cloud.card-corners-pill',
        '"pill" is not a value of "card-corners". It takes one of sharp, small, medium, large, round.',
      ],
      [
        'ns2_studio-cloud.button-corners-pill',
        '"pill" is not a value of "button-corners". It takes one of sharp, small, medium, large, round.',
      ],
      [
        'ns2_studio-cloud.field-corners-pill',
        '"pill" is not a value of "field-corners". It takes one of sharp, small, medium, large, round.',
      ],
      [
        'ns2_studio-cloud.density-tight',
        '"tight" is not a value of "density". It takes one of dense, compact, comfortable, chunky, airy.',
      ],
      [
        'ns2_studio-cloud.shadows-hard',
        '"hard" is not a value of "shadows". It takes one of none, menus, soft, float, deep, offset, block.',
      ],
      [
        'ns2_studio-cloud.borders-heavy',
        '"heavy" is not a value of "borders". It takes one of thin, medium, thick.',
      ],
      [
        'ns2_studio-cloud.lines-bold',
        '"bold" is not a value of "lines". It takes one of quiet, clear, ink.',
      ],
      ['ns2_studio-cloud.corners', '"corners" has no value. It takes one of sharp, '],
      ['ns2_studio-cloud.card-corners', '"card-corners" has no value. It takes one of sharp, '],
      ['ns2_studio-cloud.corners-small.corners-large', '"corners" is in the code twice'],
      ['ns2_studio-cloud.primary', '"primary" has no value. It takes a color with six hex digits'],
      ['ns2_studio-cloud.primary-red', '"red" is not a value of "primary". It takes a color'],
      ['ns2_studio-cloud.primary-dark-fff', '"fff" is not a value of "primary-dark"'],
      [
        'ns2_studio-cloud.gray-blue',
        '"blue" is not a value of "gray". It takes one of neutral, slate, zinc, stone, sand, mauve, olive, mist, rose, or hue-0 to hue-359.',
      ],
      ['ns2_studio-cloud.gray-hue-360', '"hue-360" is not a value of "gray". It takes one of '],
      ['ns2_studio-cloud.gray-hue-007', '"hue-007" is not a value of "gray". It takes one of '],
      ['ns2_studio-cloud.gray-hue--1', '"hue--1" is not a value of "gray". It takes one of '],
      ['ns2_studio-cloud.gray-hue-', '"hue-" is not a value of "gray". It takes one of '],
      ['ns2_studio-cloud.gray', '"gray" has no value. It takes one of neutral, '],
      [
        'ns2_studio-cloud.tint-strong',
        '"strong" is not a value of "tint". It takes one of low, medium, high.',
      ],
      [
        'ns2_studio-cloud.ground-dark',
        '"dark" is not a value of "ground". It takes one of white, soft, tinted, paper, deep.',
      ],
      [
        'ns2_studio-cloud.sidebar-glass',
        '"glass" is not a value of "sidebar". It takes one of page, light, dark, brand.',
      ],
      [
        'ns2_studio-cloud.topbar-glass',
        '"glass" is not a value of "topbar". It takes one of page, light, dark, brand.',
      ],
      [
        'ns2_studio-cloud.scheme-auto',
        '"auto" is not a value of "scheme". It takes one of device, light, dark.',
      ],
      [
        'ns2_studio-cloud.errors-red',
        '"red" is not a value of "errors". It takes one of orange, crimson, magenta.',
      ],
      [
        'ns2_studio-cloud.sidebar',
        '"sidebar" has no value. It takes one of page, light, dark, brand.',
      ],
      [
        'ns2_studio-cloud.body-comic-sans',
        `"comic-sans" is not a value of "body". It takes one of ${TEXT_FONT_IDS.join(', ')}.`,
      ],
      [
        'ns2_studio-cloud.heading-unknown',
        `"unknown" is not a value of "heading". It takes one of ${THEME_FONT_IDS.join(', ')}.`,
      ],
      [
        'ns2_studio-cloud.label-font-bad',
        `"bad" is not a value of "label-font". It takes one of ${THEME_FONT_IDS.join(', ')}.`,
      ],
      [
        'ns2_studio-cloud.number-font-bad',
        `"bad" is not a value of "number-font". It takes one of ${THEME_FONT_IDS.join(', ')}.`,
      ],
      ['ns2_studio-cloud.body', '"body" has no value. It takes one of '],
      ['ns2_studio-cloud.label-font', '"label-font" has no value. It takes one of '],
      ['ns2_studio-cloud.body-inter.body-figtree', '"body" is in the code twice'],
      ['ns2_studio-cloud.icons-round', 'It takes one of lucide, sharp, geometric, minimal.'],
      ['ns2_studio-cloud.icons-sharp.icons-minimal', '"icons" is in the code twice'],
      [`ns2_${'x'.repeat(THEME_CODE_MAX_LENGTH)}`, 'at most 1200 characters'],
    ]
  ) assertThrows(() => parseThemeCode(code), ThemeCodeError, message);

  assertThrows(
    () => formatThemeCode({ theme: 'tonal', settings: { primary: 'rebeccapurple' } }),
    ThemeCodeError,
    'is not a value of "primary"',
  );
  const settings = { primary: '#0f7a5a', radius: 'soft' };
  assertThrows(() => formatThemeCode({ theme: 'tonal', settings }), ThemeCodeError, '"radius"');
});

Deno.test('a value cannot bring another setting into a code', () => {
  for (const gray of ['sand.ground-soft', 'hue-100.tint-high', '#sand', 'hue-360', '']) {
    assertThrows(
      () => formatThemeCode({ theme: 'studio-cloud', settings: { gray } }),
      ThemeCodeError,
      `"${gray}" is not a value of "gray"`,
    );
  }
  assertThrows(
    () => formatThemeCode({ theme: 'studio-cloud.gray-sand', settings: {} }),
    ThemeCodeError,
    'There is no theme "studio-cloud.gray-sand"',
  );
});

Deno.test('the icon sets of a theme code are the built-in sets', () => {
  assertEquals(
    THEME_SETTINGS.find(({ name }) => name === 'icons')?.values?.toSorted(),
    Object.keys(ICON_SETS).toSorted(),
  );
});
