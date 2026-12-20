import Color from 'npm:colorjs.io@0.5.2';
import { assertEquals } from '@std/assert';
import { TOKEN_PRESETS } from '../../token-config.ts';
import { type BrandThemeInput, generateBrandTheme } from '../../tokens.ts';
import { resolveCssColorExpression, sourceOver } from '../../src/tokens/theme/color-math.ts';
import { resolveSegmentedSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { segmentTokensCss } from '../../src/tokens/theme/generated-blocks.ts';
import {
  BRAND_RADIUS_PRESETS,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_TINT_LEVELS,
} from '../../src/tokens/theme/theme-contract.ts';
import contrastPairs from '../../tokens/contrast-pairs.json' with { type: 'json' };

const SCHEMES = ['light', 'dark'] as const;
/** Mixes per test. Set `NETSCRIPT_THEME_MIXES` and `NETSCRIPT_THEME_SEED` to search further. */
const MIXES = Number(Deno.env.get('NETSCRIPT_THEME_MIXES') ?? 96);
const SEED = Number(Deno.env.get('NETSCRIPT_THEME_SEED') ?? 20261219);

/** Repeatable random numbers from 0 to 1 (mulberry32), so a failing mix fails again. */
function randomNumbers(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let next = Math.imul(state ^ (state >>> 15), state | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

const sources = new Map<string, string>();
async function themeCss(id: string): Promise<string> {
  const known = sources.get(id);
  if (known) return known;
  const css = await Deno.readTextFile(
    new URL(`../../registry/theme/presets/${id}.css`, import.meta.url),
  );
  sources.set(id, css);
  return css;
}

/** Surfaces on which a badge can draw brand text over its brand tint. */
const BADGE_SURFACES = ['bg', 'surface', 'surface-raised', 'card', 'card-bg', 'muted'];

/**
 * Colors of one stylesheet, either as a current browser computes them or as one without `oklch()`
 * and `color-mix()`, which reads only the hex colors.
 */
function colorsOf(css: string, preset: string, scheme: typeof SCHEMES[number], hexOnly: boolean) {
  const segmented = segmentTokensCss(css);
  const map = resolveSegmentedSchemeTokens(
    hexOnly
      ? {
        ...segmented,
        generatedRules: segmented.generatedRules.filter((rule) => !rule.supportsLayer),
      }
      : segmented,
    preset,
  )[scheme];
  const known = new Map<string, Color | undefined>();
  return (role: string): Color | undefined => {
    if (!known.has(role)) {
      const value = map.nsTokens[role];
      known.set(
        role,
        value ? resolveCssColorExpression(value, map.customProps, scheme) : undefined,
      );
    }
    return known.get(role);
  };
}

type ColorOf = ReturnType<typeof colorsOf>;

/** Contrast of one registered pair, painted in its recorded order over the page. */
function ratioOf(color: ColorOf, foreground: string, layers: readonly string[]) {
  const page = color('bg');
  const ink = color(foreground);
  const paints = layers.map(color);
  if (!page || !ink || paints.some((paint) => !paint)) return undefined;
  const ground = paints.reduce<Color>((below, paint) => sourceOver(paint!, below), page);
  return {
    ratio: Color.contrast(sourceOver(ink, ground), ground, 'WCAG21'),
    key: [ink, ground].map((value) => value.toString({ format: 'hex' })).join(),
  };
}

Deno.test('random mixes of theme, brand color, surface settings, corners and font keep the contrast of every registered pair', async () => {
  const random = randomNumbers(SEED);
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  const hex = (): string =>
    '#' + [0, 0, 0].map(() => Math.floor(random() * 256).toString(16).padStart(2, '0')).join('');
  // Edges that random colors rarely reach.
  const edges = ['#000000', '#ffffff', '#ffff00', '#00ff00', '#0000ff', '#777777', '#fdfdfd'];
  const failures: string[] = [];
  let changedPairs = 0;

  for (let index = 0; index < MIXES; index++) {
    const preset = TOKEN_PRESETS[index % TOKEN_PRESETS.length];
    const primary = random() < 0.8 ? (random() < 0.2 ? pick(edges) : hex()) : undefined;
    const gray = random() < 0.7
      ? (random() < 0.2 ? `hue-${Math.floor(random() * 360)}` : pick(THEME_GRAY_NAMES))
      : undefined;
    const tint = random() < 0.6 ? pick(THEME_TINT_LEVELS) : undefined;
    const ground = random() < 0.7 ? pick(THEME_GROUND_PRESETS) : undefined;
    const mix: Omit<BrandThemeInput, 'existingCss'> = {
      preset: preset.id,
      ...(primary ? { primary } : {}),
      ...(primary && random() < 0.3 ? { primaryDark: hex() } : {}),
      ...(gray ? { gray } : {}),
      ...(tint ? { tint } : {}),
      ...(ground ? { ground } : {}),
      ...(random() < 0.5 ? { radius: pick(BRAND_RADIUS_PRESETS) } : {}),
      ...(random() < 0.5 ? { font: pick(['Inter', 'IBM Plex Sans', 'Georgia, serif']) } : {}),
    };
    const name = JSON.stringify(mix);
    const existingCss = await themeCss(preset.id);
    const result = generateBrandTheme({ existingCss, ...mix });

    assertEquals(result.contrast.failures, [], name);
    if (primary) assertEquals(result.lightPrimary, primary, `The brand color changed: ${name}`);
    if (mix.primaryDark) assertEquals(result.darkPrimary, mix.primaryDark, name);

    // Every theme alternates between the two kinds of browser.
    const hexOnly = Math.floor(index / TOKEN_PRESETS.length) % 2 === 1;
    for (const scheme of SCHEMES) {
      const before = colorsOf(existingCss, preset.id, scheme, hexOnly);
      const after = colorsOf(result.css, preset.id, scheme, hexOnly);
      if (primary) {
        const hovered = ratioOf(after, 'primary-fg', ['primary-hover']);
        if (!hovered || hovered.ratio < 4.5) {
          failures.push(`${hovered?.ratio.toFixed(2)} ${scheme} hovered button ${name}`);
        }
        for (const surface of BADGE_SURFACES) {
          const badge = ratioOf(after, 'primary-text', [surface, 'primary-subtle']);
          if (badge && badge.ratio < 4.5) {
            failures.push(`${badge.ratio.toFixed(2)} ${scheme} badge on ${surface} ${name}`);
          }
        }
      }
      for (const pair of contrastPairs.pairs) {
        if ('exemption' in pair) continue;
        if (pair.presets && !pair.presets.includes(preset.id)) continue;
        if (pair.schemes && !pair.schemes.includes(scheme)) continue;
        const next = ratioOf(after, pair.foreground, pair.background);
        const prev = ratioOf(before, pair.foreground, pair.background);
        // Pairs with the same two colors as in the shipped theme are covered by its own test.
        if (!next || next.key === prev?.key) continue;
        // A pair that already failed in the shipped theme is not a regression of this mix.
        if (prev && prev.ratio < pair.minimum) continue;
        changedPairs++;
        if (next.ratio < pair.minimum) {
          failures.push(`${next.ratio.toFixed(2)} ${scheme} ${pair.id} ${next.key} ${name}`);
        }
      }
    }
  }
  assertEquals(failures, []);
  // Guards against a check that silently stops looking.
  assertEquals(changedPairs > MIXES * 40, true, `${changedPairs} changed pairs`);
});
