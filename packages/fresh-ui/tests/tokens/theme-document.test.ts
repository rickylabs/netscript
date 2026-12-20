import { assertEquals, assertThrows } from '@std/assert';
import {
  buildTheme,
  formatThemeCode,
  listThemeDocuments,
  parseThemeDocument,
  readThemeFragment,
  readThemeJson,
  THEME_JSON_LIMIT,
  THEME_SETTINGS,
  ThemeCodeError,
  themeDocumentSchema,
  themePreviewFragment,
  writeThemeJson,
} from '../../theme.ts';
import { TOKEN_PRESETS } from '../../token-config.ts';

Deno.test('every shipped theme and setting round trips through JSON, code and local preview', () => {
  const themes = listThemeDocuments();
  assertEquals(themes.map((t) => t.theme), TOKEN_PRESETS.map((p) => p.id));
  for (const doc of themes) {
    assertEquals(buildTheme(doc.theme), doc);
    for (const { name, values } of THEME_SETTINGS) {
      for (const value of values ?? ['#1AC0fe']) {
        const edited = buildTheme(doc, { [name]: value });
        assertEquals(buildTheme(formatThemeCode(edited)), edited);
        assertEquals(readThemeJson(writeThemeJson(edited)), edited);
        assertEquals(readThemeFragment(themePreviewFragment(edited)), edited);
      }
    }
    assertEquals(doc.settings, {});
  }
  const schema = JSON.parse(JSON.stringify(themeDocumentSchema()));
  assertEquals(schema.properties.theme.enum, themes.map((t) => t.theme));
  assertEquals(
    Object.keys(schema.properties.settings.properties),
    THEME_SETTINGS.map((r) => r.name),
  );
});

Deno.test('settings override the base, with stable ordering and canonical defaults', () => {
  const doc = buildTheme('ns2_tonal.icons-sharp.gray-hue-0.tint-high', {
    icons: 'lucide',
    tint: 'medium',
    primary: '0F7A5A',
    gray: 'hue-359',
  });
  assertEquals(doc, {
    version: 2,
    theme: 'tonal',
    settings: { primary: '#0f7a5a', gray: 'hue-359' },
  });
  assertEquals(writeThemeJson(doc), JSON.stringify(doc, null, 2) + '\n');
});

Deno.test('invalid documents and patches fail before any edits can hide a bad value', () => {
  const base = buildTheme('studio-cloud');
  for (
    const value of [
      null,
      0,
      [],
      new Date(),
      {},
      { ...base, version: '2' },
      { ...base, version: 3 },
      { ...base, theme: 'cloud' },
      { ...base, extra: true },
      { theme: 'tonal', version: 2 },
      ...[
        null,
        [],
        'blue',
        { icons: undefined },
        { gray: 'hue-360' },
        { body: 'instrument-serif' },
        { heading: 12 },
        { primary: '#fff' },
        { primary: 'aaa000.icons-sharp' },
        { unknown: 'yes' },
        JSON.parse('{"__proto__": "bad"}'),
      ].map((settings) => ({ ...base, settings })),
    ]
  ) {
    assertThrows(() => parseThemeDocument(value), ThemeCodeError);
    assertThrows(() => buildTheme(value, { primary: '#ffffff' }), ThemeCodeError);
  }
  for (const patch of [0, null, [], { icons: false }, { extra: 'abc' }, { gray: 'no' }]) {
    assertThrows(() => buildTheme(base, patch), ThemeCodeError);
  }
  assertThrows(() => readThemeJson('{'), ThemeCodeError);
  assertThrows(
    () => readThemeJson(' '.repeat(THEME_JSON_LIMIT) + writeThemeJson(base)),
    ThemeCodeError,
  );
  assertThrows(() => readThemeFragment('#theme=%zz'), ThemeCodeError);
});
