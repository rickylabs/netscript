import { assertEquals, assertNotEquals } from '@std/assert';
import { TOKEN_PRESETS } from '../../token-config.ts';
import { PRESET_CHARTS } from '../../src/tokens/domain/preset-charts.ts';

const presets = new URL('../../registry/theme/presets/', import.meta.url);

Deno.test('every theme has its own charts, and an app gets them with the theme', async () => {
  assertEquals(Object.keys(PRESET_CHARTS).sort(), TOKEN_PRESETS.map(({ id }) => id).sort());
  for (const { id, charts } of TOKEN_PRESETS) {
    const written = JSON.parse(await Deno.readTextFile(new URL(id + '.json', presets)));
    assertEquals(written.charts, charts, `${id}: run \`deno task tokens:build\``);
  }
});

Deno.test('the charts of every theme name the values of their axis', () => {
  for (const { id, charts } of TOKEN_PRESETS) assertNotEquals(charts?.axis, 'none', id);
});

Deno.test('the charts of two Studio themes never look the same', () => {
  const studio = TOKEN_PRESETS.filter(({ language }) => language === 'studio');
  const looks = studio.map(({ charts }) => JSON.stringify([charts?.marks, charts?.forms?.time]));
  assertEquals(new Set(looks).size, studio.length, looks.join(' '));
});
