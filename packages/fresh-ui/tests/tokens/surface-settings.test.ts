import Color from 'npm:colorjs.io@0.5.2';
import { assertEquals, assertThrows } from '@std/assert';
import { THEME_GRAY_NAMES, THEME_GROUND_PRESETS, TOKEN_PRESETS } from '../../token-config.ts';
import {
  hexAlphaOf,
  hexOf,
  resolveCssColorExpression,
  sourceOver,
} from '../../src/tokens/theme/color-math.ts';
import { oklchOf } from '../../src/tokens/theme/contrast-shades.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { grayFamilyOf, isGrayRole, isRampStep } from '../../src/tokens/theme/gray-roles.ts';
import { generateBrandTheme } from '../../tokens.ts';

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

  for (const [index, { id, language }] of TOKEN_PRESETS.entries()) {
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
    // Every theme takes `neutral` and three others. Together the themes cover each gray six times.
    const taken = [1, 2, 3].map((step) => grays[1 + (index * 3 + step) % (grays.length - 1)]);
    for (const gray of ['neutral' as const, ...taken]) {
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
          // A theme can draw a state in its gray. Then the state follows the gray.
          const drawn = before[scheme].nsTokens[role]?.match(/^var\(--ns-([\w-]+)\)$/)?.[1];
          if (adjusted.has(role) || (drawn && !roles.includes(drawn))) continue;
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

Deno.test('ground sets how light the page, the cards and the top bar are, across every theme and design language', async () => {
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
          // A transparent card shows the page.
          if (!color || Number(color.alpha) === 0) return;
          const [L] = oklchOf(sourceOver(color, tokenColor(after, scheme, 'bg')!));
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
  const studioCss = (await loadAllPresetCss()).get('studio-utility')!;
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

Deno.test('a translucent card of a theme counts with its painted color', async () => {
  const fluent = (await loadAllPresetCss()).get('fluent')!;
  const result = generateBrandTheme({ existingCss: fluent, preset: 'fluent', ground: 'paper' });
  const before = resolveCssSchemeTokens(fluent, 'fluent');
  const after = resolveCssSchemeTokens(result.css, 'fluent');
  // The card is white with little alpha. Text is as light as that white, and it must not move.
  assertEquals(Number(tokenColor(before, 'dark', 'card')!.alpha) < 1, true);
  for (const role of ['fg', 'card-fg', 'fluent-text-primary']) {
    assertEquals(
      hexAlphaOf(tokenColor(after, 'dark', role)!),
      hexAlphaOf(tokenColor(before, 'dark', role)!),
      role,
    );
  }
  assertEquals(result.adjustments.filter(({ scheme }) => scheme === 'dark'), []);
});

Deno.test('a role belongs to the grays of a theme by its name and its color', () => {
  const slate = new Color('oklch', [0.6, 0.04, 260]);
  const blue = new Color('oklch', [0.55, 0.2, 258]);
  const family = grayFamilyOf((role) => role === 'border' ? slate : undefined);
  const gray = (role: string, color = slate): boolean =>
    isGrayRole(role, color, family, [blue], () => undefined);
  for (
    const role of ['bg', 'card', 'muted-fg', 'border', 'studio-table-head', 'tactile-text-strong']
  ) {
    assertEquals(gray(role), true, role);
  }
  // The name says that the color has a meaning of its own, also when the color is a gray.
  for (
    const role of [
      'primary',
      'primary-fg',
      'on-hero',
      'success-text',
      'badge-solid-neutral-info-fg',
      'chart-3',
      'code-bg',
      'traffic-red',
    ]
  ) {
    assertEquals(gray(role), false, role);
  }
  // A strong color is no gray, whatever its name is, and a tint of the brand stays with the brand.
  assertEquals(gray('card', blue), false);
  // Blue on a blue-gray theme: a quiet track is one of the grays, and what is selected is not.
  const tint = new Color('oklch', [0.6, 0.06, 260]);
  assertEquals(gray('tabs-track', tint), true);
  assertEquals(gray('selected', tint), false);
  assertEquals(gray('selected'), true);
  assertEquals(
    ['slate-7', 'ns-red-12', 'chart-3', 'kpi-bg-1', 'aurora-1', 'card'].map(isRampStep),
    [
      true,
      true,
      false,
      false,
      false,
      false,
    ],
  );
});

Deno.test('colors that the application adds to the stylesheet stay as they are', async () => {
  const theme = (await loadAllPresetCss()).get('studio-cloud')!;
  const own = ':root {\n  --ns-bespoke: #dadada;\n  --ns-bespoke-fg: #222222;\n}\n';
  const settings = { gray: 'sand', tint: 'high', ground: 'deep' } as const;
  // An older stylesheet has no marks around the theme, so the two look the same there.
  for (
    const existingCss of [
      `${theme}\n${own}`,
      `/* netscript:managed-tokens:start */\n${theme}\n/* netscript:managed-tokens:end */\n${own}`,
    ]
  ) {
    const { changedTokens } = generateBrandTheme({ existingCss, ...settings });
    assertEquals(changedTokens.includes('--ns-muted'), true);
    assertEquals(changedTokens.filter((name) => name.includes('bespoke')), []);
  }
});

Deno.test('key figures follow the gray of a theme, unless each has a color of its own', async () => {
  const styles = await loadAllPresetCss();
  for (const [preset, follows] of [['studio-cloud', true], ['studio-playful', false]] as const) {
    const { changedTokens } = generateBrandTheme({
      existingCss: styles.get(preset)!,
      preset,
      gray: 'olive',
    });
    for (const tile of [1, 2, 3, 4]) {
      assertEquals(changedTokens.includes(`--ns-kpi-bg-${tile}`), follows, `${preset} ${tile}`);
    }
  }
});

Deno.test('the dark page of Studio Utility stays quiet in every hue', async () => {
  const css = (await loadAllPresetCss()).get('studio-utility')!;
  for (let hue = 0; hue < 360; hue += 15) {
    for (const [tint, most] of [['medium', 0.2], ['high', 0.42]] as const) {
      const tokens = resolveCssSchemeTokens(
        generateBrandTheme({ existingCss: css, gray: `hue-${hue}`, tint, ground: 'soft' }).css,
        'studio-utility',
      );
      const [lightness, chroma] = oklchOf(tokenColor(tokens, 'dark', 'bg')!);
      // The strongest color that sRGB has at this lightness and hue.
      let full = 0.4;
      while (!new Color('oklch', [lightness, full, hue]).inGamut('srgb')) full -= 0.001;
      assertEquals(chroma / full < most, true, `${tint} hue ${hue}: ${(chroma / full).toFixed(2)}`);
    }
  }
});

Deno.test('a quiet track of a blue-gray theme takes the new gray, with and without an own brand color', async () => {
  const existingCss = (await loadAllPresetCss()).get('studio-cloud')!;
  const track = (settings: { gray?: string; primary?: string }): number => {
    const css = generateBrandTheme({ existingCss, preset: 'studio-cloud', ...settings }).css;
    const [, , hue] = oklchOf(
      tokenColor(resolveCssSchemeTokens(css, 'studio-cloud'), 'light', 'tabs-track')!,
    );
    return Math.round(hue / 10) * 10;
  };
  assertEquals(track({ gray: 'slate' }), 260);
  assertEquals(track({ gray: 'slate', primary: '#7c3aed' }), 260);
  assertEquals(track({ primary: '#7c3aed' }), 290);
});
