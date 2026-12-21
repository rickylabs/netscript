import { assert, assertEquals } from '@std/assert';
import {
  buildTheme,
  listThemeDocuments,
  THEME_BUILDER_URL,
  themePreviewFragment,
} from '@netscript/fresh-ui/theme';
import { createMcpServer } from '../mod.ts';

const server = createMcpServer({
  probe: { probe: () => Promise.resolve({ reachable: false, message: 'offline' }) },
  truncation: { maxItems: 1, maxStringLength: 10 },
});
const call = (name: string, args: unknown) =>
  server.handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  });

Deno.test('theme tools return every document and an intact preview even under small summary limits', async () => {
  const response = await call('list_themes', {});
  const themes = listThemeDocuments();
  assertEquals(response?.result?.structuredContent, { themes });
  for (const doc of themes) {
    const settings = { primary: '#0f7a5a', icons: 'sharp', buttons: 'lip', meters: 'ruler' };
    const document = buildTheme(doc, settings);
    const code = 'ns2_' + doc.theme + '.primary-0f7a5a.icons-sharp.buttons-lip.meters-ruler';
    for (const base of [doc, doc.theme, code]) {
      const reply = await call('build_theme', { base, settings });
      assertEquals(reply?.result?.structuredContent, {
        document,
        code,
        previewUrl: THEME_BUILDER_URL + themePreviewFragment(document),
      });
    }
  }
});

Deno.test('MCP rejects invalid versions, settings, unknown themes and arbitrary URLs', async () => {
  for (
    const input of [
      {},
      { base: 'tonal', extra: true },
      { base: 'https://example.org/secret.json' },
      { base: 'unknown' },
      { base: 'pixel', settings: { gray: 'hue-360' } },
      { base: 'bloom', settings: { primary: 123 } },
      { base: 'glass', settings: { other: 'value' } },
      { base: 'bloom', settings: { buttons: 'ruler' } },
      { base: { version: 1, theme: 'bloom', settings: {} } },
      {
        base: { version: 2, theme: 'bloom', settings: { primary: '123' } },
        settings: { primary: '#aabbcc' },
      },
    ]
  ) {
    const reply = await call('build_theme', input);
    assert(reply?.error?.code === -32602 || reply?.result?.isError === true);
  }
});
