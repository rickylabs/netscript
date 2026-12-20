import Color from 'npm:colorjs.io@0.5.2';
import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { THEME_GRAY_NAMES, THEME_GROUND_PRESETS, TOKEN_PRESETS } from '../../token-config.ts';
import {
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
} from '../../src/tokens/theme/theme-contract.ts';
import { hexAlphaOf, hexOf, resolveCssColorExpression } from '../../src/tokens/theme/color-math.ts';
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
    applied: navy.darkPrimary,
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
  // Roles with a meaning or a palette of their own. A brand color does not change them.
  const independent = new RegExp(
    '^(chart|info|success|warning|destructive|important|badge-solid|code-syntax|aurora|block|kpi-bg' +
      '|(amber|blue|copper|ember|grass|gray|green|indigo|lime|orange|red|teal|tomato|violet)-\\d)',
  );
  // The tinted grays of Playful, Ledger, Cloud and Tactile. They belong to the gray of the theme.
  const tintedGray = new RegExp(
    '^(bg|surface|card|muted|hover|border|input-border|component-(card-bg|input-border)|material' +
      '|table|studio-table|tooltip|shadow|control|terminal-key-border)',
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

const GRAY_HUES: Readonly<Record<string, number>> = {
  slate: 262,
  zinc: 286,
  stone: 60,
  sand: 85,
  mauve: 310,
  olive: 120,
  mist: 200,
  rose: 15,
  'hue-0': 0,
  'hue-140': 140,
  'hue-359': 359,
};

const LANGUAGE_SURFACE_ROLES: Readonly<Record<string, readonly string[]>> = {
  studio: ['studio-card-bg', 'studio-topbar-bg', 'studio-table-head', 'studio-card-border'],
  bloom: ['bloom-canvas', 'bloom-surface', 'bloom-surface-high', 'bloom-muted'],
  cupertino: [
    'cupertino-surface-bg',
    'cupertino-surface-card',
    'cupertino-surface-raised',
    'cupertino-surface-well',
    'cupertino-text-muted',
  ],
  liquid: [
    'liquid-surface-bg',
    'liquid-surface-card',
    'liquid-surface-raised',
    'liquid-surface-well',
    'liquid-text-muted',
  ],
  fluent: ['fluent-solid-base', 'fluent-mica-tint'],
  tactile: [
    'tactile-surface-base',
    'tactile-surface-tone',
    'tactile-surface-well',
    'tactile-text-muted',
  ],
  pixel: ['pixel-face-secondary-hover'],
};

const LANGUAGE_GROUND_ROLES: Readonly<
  Record<string, { readonly page?: string; readonly card?: string; readonly topbar?: string }>
> = {
  studio: { card: 'studio-card-bg', topbar: 'studio-topbar-bg' },
  bloom: { page: 'bloom-canvas', card: 'bloom-surface' },
  cupertino: { page: 'cupertino-surface-bg', card: 'cupertino-surface-card' },
  liquid: { page: 'liquid-surface-bg', card: 'liquid-surface-card' },
  fluent: { page: 'fluent-solid-base', card: 'fluent-card-default' },
  tactile: { page: 'tactile-surface-base', card: 'tactile-surface-tone' },
};

const GROUND_TABLE = {
  white: { light: [1, 1], dark: [0.2, 0.2] },
  soft: { light: [0.964, 1], dark: [0.185, 0.222] },
  tinted: { light: [0.95, 0.985], dark: [0.185, 0.235] },
  paper: { light: [0.968, 0.968], dark: [0.2, 0.2] },
  deep: { light: [0.945, 0.982], dark: [0.152, 0.184] },
} as const;

let presetCssCache: Map<string, string> | undefined;
async function loadAllPresetCss(): Promise<Map<string, string>> {
  if (presetCssCache) return presetCssCache;
  presetCssCache = new Map();
  for (const { id } of TOKEN_PRESETS) {
    presetCssCache.set(
      id,
      await Deno.readTextFile(new URL(`../../registry/theme/presets/${id}.css`, import.meta.url)),
    );
  }
  return presetCssCache;
}

function tokenColor(
  resolved: ReturnType<typeof resolveCssSchemeTokens>,
  scheme: 'light' | 'dark',
  role: string,
): Color | undefined {
  const value = resolved[scheme].nsTokens[role];
  return value ? resolveCssColorExpression(value, resolved[scheme].customProps, scheme) : undefined;
}

Deno.test('gray sets neutral surface, border, quiet-text, and language surface hues across every theme and scheme', async () => {
  const allCss = await loadAllPresetCss();
  const grays = [...THEME_GRAY_NAMES, 'hue-0', 'hue-140', 'hue-359'] as const;
  const failures: string[] = [];

  for (const { id, language } of TOKEN_PRESETS) {
    const css = allCss.get(id)!;
    const before = resolveCssSchemeTokens(css, id);
    const roles = [
      'bg',
      'card',
      'surface',
      'muted',
      'border',
      'muted-fg',
      ...(LANGUAGE_SURFACE_ROLES[language] ?? []),
    ];
    for (const gray of grays) {
      const result = generateBrandTheme({ existingCss: css, preset: id, gray });
      assertEquals(result.contrast.failures, [], `${id} ${gray}`);
      const after = resolveCssSchemeTokens(result.css, id);
      for (const scheme of ['light', 'dark'] as const) {
        for (const role of roles) {
          const prev = tokenColor(before, scheme, role);
          const next = tokenColor(after, scheme, role);
          if (!prev || !next || Number(prev.alpha) === 0) continue;
          const [prevL] = oklchOf(prev);
          const [nextL, nextC, nextH] = oklchOf(next);
          if (Math.abs(nextL - prevL) > 0.02) {
            failures.push(
              `${id}/${scheme} ${gray} ${role} lightness ${prevL.toFixed(3)} -> ${
                nextL.toFixed(3)
              }`,
            );
          }
          if (prevL <= 0.001 || prevL >= 0.999) continue;
          if (gray === 'neutral') {
            if (nextC > 0.001) failures.push(`${id}/${scheme} neutral ${role} chroma ${nextC}`);
          } else {
            const target = GRAY_HUES[gray];
            const dist = Math.abs(((nextH - target + 540) % 360) - 180);
            if (nextC < 0.0005 || dist > 10) {
              failures.push(
                `${id}/${scheme} ${gray} ${role} C=${nextC.toFixed(4)} H=${
                  nextH.toFixed(1)
                } (expected ${target})`,
              );
            }
          }
        }
      }
    }
  }
  assertEquals(failures, []);

  // Pure white cards stay white at tint medium and take the tint at tint high.
  const studioCss = allCss.get('studio-utility')!;
  const mediumCard = tokenColor(
    resolveCssSchemeTokens(
      generateBrandTheme({ existingCss: studioCss, preset: 'studio-utility', gray: 'sand' }).css,
      'studio-utility',
    ),
    'light',
    'card',
  )!;
  assertEquals(hexOf(mediumCard), '#ffffff');
  const highCard = tokenColor(
    resolveCssSchemeTokens(
      generateBrandTheme({
        existingCss: studioCss,
        preset: 'studio-utility',
        gray: 'sand',
        tint: 'high',
      }).css,
      'studio-utility',
    ),
    'light',
    'card',
  )!;
  const [highL, highC, highH] = oklchOf(highCard);
  assertEquals(highL < 0.999 && highC > 0.002 && Math.abs(highH - 85) < 5, true);

  // Studio Cloud dark navy surfaces (chroma ~0.055) change to the requested gray.
  const cloudCss = allCss.get('studio-cloud')!;
  const cloudSand = resolveCssSchemeTokens(
    generateBrandTheme({ existingCss: cloudCss, preset: 'studio-cloud', gray: 'sand' }).css,
    'studio-cloud',
  );
  for (const role of ['bg', 'card', 'card-bg', 'studio-card-bg', 'studio-topbar-bg']) {
    const [, c, h] = oklchOf(tokenColor(cloudSand, 'dark', role)!);
    assertEquals(c > 0.005 && Math.abs(h - 85) < 5, true, `studio-cloud dark ${role}`);
  }
});

Deno.test('gray, tint, and ground leave brand, status, chart, and code roles unchanged except where adjusted', async () => {
  const allCss = await loadAllPresetCss();
  const preserved = [
    'primary',
    'primary-fg',
    'primary-hover',
    'accent',
    'accent-fg',
    'ring',
    'brand',
    'destructive',
    'destructive-fg',
    'success',
    'success-fg',
    'warning',
    'warning-fg',
    'info',
    'info-fg',
    'chart-1',
    'chart-2',
    'chart-3',
    'chart-4',
    'chart-5',
    'chart-6',
    'chart-7',
    'chart-8',
    'code-bg',
    'code-syntax-comment',
    'code-syntax-function',
    'code-syntax-keyword',
    'code-syntax-number',
    'code-syntax-punctuation',
    'code-syntax-string',
    'code-syntax-type',
  ];
  const unexpected: string[] = [];

  for (const { id, language } of TOKEN_PRESETS) {
    const css = allCss.get(id)!;
    const before = resolveCssSchemeTokens(css, id);
    const roles = language === 'studio' ? [...preserved, 'studio-primary-bg'] : preserved;
    for (
      const settings of [
        { gray: 'sand' as const },
        { gray: 'slate' as const, tint: 'high' as const, ground: 'tinted' as const },
        { ground: 'deep' as const },
      ]
    ) {
      const result = generateBrandTheme({ existingCss: css, preset: id, ...settings });
      const after = resolveCssSchemeTokens(result.css, id);
      for (const scheme of ['light', 'dark'] as const) {
        const adjusted = new Set(
          result.adjustments.filter((entry) => entry.scheme === scheme).map((entry) => entry.role),
        );
        for (const role of roles) {
          if (adjusted.has(role)) continue;
          const prev = tokenColor(before, scheme, role);
          const next = tokenColor(after, scheme, role);
          if (prev && next && hexAlphaOf(prev) !== hexAlphaOf(next)) {
            unexpected.push(
              `${id}/${scheme} ${JSON.stringify(settings)} ${role}: ${hexAlphaOf(prev)} -> ${
                hexAlphaOf(next)
              }`,
            );
          }
        }
      }
    }
  }
  assertEquals(unexpected, []);
});

Deno.test('ground enforces the page, card, and topbar lightness relation across every theme and design language', async () => {
  const allCss = await loadAllPresetCss();
  const failures: string[] = [];

  for (const { id, language } of TOKEN_PRESETS) {
    const css = allCss.get(id)!;
    const langRoles = LANGUAGE_GROUND_ROLES[language];
    for (const ground of THEME_GROUND_PRESETS) {
      const result = generateBrandTheme({ existingCss: css, preset: id, ground });
      assertEquals(result.contrast.failures, [], `${id} ${ground}`);
      const after = resolveCssSchemeTokens(result.css, id);
      for (const scheme of ['light', 'dark'] as const) {
        const [expPage, expCard] = GROUND_TABLE[ground][scheme];
        const checkL = (role: string | undefined, expected: number): void => {
          if (!role) return;
          const color = tokenColor(after, scheme, role);
          if (!color) return;
          const [L] = oklchOf(color);
          if (Math.abs(L - expected) > 0.015) {
            failures.push(
              `${id}/${scheme} ${ground} ${role}: ${L.toFixed(3)} (expected ${expected})`,
            );
          }
        };
        checkL('bg', expPage);
        checkL('card', expCard);
        checkL('card-bg', expCard);
        checkL('topbar-bg', expPage);
        checkL(langRoles?.page, expPage);
        checkL(langRoles?.card, expCard);
        checkL(langRoles?.topbar, expPage);
      }
    }
  }
  assertEquals(failures, []);
});

Deno.test('each surface setting changes at least one page color per theme, except tint on achromatic gray', async () => {
  const allCss = await loadAllPresetCss();
  const pageRoles = ['bg', 'card', 'surface', 'muted', 'border', 'muted-fg', 'fg'] as const;

  const anyPageRoleChanged = (
    id: string,
    beforeCss: string,
    afterCss: string,
  ): boolean => {
    const before = resolveCssSchemeTokens(beforeCss, id);
    const after = resolveCssSchemeTokens(afterCss, id);
    for (const scheme of ['light', 'dark'] as const) {
      for (const role of pageRoles) {
        const a = tokenColor(before, scheme, role);
        const b = tokenColor(after, scheme, role);
        if (a && b && hexAlphaOf(a) !== hexAlphaOf(b)) return true;
      }
    }
    return false;
  };

  for (const { id } of TOKEN_PRESETS) {
    const css = allCss.get(id)!;
    const before = resolveCssSchemeTokens(css, id);
    const hasChromaticGray = (['light', 'dark'] as const).some((scheme) =>
      pageRoles.some((role) => {
        const c = tokenColor(before, scheme, role);
        return c !== undefined && Number(c.alpha) > 0 && oklchOf(c)[1] > 0.0005;
      })
    );

    // Every theme changes with a chromatic gray (using rose, distinct from all built-in grays).
    const grayRes = generateBrandTheme({ existingCss: css, preset: id, gray: 'rose' });
    assertEquals(anyPageRoleChanged(id, css, grayRes.css), true, `${id} gray=rose`);

    // Every theme changes with ground=deep (or paper if already close to deep).
    const groundRes = generateBrandTheme({ existingCss: css, preset: id, ground: 'deep' });
    assertEquals(anyPageRoleChanged(id, css, groundRes.css), true, `${id} ground=deep`);

    // tint=high changes themes with a chromatic gray; tint on gray=neutral stays identical.
    const tintRes = generateBrandTheme({ existingCss: css, preset: id, tint: 'high' });
    if (hasChromaticGray) {
      assertEquals(anyPageRoleChanged(id, css, tintRes.css), true, `${id} tint=high`);
    }
    const neutral = generateBrandTheme({ existingCss: css, preset: id, gray: 'neutral' }).css;
    const neutralHigh = generateBrandTheme({
      existingCss: css,
      preset: id,
      gray: 'neutral',
      tint: 'high',
    }).css;
    assertEquals(neutralHigh, neutral, `${id} neutral tint=high must match neutral`);
  }
});

Deno.test('same surface settings produce identical stylesheets across re-runs, CRLF, and resets', async () => {
  const studioCss = await loadStudioCss();
  const settings = {
    primary: '#c2500a',
    gray: 'sand',
    tint: 'high' as const,
    ground: 'tinted' as const,
  };

  const first = generateBrandTheme({ existingCss: studioCss, ...settings });
  const second = generateBrandTheme({ existingCss: first.css, ...settings });
  assertEquals(second.css, first.css);

  // After applying a completely different set of settings, re-applying yields the exact same CSS.
  const other = generateBrandTheme({
    existingCss: first.css,
    primary: '#1d4ed8',
    gray: 'slate',
    tint: 'low',
    ground: 'deep',
  });
  const reapplied = generateBrandTheme({ existingCss: other.css, ...settings });
  assertEquals(reapplied.css, first.css);

  // Resetting (no settings) returns the exact theme stylesheet, then applying matches again.
  const reset = generateBrandTheme({ existingCss: other.css });
  assertEquals(reset.css, studioCss);
  const afterReset = generateBrandTheme({ existingCss: reset.css, ...settings });
  assertEquals(afterReset.css, first.css);

  // CRLF input produces CRLF output with identical normalized content.
  const crlf = studioCss.replaceAll('\n', '\r\n');
  const crlfResult = generateBrandTheme({ existingCss: crlf, ...settings });
  assertEquals(/(^|[^\r])\n/.test(crlfResult.css), false);
  assertEquals(crlfResult.css.replaceAll('\r\n', '\n'), first.css);

  // Invalid surface settings are rejected clearly.
  for (const badGray of ['blue', 'hue-360', 'hue-007', 'hue--1', '']) {
    assertThrows(
      () => generateBrandTheme({ existingCss: studioCss, gray: badGray }),
      Error,
      'Invalid --gray',
    );
  }
  assertThrows(
    () => generateBrandTheme({ existingCss: studioCss, tint: 'strong' as 'high' }),
    Error,
    'Invalid --tint',
  );
  assertThrows(
    () => generateBrandTheme({ existingCss: studioCss, ground: 'dark' as 'deep' }),
    Error,
    'Invalid --ground',
  );
});
