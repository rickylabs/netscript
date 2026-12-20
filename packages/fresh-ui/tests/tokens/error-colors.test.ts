import { assert, assertEquals, assertThrows } from '@std/assert';
import { THEME_ERROR_PALETTES, TOKEN_PRESETS } from '../../token-config.ts';
import { hexAlphaOf, resolveCssColorExpression } from '../../src/tokens/theme/color-math.ts';
import { oklchOf } from '../../src/tokens/theme/contrast-shades.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { belongsToTheme } from '../../src/tokens/theme/css-contrast.ts';
import {
  ERROR_PALETTE_HUES,
  errorColorIsClose,
  isErrorRole,
} from '../../src/tokens/theme/error-colors.ts';
import { hueDistance } from '../../src/tokens/theme/gray-roles.ts';
import { generateBrandTheme } from '../../tokens.ts';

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

Deno.test('errors rotates error/destructive hues in both modes across all 24 themes without changing other roles', async () => {
  const allCss = await loadAllPresetCss();
  const failures: string[] = [];

  for (const { id, language } of TOKEN_PRESETS) {
    const css = allCss.get(id)!;
    const before = resolveCssSchemeTokens(css, id);

    for (const palette of THEME_ERROR_PALETTES) {
      const targetHue = ERROR_PALETTE_HUES[palette];
      const result = generateBrandTheme({ existingCss: css, preset: id, errors: palette });
      assertEquals(result.errors, palette);
      // Recommendations use the fill after rotation. Contrast repairs can change the text
      // on that fill, but should not change the fill itself.
      assert(!result.adjustments.some(({ role }) => role === 'destructive'), `${id} ${palette}`);
      assertEquals(result.contrast.failures, [], `${id} ${palette} contrast failures`);
      const after = resolveCssSchemeTokens(result.css, id);

      for (const scheme of ['light', 'dark'] as const) {
        for (const [role, prevExpr] of Object.entries(before[scheme].nsTokens)) {
          const nextExpr = after[scheme].nsTokens[role];
          if (!isErrorRole(role) || !belongsToTheme(role, scheme, language)) {
            if (nextExpr !== prevExpr) {
              failures.push(`${id}/${scheme} ${palette}: non-error role ${role} changed`);
            }
            continue;
          }
          const prevColor = resolveCssColorExpression(prevExpr, before[scheme].customProps, scheme);
          const nextColor = resolveCssColorExpression(nextExpr, after[scheme].customProps, scheme);
          if (!prevColor || !nextColor) continue;
          const [, prevChroma] = oklchOf(prevColor);
          if (prevChroma < 0.015) continue;
          const [, nextChroma, nextHue] = oklchOf(nextColor);
          if (nextChroma < 0.005 || hueDistance(nextHue, targetHue) > 12) {
            failures.push(
              `${id}/${scheme} ${palette} ${role}: hue=${nextHue.toFixed(1)} chroma=${
                nextChroma.toFixed(3)
              } (expected ~${targetHue})`,
            );
          }
        }

        // Chart and code roles never change.
        for (const preserved of ['chart-1', 'chart-2', 'code-syntax-keyword', 'bg', 'primary']) {
          const prevVal = before[scheme].nsTokens[preserved];
          if (!prevVal) continue;
          const prevColor = resolveCssColorExpression(prevVal, before[scheme].customProps, scheme);
          const nextColor = resolveCssColorExpression(
            after[scheme].nsTokens[preserved],
            after[scheme].customProps,
            scheme,
          );
          if (prevColor && nextColor) {
            assertEquals(
              hexAlphaOf(nextColor),
              hexAlphaOf(prevColor),
              `${id}/${scheme} ${palette} ${preserved}`,
            );
          }
        }
      }
    }
  }

  assertEquals(failures, []);
});

Deno.test('errorColorIsClose detects normal and red-green vision collisions without flagging distant brand colors', () => {
  const defaultError = '#ce2c31';
  // Direct / normal vision collisions with red errors.
  assert(errorColorIsClose('#ce2c31', defaultError), 'exact red');
  assert(errorColorIsClose('#dc2626', defaultError), 'bright red');
  assert(errorColorIsClose('#d13415', defaultError), 'warm red');
  assert(errorColorIsClose('#be123c', defaultError), 'crimson');
  assert(errorColorIsClose('#ea580c', defaultError), 'orange');

  // Red-green color vision deficiency collisions (deuteranopia).
  assert(errorColorIsClose('#15803d', defaultError), 'forest green collides under deuteranopia');
  assert(errorColorIsClose('#65a30d', defaultError), 'olive green collides under deuteranopia');

  // Clearly separated brand colors (and neutral grays) are not flagged.
  assert(!errorColorIsClose('#0f7a5a', defaultError), 'emerald/teal');
  assert(!errorColorIsClose('#2563eb', defaultError), 'blue');
  assert(!errorColorIsClose('#4f46e5', defaultError), 'indigo');
  assert(!errorColorIsClose('#7c3aed', defaultError), 'purple');
  assert(!errorColorIsClose('#0891b2', defaultError), 'cyan');
  assert(!errorColorIsClose('#475569', defaultError), 'slate gray');
  assert(!errorColorIsClose('#202020', defaultError), 'near black');

  // Switching to suggested alternative resolves the collision.
  assert(errorColorIsClose('#777777', '#bd318d'), 'gray can resemble magenta');
  assert(!errorColorIsClose('#dc2626', '#bf238e'), 'red primary vs magenta error');

  // Invalid palette rejected.
  assertThrows(
    () =>
      generateBrandTheme({
        existingCss: ':root { --ns-bg: #fff; --ns-fg: #000; --ns-ring: #000; }',
        // @ts-expect-error testing runtime validation
        errors: 'purple',
      }),
    Error,
    'expected one of orange, crimson, magenta',
  );
});

Deno.test('error suggestions consider both modes and stop at the most distinct palette', async () => {
  const preset = 'studio-cloud';
  const existingCss = (await loadAllPresetCss()).get(preset)!;
  for (const primary of ['#dc2626', '#0f7a5a', '#be123c', '#db2777']) {
    for (const errors of [undefined, ...THEME_ERROR_PALETTES]) {
      const first = generateBrandTheme({ existingCss, preset, primary, errors });
      if (!first.suggestedErrors) continue;
      assert(first.similarErrors?.length);
      assert(first.suggestedErrors !== errors);
      const next = generateBrandTheme({
        existingCss,
        preset,
        primary,
        errors: first.suggestedErrors,
      });
      assertEquals(next.suggestedErrors, undefined, primary);
    }
  }
  const dark = generateBrandTheme({ existingCss, preset, primaryDark: '#dc2626' });
  assertEquals(dark.similarErrors, ['dark']);
});

Deno.test('a suggested error color never leads to another suggestion on a shipped theme', async () => {
  for (const [preset, existingCss] of await loadAllPresetCss()) {
    const input = { existingCss, preset, primary: '#dc2626', primaryDark: '#0f7a5a' };
    const { suggestedErrors } = generateBrandTheme(input);
    if (!suggestedErrors) continue;
    const next = generateBrandTheme({ ...input, errors: suggestedErrors });
    assertEquals(next.suggestedErrors, undefined, `${preset}: ${suggestedErrors}`);
  }
});
