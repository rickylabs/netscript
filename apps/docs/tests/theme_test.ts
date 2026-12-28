import { assertEquals, assertStringIncludes } from '@std/assert';
import { buildRegistryCss } from '@netscript/fresh-ui/css';
import { parseThemeDocument } from '@netscript/fresh-ui/theme';
import input from '../theme.json' with { type: 'json' };
Deno.test('the exported theme keeps medium controls and both schemes', () => {
  const theme = parseThemeDocument(input);
  assertEquals<unknown>(theme, input);
  const css = buildRegistryCss({
    theme,
    components: ['sidebar-shell', 'sheet', 'command-palette', 'button'],
  });
  for (
    const token of [
      '--ns-radius-control: 6px',
      "[data-scheme='dark']",
      '.ns-dashboard',
      '.ns-cmdk',
      "[aria-current='page']",
    ]
  ) assertStringIncludes(css, token);
});
