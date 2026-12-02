import { assertEquals, assertMatch, assertThrows } from '@std/assert';
import {
  APP_TOKEN_FILES,
  buildTokens,
  GUEST_TOKEN_FILES,
  MCP_UI_STYLE_VARIABLE_KEYS,
  type McpUiHostStylesBundle,
  resolveMcpUiHostStyles,
  TOKEN_PRESETS,
} from '../../tokens.ts';

Deno.test('buildTokens emits deterministic guest-tokens.css and 76-key mcp-ui-styles.json across all presets and schemes', async () => {
  assertEquals(APP_TOKEN_FILES.length, 5);
  assertEquals(GUEST_TOKEN_FILES, ['guest-tokens.css', 'mcp-ui-styles.json']);
  assertEquals(MCP_UI_STYLE_VARIABLE_KEYS.length, 76);

  const catalog = await buildTokens();
  const guestCss = catalog.files['guest-tokens.css'];
  const mcpJsonRaw = catalog.files['mcp-ui-styles.json'];
  assertEquals(typeof guestCss, 'string');
  assertEquals(typeof mcpJsonRaw, 'string');

  // Standalone guest-tokens.css defines :root light + dark selectors with zero dangling var(--ns-*)
  assertMatch(guestCss, /:root \{/);
  assertMatch(guestCss, /\[data-scheme='dark'\],\n\[data-theme='dark'\] \{/);
  assertMatch(guestCss, /--ns-bg:/);
  assertMatch(guestCss, /--ns-fg:/);
  assertMatch(guestCss, /@supports \(color: oklch\(50% 0\.1 120\)\)/);
  assertEquals(guestCss.includes('var(--ns-'), false);

  // mcp-ui-styles.json covers all 24 shipped presets x both schemes x all 76 exact keys
  const bundle = JSON.parse(mcpJsonRaw) as McpUiHostStylesBundle;
  assertEquals(bundle.version, 1);
  assertEquals(bundle.defaultPreset, 'ns-one');
  assertEquals(Object.keys(bundle.presets).length, TOKEN_PRESETS.length);

  for (const preset of TOKEN_PRESETS) {
    for (const scheme of ['light', 'dark'] as const) {
      const vars = bundle.presets[preset.id]?.[scheme];
      assertEquals(vars !== undefined, true, `missing ${preset.id}/${scheme}`);
      assertEquals(Object.keys(vars!).length, 76, `${preset.id}/${scheme} key count`);
      for (const key of MCP_UI_STYLE_VARIABLE_KEYS) {
        const val = vars![key];
        assertEquals(typeof val, 'string', `missing ${key} in ${preset.id}/${scheme}`);
        assertEquals(val.trim().length > 0, true, `empty ${key} in ${preset.id}/${scheme}`);
        assertEquals(
          val.includes('var(--ns-'),
          false,
          `unresolved var(--ns-*) in ${preset.id}/${scheme} ${key}: ${val}`,
        );
      }
    }
  }

  // App build keeps 5 core files by default, and opts into guest files with guestTokens: true
  const appDefault = await buildTokens({ target: 'app' });
  assertEquals(Object.keys(appDefault.files).sort(), [...APP_TOKEN_FILES].sort());
  const appWithGuest = await buildTokens({ target: 'app', guestTokens: true });
  assertEquals(
    Object.keys(appWithGuest.files).sort(),
    [...APP_TOKEN_FILES, ...GUEST_TOKEN_FILES].sort(),
  );
  assertEquals(appWithGuest.files['guest-tokens.css'], catalog.files['guest-tokens.css']);
  assertEquals(appWithGuest.files['mcp-ui-styles.json'], catalog.files['mcp-ui-styles.json']);
});

Deno.test('resolveMcpUiHostStyles returns all 76 variables from bundled or custom DTCG builds and rejects unknown presets', async () => {
  const light = resolveMcpUiHostStyles('ns-one', 'light');
  const dark = resolveMcpUiHostStyles('ns-one', 'dark');
  assertEquals(light.theme, 'ns-one');
  assertEquals(light.colorScheme, 'light');
  assertEquals(Object.keys(light.variables).length, 76);
  assertEquals(Object.keys(dark.variables).length, 76);
  assertEquals(
    light.variables['--color-background-primary'] !== dark.variables['--color-background-primary'],
    true,
  );

  // Supports every shipped preset
  for (const preset of TOKEN_PRESETS) {
    const resolved = resolveMcpUiHostStyles(preset.id, 'dark');
    assertEquals(Object.keys(resolved.variables).length, 76);
  }

  // Accepts a custom buildTokens() bundle with app-level semantic override
  const customBuild = await buildTokens({
    preset: 'studio-utility',
    override: {
      semantic: {
        ring: { $type: 'color', $value: '{semantic.destructive}' },
      },
    },
  });
  const customBundle = JSON.parse(customBuild.files['mcp-ui-styles.json']) as McpUiHostStylesBundle;
  const customStyles = resolveMcpUiHostStyles('studio-utility', 'light', customBundle);
  const baseStyles = resolveMcpUiHostStyles('studio-utility', 'light');
  assertEquals(Object.keys(customStyles.variables).length, 76);
  assertEquals(
    customStyles.variables['--color-ring-primary'] !== baseStyles.variables['--color-ring-primary'],
    true,
  );

  // Rejects unknown preset or prototype keys fail-closed
  assertThrows(() => resolveMcpUiHostStyles('does-not-exist', 'light'), Error, 'Unknown');
  assertThrows(() => resolveMcpUiHostStyles('toString', 'light'), Error, 'Unknown');
});
