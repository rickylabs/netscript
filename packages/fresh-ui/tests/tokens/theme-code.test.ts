import { assertEquals, assertThrows } from '@std/assert';
import { ICON_SETS } from '../../mod.ts';
import {
  formatThemeCode,
  parseThemeCode,
  THEME_CODE_MAX_LENGTH,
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
  assertEquals(parseThemeCode('ns2_studio-cloud.primary-0f7a5a.primary-dark-93c5fd.icons-sharp'), {
    theme: 'studio-cloud',
    settings: { primary: '#0f7a5a', 'primary-dark': '#93c5fd', icons: 'sharp' },
  });
});

Deno.test('equal choices give equal codes', () => {
  const code = 'ns2_tonal.primary-1d4ed8.icons-minimal';
  assertEquals(formatThemeCode(parseThemeCode('ns2_tonal.icons-minimal.primary-1d4ed8')), code);
  assertEquals(
    formatThemeCode({ theme: 'tonal', settings: { icons: 'minimal', primary: '#1D4ED8' } }),
    code,
  );
  assertEquals(formatThemeCode({ theme: 'tonal', settings: { icons: 'lucide' } }), 'ns2_tonal');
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
      ['ns2_studio-cloud.corners-large', 'no setting "corners-large". Settings: primary, '],
      ['ns2_studio-cloud.primary', '"primary" has no value. It takes a color with six hex digits'],
      ['ns2_studio-cloud.primary-red', '"red" is not a value of "primary". It takes a color'],
      ['ns2_studio-cloud.primary-dark-fff', '"fff" is not a value of "primary-dark"'],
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

Deno.test('the icon sets of a theme code are the built-in sets', () => {
  assertEquals(
    THEME_SETTINGS.find(({ name }) => name === 'icons')?.values?.toSorted(),
    Object.keys(ICON_SETS).toSorted(),
  );
});
