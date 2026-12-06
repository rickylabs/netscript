import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
} from '../../src/tokens/theme/theme-contract.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { stripBrandThemeBlock } from '../../src/tokens/theme/brand-theme.ts';
import { checkTokensCssContrast, generateBrandTheme } from '../../tokens.ts';

Deno.test('generateBrandTheme rewrites only brand knobs with #2408 color-mix derivations and preserves all other tokens', async () => {
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  const beforeTokens = resolveCssSchemeTokens(studioCss);
  const result = generateBrandTheme({
    existingCss: studioCss,
    primary: '#4f46e5',
    radius: 'soft',
    font: 'Inter',
  });

  // Base stylesheet outside the delimited brand block is untouched byte-for-byte.
  assertEquals(stripBrandThemeBlock(result.css), studioCss);
  assertStringIncludes(result.css, BRAND_THEME_START_MARKER);
  assertStringIncludes(result.css, BRAND_THEME_END_MARKER);
  assertStringIncludes(result.css, 'color-mix(in oklab, var(--ns-primary) 88%,');
  assertStringIncludes(result.css, 'color-mix(in oklab, var(--ns-primary) 10%, transparent)');
  assertStringIncludes(result.css, 'color-mix(in oklab, var(--ns-primary) 25%, transparent)');
  assertStringIncludes(result.css, 'color-mix(in oklab, var(--ns-accent) 8%, transparent)');
  assertStringIncludes(result.css, '--ns-accent: var(--ns-primary);');
  assertStringIncludes(result.css, '--ns-ring: var(--ns-primary);');
  assertStringIncludes(
    result.css,
    "--ns-font-sans: 'Inter', system-ui, -apple-system, sans-serif;",
  );
  assertStringIncludes(result.css, '--ns-radius-control: 10px;');

  // Contrast passes in both Light and Dark, and dark mode is designed (elevated hue, not inverted).
  assertEquals(result.contrast.failures, []);
  assertEquals(checkTokensCssContrast(result.css).failures, []);
  assertEquals(result.lightPrimary, '#4f46e5');
  assertEquals(result.darkPrimary !== result.lightPrimary, true);
  assertEquals(result.lightPrimaryFg, '#ffffff');
  assertEquals(result.darkPrimaryFg, '#ffffff');

  // Non-brand tokens (e.g. bg, fg, surface, destructive, success, border) remain identical.
  const afterTokens = resolveCssSchemeTokens(result.css);
  for (const scheme of ['light', 'dark'] as const) {
    for (
      const preserved of ['bg', 'fg', 'surface', 'card', 'destructive', 'success', 'warning']
    ) {
      assertEquals(
        afterTokens[scheme].nsTokens[preserved],
        beforeTokens[scheme].nsTokens[preserved],
        preserved,
      );
    }
  }

  // Re-running is idempotent.
  const rerun = generateBrandTheme({
    existingCss: result.css,
    primary: '#4f46e5',
    radius: 'soft',
    font: 'Inter',
  });
  assertEquals(rerun.css, result.css);
});

Deno.test('generateBrandTheme refuses unsafe colors with clear contrast diagnostics', async () => {
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  for (
    const unsafe of ['#ffff00', '#fef08a', '#ffffff', '#eeeeee', '#000000', '#18181a', '#38bdf8']
  ) {
    assertThrows(
      () => generateBrandTheme({ existingCss: studioCss, primary: unsafe }),
      Error,
      'Unsafe --primary color',
      `Expected ${unsafe} to be refused`,
    );
  }
  assertThrows(
    () => generateBrandTheme({ existingCss: studioCss, primary: 'rgba(37, 99, 235, 0.5)' }),
    Error,
    'opaque',
  );
  assertThrows(
    () => generateBrandTheme({ existingCss: studioCss, primary: 'var(--ns-bg)' }),
    Error,
    'Invalid --primary color',
  );
  assertThrows(
    () => generateBrandTheme({ existingCss: studioCss, primary: 'not-a-color' }),
    Error,
    'Invalid --primary color',
  );
});

Deno.test('generateBrandTheme supports sharp/default/soft radius and rejects invalid radius or unsafe font', async () => {
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  for (
    const [radius, expectedControl] of [
      ['sharp', '0px'],
      ['default', '6px'],
      ['soft', '10px'],
    ] as const
  ) {
    const result = generateBrandTheme({ existingCss: studioCss, radius });
    assertEquals(result.radius, radius);
    assertStringIncludes(result.css, `--ns-radius-control: ${expectedControl};`);
    // Only radius tokens changed; primary stays untouched.
    assertEquals(result.changedTokens.includes('--ns-primary'), false);
    assertEquals(result.contrast.failures, []);
  }
  assertThrows(
    () =>
      generateBrandTheme({
        existingCss: studioCss,
        radius: 'round' as 'sharp',
      }),
    Error,
    'Invalid --radius',
  );
  assertThrows(
    () => generateBrandTheme({ existingCss: studioCss, font: 'Inter; } body { color: red;' }),
    Error,
    'Invalid --font',
  );
  for (
    const badFont of [
      'Inter\\',
      "Inter'",
      'Inter"',
      'Inter\x00Sans',
      'Inter\nSans',
      'Inter,,sans-serif',
    ]
  ) {
    assertThrows(
      () => generateBrandTheme({ existingCss: studioCss, font: badFont }),
      Error,
      'Invalid --font',
      `Expected ${JSON.stringify(badFont)} to be rejected`,
    );
  }
  assertThrows(
    () => generateBrandTheme({ existingCss: studioCss }),
    Error,
    'Specify at least one brand option',
  );
});

Deno.test('generateBrandTheme agrees with tokens check on terminal preset and refuses any newly failing pair', async () => {
  const terminalCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/terminal.css', import.meta.url),
  );
  const branded = generateBrandTheme({ existingCss: terminalCss, primary: '#2563eb' });
  const checked = checkTokensCssContrast(branded.css);
  assertEquals(checked.failures, []);
  assertEquals(branded.contrast.failures, []);

  // If a preset ties a secondary foreground role directly to a brand token that fails contrast
  // against its dark background, generateBrandTheme refuses rather than writing a failing stylesheet.
  const coupledTerminal =
    `${terminalCss}\n[data-theme='terminal'][data-scheme='dark'] {\n  --ns-terminal-key-bg: #3b4252;\n  --ns-terminal-key-fg: var(--ns-primary);\n}\n`;
  assertThrows(
    () => generateBrandTheme({ existingCss: coupledTerminal, primary: '#2563eb' }),
    Error,
    'terminal-key-fg',
  );
});

Deno.test('generateBrandTheme preserves CRLF line endings when input uses CRLF', async () => {
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  const crlfCss = studioCss.replaceAll('\n', '\r\n');
  const result = generateBrandTheme({ existingCss: crlfCss, primary: '#2563eb', radius: 'sharp' });
  assertEquals(/(^|[^\r])\n/.test(result.css), false, 'CRLF file must contain no bare LF');
  assertEquals(result.css.includes('\r\n'), true);
});
