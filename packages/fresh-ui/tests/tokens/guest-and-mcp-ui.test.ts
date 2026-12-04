import { assert, assertEquals, assertMatch, assertThrows } from '@std/assert';
import Color from 'npm:colorjs.io@0.5.2';
import {
  APP_TOKEN_FILES,
  buildTokens,
  GUEST_TOKEN_FILES,
  MCP_UI_STYLE_VARIABLE_KEYS,
  type McpUiHostStylesBundle,
  resolveMcpUiHostStyles,
  TOKEN_PRESETS,
} from '../../tokens.ts';
import { resolveMcpUiHostStyles as resolveFromTokenConfig } from '../../token-config.ts';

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

  // Rejects unknown preset, prototype keys, and incomplete custom bundles fail-closed
  assertThrows(() => resolveMcpUiHostStyles('does-not-exist', 'light'), Error, 'Unknown');
  assertThrows(() => resolveMcpUiHostStyles('toString', 'light'), Error, 'Unknown');
  assertThrows(
    () => resolveMcpUiHostStyles('ns-one', 'light', null as unknown as McpUiHostStylesBundle),
    Error,
    'Invalid MCP UI host styles bundle',
  );
  assertThrows(
    () =>
      resolveMcpUiHostStyles('ns-one', 'light', {
        schemaVersion: 1,
        keys: MCP_UI_STYLE_VARIABLE_KEYS,
        presets: { 'ns-one': {} },
      } as unknown as McpUiHostStylesBundle),
    Error,
    'missing "light" scheme',
  );
  assertThrows(
    () =>
      resolveMcpUiHostStyles('ns-one', 'light', {
        schemaVersion: 1,
        keys: MCP_UI_STYLE_VARIABLE_KEYS,
        presets: { 'ns-one': { light: { '--color-background-primary': '#fff' }, dark: {} } },
      } as unknown as McpUiHostStylesBundle),
    Error,
    'missing valid value',
  );
  // Lightweight browser-safe token-config entrypoint resolves the exact same 76 variables
  assertEquals(resolveFromTokenConfig('ns-one', 'dark').variables, dark.variables);
});

function toPx(raw: string): number {
  const m = /^(-?\d+(?:\.\d+)?)(px|rem)$/i.exec(raw.trim());
  assert(m !== null, `Expected px or rem length, got "${raw}"`);
  const val = Number(m[1]);
  return m[2]!.toLowerCase() === 'rem' ? val * 16 : val;
}

function compositeOver(fg: Color, bg: Color): Color {
  const alpha = Number(fg.alpha);
  if (!Number.isFinite(alpha) || alpha >= 1) return fg.to('srgb');
  const solid = fg.clone();
  solid.alpha = 1;
  return bg.range(solid, { space: 'srgb', premultiplied: true })(Math.max(0, alpha)).to('srgb');
}

Deno.test('76-key MCP UI styles enforce monotonic heading/weight/radius ramps, non-flat hairlines, and >= 3:1 focus ring contrast across all 24 presets x 2 schemes', () => {
  const headingKeys = [
    '--font-heading-xs-size',
    '--font-heading-sm-size',
    '--font-heading-md-size',
    '--font-heading-lg-size',
    '--font-heading-xl-size',
    '--font-heading-2xl-size',
    '--font-heading-3xl-size',
  ] as const;
  const weightKeys = [
    '--font-weight-normal',
    '--font-weight-medium',
    '--font-weight-semibold',
    '--font-weight-bold',
  ] as const;
  const radiusKeys = [
    '--border-radius-xs',
    '--border-radius-sm',
    '--border-radius-md',
    '--border-radius-lg',
    '--border-radius-xl',
  ] as const;
  const ringKeys = [
    '--color-ring-primary',
    '--color-ring-secondary',
    '--color-ring-inverse',
    '--color-ring-info',
    '--color-ring-danger',
    '--color-ring-success',
    '--color-ring-warning',
  ] as const;

  for (const preset of TOKEN_PRESETS) {
    for (const scheme of ['light', 'dark'] as const) {
      const { variables: v } = resolveMcpUiHostStyles(preset.id, scheme);
      const label = `${preset.id}/${scheme}`;

      // 1. Monotonic heading ramp (no cliffs, no regressions; non-flat presets strictly ascend at 2xl -> 3xl)
      const headings = headingKeys.map((k) => toPx(v[k]));
      for (let i = 1; i < headings.length; i += 1) {
        assert(
          headings[i]! >= headings[i - 1]!,
          `${label}: heading ramp regressed at ${headingKeys[i]} (${headings.join(' -> ')})`,
        );
      }
      if (preset.id !== 'terminal') {
        assert(
          headings[6]! > headings[5]!,
          `${label}: non-flat preset 3xl (${headings[6]}px) must exceed 2xl (${headings[5]}px)`,
        );
      }

      // 1b. Descending border emphasis against primary background (primary >= secondary >= tertiary > 1.0)
      const bgBorder = new Color(v['--color-background-primary']).to('srgb');
      bgBorder.alpha = 1;
      const bRatio = (val: string) =>
        Color.contrast(bgBorder, compositeOver(new Color(val).to('srgb'), bgBorder), 'WCAG21');
      const bp = bRatio(v['--color-border-primary']);
      const bs = bRatio(v['--color-border-secondary']);
      const bt = bRatio(v['--color-border-tertiary']);
      assert(
        bp >= bs - 0.001 && bs >= bt - 0.001 && bt > 1.0,
        `${label}: border contrast must descend primary >= secondary >= tertiary > 1.0 (got ${
          bp.toFixed(3)
        } / ${bs.toFixed(3)} / ${bt.toFixed(3)})`,
      );

      // 2. Monotonic font weights
      const weights = weightKeys.map((k) => Number(v[k]));
      for (let i = 1; i < weights.length; i += 1) {
        assert(
          weights[i]! >= weights[i - 1]!,
          `${label}: font weight regressed at ${weightKeys[i]} (${weights.join(' -> ')})`,
        );
      }

      // 3. Monotonic non-pill radii (pill lives strictly on --border-radius-full)
      const radii = radiusKeys.map((k) => toPx(v[k]));
      for (let i = 0; i < radii.length; i += 1) {
        assert(
          radii[i]! < 999,
          `${label}: non-full radius ${radiusKeys[i]} leaked pill value (${v[radiusKeys[i]!]})`,
        );
        if (i > 0) {
          assert(
            radii[i]! >= radii[i - 1]!,
            `${label}: radius regressed at ${radiusKeys[i]} (${radii.join(' -> ')})`,
          );
        }
      }

      // 4. Hairline shadow never collapses to transparent zero
      assert(
        !/^0(?:px)?\s+0(?:px)?\s+0(?:px)?(?:\s+0(?:px)?)?\s+#00000000$/i.test(
          v['--shadow-hairline'].trim(),
        ),
        `${label}: --shadow-hairline must emit a hairline rule instead of invisible zero (${
          v['--shadow-hairline']
        })`,
      );

      // 5. Every --color-ring-* passes >= 3.0:1 WCAG 2.1 contrast on both primary and secondary backgrounds
      const bg1 = new Color(v['--color-background-primary']).to('srgb');
      bg1.alpha = 1;
      const bg2 = compositeOver(new Color(v['--color-background-secondary']).to('srgb'), bg1);
      for (const rk of ringKeys) {
        const fg = new Color(v[rk]).to('srgb');
        const c1 = Color.contrast(bg1, compositeOver(fg, bg1), 'WCAG21');
        const c2 = Color.contrast(bg2, compositeOver(fg, bg2), 'WCAG21');
        assert(
          c1 >= 3.0 && c2 >= 3.0,
          `${label}: ${rk} (${v[rk]}) contrast failed (< 3.0): primary=${
            c1.toFixed(2)
          }, secondary=${c2.toFixed(2)}`,
        );
      }
    }
  }

  // Spot-check Studio Utility light heading ramp (no 15->48px cliff!) & hairline rule
  const utilityLight = resolveMcpUiHostStyles('studio-utility', 'light').variables;
  assertEquals(utilityLight['--font-heading-md-size'], '15px');
  assertEquals(utilityLight['--font-heading-lg-size'], '20px');
  assertEquals(utilityLight['--font-heading-xl-size'], '27px');
  assertEquals(utilityLight['--font-heading-2xl-size'], '40px');
  assertEquals(utilityLight['--font-heading-3xl-size'], '48px');
  assertEquals(utilityLight['--font-weight-semibold'], '600');
  assertMatch(utilityLight['--shadow-hairline'], /^0 0 0 1px #/);
});
