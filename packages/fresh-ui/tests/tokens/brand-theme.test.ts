import Color from 'npm:colorjs.io@0.5.2';
import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { TOKEN_PRESETS } from '../../token-config.ts';
import {
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
} from '../../src/tokens/theme/theme-contract.ts';
import { hexOf, resolveCssColorExpression } from '../../src/tokens/theme/color-math.ts';
import { oklchOf } from '../../src/tokens/theme/contrast-shades.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { stripBrandThemeBlock } from '../../src/tokens/theme/brand-theme.ts';
import { checkTokensCssContrast, generateBrandTheme } from '../../tokens.ts';

let studioCssFixture: string | undefined;
let terminalCssFixture: string | undefined;
async function loadStudioCss(): Promise<string> {
  studioCssFixture ??= await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  return studioCssFixture;
}
async function loadTerminalCss(): Promise<string> {
  terminalCssFixture ??= await Deno.readTextFile(
    new URL('../../registry/theme/presets/terminal.css', import.meta.url),
  );
  return terminalCssFixture;
}

/** Component and layout sources of the registry, without the generated themes. */
async function* registryFiles(directory: URL): AsyncGenerator<URL> {
  for await (const entry of Deno.readDir(directory)) {
    const path = new URL(entry.name + (entry.isDirectory ? '/' : ''), directory);
    if (/\/registry\/theme\/(presets|figma)\//.test(path.pathname)) continue;
    if (entry.isDirectory) yield* registryFiles(path);
    else if (/\.(css|tsx?)$/.test(entry.name)) yield path;
  }
}

Deno.test('generateBrandTheme rewrites only brand knobs with #2408 color-mix derivations and preserves all other tokens', async () => {
  const studioCss = await loadStudioCss();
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

  // Contrast passes in both schemes. Dark mode keeps the brand color; its focus ring is lighter.
  assertEquals(result.contrast.failures, []);
  assertEquals(checkTokensCssContrast(result.css).failures, []);
  assertEquals(result.lightPrimary, '#4f46e5');
  assertEquals(result.darkPrimary, '#4f46e5');
  assertEquals(result.adjustments.map(({ scheme, role }) => `${scheme}/${role}`), [
    'dark/ring',
    'dark/primary-text',
  ]);
  assertEquals(result.lightPrimaryFg, '#ffffff');
  // The label takes the text color of the dark theme, which passes on the brand color.
  assertEquals(result.darkPrimaryFg, '#eeeeee');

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

Deno.test('generateBrandTheme keeps every opaque brand color and corrects only the roles that need contrast', async () => {
  const studioCss = await loadStudioCss();
  for (
    const primary of ['#ffff00', '#fef08a', '#ffffff', '#eeeeee', '#000000', '#18181a', '#38bdf8']
  ) {
    const result = generateBrandTheme({ existingCss: studioCss, primary });
    assertEquals(result.lightPrimary, primary);
    assertEquals(result.contrast.failures, [], primary);
    assertEquals(checkTokensCssContrast(result.css).failures, [], primary);
  }

  // Yellow stays on buttons. The focus ring and yellow text take the closest darker shade.
  const yellow = generateBrandTheme({ existingCss: studioCss, primary: '#ffff00' });
  const { light } = resolveCssSchemeTokens(yellow.css);
  assertStringIncludes(light.nsTokens.ring, 'oklch(');
  assertEquals(light.nsTokens['primary-stroke'], 'var(--ns-ring)');
  assertEquals(
    yellow.adjustments.map(({ scheme, role, requested, minimum }) => ({
      scheme,
      role,
      requested,
      minimum,
    })),
    [
      { scheme: 'light', role: 'ring', requested: '#ffff00', minimum: 3 },
      { scheme: 'light', role: 'primary-text', requested: '#ffff00', minimum: 4.5 },
    ],
  );
  for (const { applied } of yellow.adjustments) assertStringIncludes(yellow.css, applied);

  // A color with enough contrast everywhere is used as it is.
  const blue = generateBrandTheme({ existingCss: studioCss, primary: '#1d4ed8' });
  assertEquals(blue.adjustments.filter(({ scheme }) => scheme === 'light'), []);
  assertStringIncludes(blue.css, '--ns-ring: var(--ns-primary);');
});

Deno.test('generateBrandTheme reads every way to write an opaque color and names what it refuses', async () => {
  const existingCss = await loadStudioCss();
  const light = (primary: string) => generateBrandTheme({ existingCss, primary }).lightPrimary;
  for (
    const written of [
      'rgb(102, 51, 153)',
      'rgb(102, 51, 153, 1)',
      'rgba(102, 51, 153, 1)',
      'rgb(102 51 153 / 100%)',
      'rgba(102, 51, 153)',
      'hsl(270, 50%, 40%, 1)',
      'hsla(270deg 50% 40%)',
      'rebeccapurple',
      '#639',
      ' #663399FF ',
    ]
  ) assertEquals(light(written), '#663399', written);

  for (
    const translucent of [
      '#66339980',
      'rgb(1, 2, 3, 0.5)',
      'hsl(120, 100%, 50%, 0.5)',
      'HSL(120, 100%, 50%, 0)',
      'oklch(0.5 0.1 120 / 99%)',
    ]
  ) assertThrows(() => light(translucent), Error, 'the color must be opaque', translucent);

  for (
    const refused of [
      'not-a-color',
      'color-mix(in srgb, red, blue)',
      'rgb(1, 2, 3, 4, 5)',
      'hsl(120, 100%, 50%, 1, 2)',
      'oklch(0.5 0.1 120 text)',
      'oklch(0.5 0.1 120 / calc(0))',
      'hsl(120, 100%, 50%, text)',
      'hsl(120, 100%, 50%, 1/2)',
      'oklch(0.5 0.1 120 / 100%x)',
      'rgb(255, 0, 0, 1deg)',
      'rgb(255, 0, 0/1)',
      'rgb(255, 0, 0, Infinity)',
      'oklch(0.5 0.1 120 / none)',
      'lab(50, 20, 30, 0)',
    ]
  ) {
    const error = assertThrows(() => light(refused), Error);
    assertStringIncludes(error.message, `Invalid --primary color "${refused}": could not parse`);
  }
});

Deno.test('generateBrandTheme keeps the brand color in dark mode while it shows, or takes a separate dark color', async () => {
  const studioCss = await loadStudioCss();
  const dark = (primary: string, primaryDark?: string) =>
    generateBrandTheme({
      existingCss: studioCss,
      primary,
      ...(primaryDark ? { primaryDark } : {}),
    });

  // Above 2.2:1 on the dark page the color stays. Below it, the color becomes lighter until 3:1.
  assertEquals(dark('#2563eb').darkPrimary, '#2563eb');
  const navy = dark('#1e1b8f');
  assertEquals(navy.lightPrimary, '#1e1b8f');
  assertEquals(navy.adjustments.find(({ role }) => role === 'primary'), {
    scheme: 'dark',
    role: 'primary',
    requested: '#1e1b8f',
    applied: navy.darkPrimary!,
    minimum: 3,
  });
  // Black becomes light. Light gray is visible on a dark page and stays.
  assertEquals(dark('#000000').darkPrimary, '#eeeeee');
  assertEquals(dark('#eeeeee').darkPrimary, '#eeeeee');

  // A separate dark color is exact, also when only its focus ring needs a lighter shade.
  const own = dark('#2563eb', '#1e1b8f');
  assertEquals(own.darkPrimary, '#1e1b8f');
  assertEquals(
    own.adjustments.filter(({ scheme }) => scheme === 'dark').map(({ role }) => role),
    ['ring', 'primary-text'],
  );
  assertEquals(own.contrast.failures, []);

  // The dark color also works alone. The light scheme keeps the color of the theme.
  const darkOnly = generateBrandTheme({ existingCss: studioCss, primaryDark: '#38bdf8' });
  assertEquals(darkOnly.lightPrimary, undefined);
  assertEquals(
    resolveCssSchemeTokens(darkOnly.css).light.nsTokens,
    resolveCssSchemeTokens(studioCss).light.nsTokens,
  );
});

Deno.test('a new brand color replaces the old one in every role that components read', async () => {
  const read = new Set<string>();
  for await (const path of registryFiles(new URL('../../registry/', import.meta.url))) {
    for (const match of (await Deno.readTextFile(path)).matchAll(/var\(\s*--ns-([\w-]+)/g)) {
      read.add(match[1]);
    }
  }
  // Roles with a meaning or a palette of their own. A brand color does not change them. A chart
  // keeps its other series and its two-sided scale.
  const independent = new RegExp(
    '^(chart-([2-8]$|diverging)|info|success|warning|destructive|important|badge-solid|code-syntax|aurora|block|kpi-bg' +
      '|(amber|blue|copper|ember|grass|gray|green|indigo|lime|orange|red|teal|tomato|violet)-\\d)',
  );
  // People, wallpaper, Bloom paper, Tactile surfaces and status lights keep their own colors.
  // The brand badge is the one badge whose colors must follow the new primary.
  const fixedPalette =
    /^(tactile-(led-|glow-(blue|red|amber|green)$|text-(body|danger|disabled|muted|strong|success|warning)$|shadow-|inset-|edge-|groove-|surface-(base|tone|disabled)$|convex-|concave-)|fluent-(avatar-|wallpaper-|system-|badge-(success|warning|danger|informative)-)|liquid-(tag-|accent-system$|status-shipped-fg$|warning-text$|switch-)|bloom-(rose|lavender|error|warn|peach|mint|butter|on-ink-card)$)/;
  // The tinted grays of Playful, Ledger, Cloud and Tactile. They belong to the gray of the theme.
  const tintedGray = new RegExp(
    '^(bg|surface|card|muted|hover|border|input-border|component-(card-bg|input-border)|material' +
      '|table|studio-(table|card-footer)|tooltip|chart-(threshold|tooltip)|shadow|control|terminal-key-border)',
  );
  const left: string[] = [];
  for (const { id } of TOKEN_PRESETS) {
    const css = await Deno.readTextFile(
      new URL(`../../registry/theme/presets/${id}.css`, import.meta.url),
    );
    const before = resolveCssSchemeTokens(css, id);
    const color = (tokens: typeof before, scheme: 'light' | 'dark', role: string) => {
      const value = tokens[scheme].nsTokens[role];
      return value && resolveCssColorExpression(value, tokens[scheme].customProps, scheme);
    };
    const [, chroma, hue] = oklchOf(color(before, 'light', 'primary') as Color);
    if (chroma < 0.03) continue;
    const opposite = hexOf(new Color('oklch', [0.55, 0.14, (hue + 180) % 360]));
    const after = resolveCssSchemeTokens(
      generateBrandTheme({ existingCss: css, preset: id, primary: opposite }).css,
      id,
    );
    for (const scheme of ['light', 'dark'] as const) {
      for (const role of read) {
        const next = color(after, scheme, role);
        if (fixedPalette.test(role)) {
          const original = color(before, scheme, role);
          assertEquals(next?.toString(), original?.toString(), `${id} ${scheme} ${role}`);
          continue;
        }
        if (!next || independent.test(role) || tintedGray.test(role)) continue;
        const [, nextChroma, nextHue] = oklchOf(next);
        const distance = Math.abs(((nextHue - hue + 540) % 360) - 180);
        if (Number(next.alpha) > 0 && nextChroma > 0.03 && distance < 14) {
          left.push(`${id} ${scheme} ${role}`);
        }
      }
    }
  }
  assertEquals(left, []);
});

Deno.test('generateBrandTheme rejects text that is not an opaque CSS color', async () => {
  const studioCss = await loadStudioCss();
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
  assertThrows(
    () => generateBrandTheme({ existingCss: studioCss, primaryDark: 'not-a-color' }),
    Error,
    'Invalid --primary-dark color',
  );
});

Deno.test('generateBrandTheme supports sharp/default/soft radius and rejects invalid radius or unsafe font', async () => {
  const studioCss = await loadStudioCss();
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
      '"Fira Code',
      '\'Fira Code"',
      'Fira "Code"',
      '""',
      "''",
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
  const quotedDouble = generateBrandTheme({
    existingCss: studioCss,
    font: '"Fira Code", monospace',
  });
  assertEquals(quotedDouble.font, "'Fira Code', monospace");
  assertStringIncludes(quotedDouble.css, "--ns-font-sans: 'Fira Code', monospace;");

  const quotedSingle = generateBrandTheme({
    existingCss: studioCss,
    font: "'IBM Plex Sans', 'Segoe UI', sans-serif",
  });
  assertEquals(quotedSingle.font, "'IBM Plex Sans', 'Segoe UI', sans-serif");
});

Deno.test('generateBrandTheme reports unverifiable constructs of the application without blocking', async () => {
  const studioCss = await loadStudioCss();
  const withPreexistingUnverifiable = `${studioCss}\nbody { --ns-primary-fg: #3a3a3a; }\n`;

  // Pre-existing app-region conflict is reported in contrast.failures, but does not block valid branding.
  const branded = generateBrandTheme({
    existingCss: withPreexistingUnverifiable,
    primary: '#2563eb',
  });
  assertEquals(
    branded.contrast.failures.some((row) =>
      (row.reason ?? '').includes('cannot verify') &&
      (row.reason ?? '').includes('--ns-primary-fg') &&
      /line \d+/.test(row.reason ?? '')
    ),
    true,
  );

  // The same holds for a color that needs corrected shades.
  const yellow = generateBrandTheme({
    existingCss: withPreexistingUnverifiable,
    primary: '#ffff00',
  });
  assertEquals(yellow.lightPrimary, '#ffff00');
  assertEquals(yellow.contrast.failures, branded.contrast.failures);
});

Deno.test('generateBrandTheme ignores decoy theme selectors in app CSS', async () => {
  const studioCss = await loadStudioCss();
  const withDecoy =
    `${studioCss}\n:root,\n[data-theme='marketing'] {\n  --brand-hero: #ff5500;\n}\n`;
  const clean = generateBrandTheme({ existingCss: studioCss, primary: '#2563eb' });
  const decoyed = generateBrandTheme({ existingCss: withDecoy, primary: '#2563eb' });
  assertEquals(decoyed.contrast.failures, []);
  assertEquals(decoyed.lightPrimary, clean.lightPrimary);
  assertEquals(decoyed.darkPrimary, clean.darkPrimary);
  assertStringIncludes(
    decoyed.css,
    "[data-theme='studio'][data-flavor='utility']:not([data-scheme='dark'])",
  );
  assertEquals(checkTokensCssContrast(decoyed.css).failures, []);
});

Deno.test('generateBrandTheme corrects a role outside the brand rules that refers to the brand color', async () => {
  const terminalCss = await loadTerminalCss();
  const branded = generateBrandTheme({ existingCss: terminalCss, primary: '#2563eb' });
  const checked = checkTokensCssContrast(branded.css);
  assertEquals(checked.failures, []);
  assertEquals(branded.contrast.failures, []);

  // A role on a ground of its own, tied to the brand color, takes the closest passing shade.
  const coupledTerminal =
    `${terminalCss}\n[data-theme='terminal'][data-scheme='dark'] {\n  --ns-terminal-key-bg: #3b4252;\n  --ns-terminal-key-fg: var(--ns-primary);\n}\n`;
  const coupled = generateBrandTheme({ existingCss: coupledTerminal, primary: '#2563eb' });
  assertEquals(coupled.contrast.failures, []);
  assertEquals(coupled.darkPrimary, '#2563eb');
  const key = coupled.adjustments.find(({ role }) => role === 'terminal-key-fg');
  assertEquals([key?.scheme, key?.requested, key?.minimum], ['dark', '#2563eb', 4.5]);
  assertEquals(checkTokensCssContrast(coupled.css), coupled.contrast);

  // Two grounds that no single color can pass stay an error that names the role.
  const unsolvable =
    `${terminalCss}\n[data-theme='terminal'][data-scheme='dark'] {\n  --ns-terminal-key: #000000;\n  --ns-terminal-key-bg: #ffffff;\n  --ns-terminal-key-hover: #777777;\n  --ns-terminal-key-fg: var(--ns-primary);\n}\n`;
  assertThrows(
    () => generateBrandTheme({ existingCss: unsolvable, primary: '#2563eb' }),
    Error,
    'terminal-key-fg',
  );
});

Deno.test('generateBrandTheme preserves CRLF line endings when input uses CRLF', async () => {
  const studioCss = await loadStudioCss();
  const crlfCss = studioCss.replaceAll('\n', '\r\n');
  const result = generateBrandTheme({ existingCss: crlfCss, primary: '#2563eb', radius: 'sharp' });
  assertEquals(/(^|[^\r])\n/.test(result.css), false, 'CRLF file must contain no bare LF');
  assertEquals(result.css.includes('\r\n'), true);
});
