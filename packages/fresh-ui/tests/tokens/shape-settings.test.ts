import Color from 'npm:colorjs.io@0.5.2';
import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  formatThemeCode,
  parseThemeCode,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  TOKEN_PRESETS,
} from '../../token-config.ts';
import { BRAND_RADIUS_KNOBS } from '../../src/tokens/theme/brand-inputs.ts';
import {
  hexAlphaOf,
  resolveCssColorExpression,
  sourceOver,
} from '../../src/tokens/theme/color-math.ts';
import { oklchOf } from '../../src/tokens/theme/contrast-shades.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { resolveCustomProperty } from '../../src/tokens/theme/font-roles.ts';
import { BORDER_WIDTH_VALUES, DENSITY_ROLE_TABLES } from '../../src/tokens/theme/shape-roles.ts';
import { generateBrandTheme, stripBrandThemeBlock } from '../../tokens.ts';
import type { BrandThemeInput, CssTokenScheme } from '../../tokens.ts';

const SCHEMES = ['light', 'dark'] as const;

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

/** Collect all `--ns-*` custom properties read by registry components, styles, and islands. */
let componentReadPropsCache: Set<string> | undefined;
async function loadComponentReadProps(): Promise<Set<string>> {
  if (componentReadPropsCache) return componentReadPropsCache;
  const props = new Set<string>();
  async function walk(dir: URL): Promise<void> {
    for await (const entry of Deno.readDir(dir)) {
      const next = new URL(`${entry.name}${entry.isDirectory ? '/' : ''}`, dir);
      if (entry.isDirectory) {
        if (entry.name === 'presets') continue;
        await walk(next);
      } else if (entry.name.endsWith('.css')) {
        const text = await Deno.readTextFile(next);
        for (const match of text.matchAll(/var\(\s*(--ns-[a-z0-9-]+)/g)) {
          props.add(match[1]);
        }
      }
    }
  }
  await walk(new URL('../../registry/components/', import.meta.url));
  await walk(new URL('../../registry/styles/', import.meta.url));
  await walk(new URL('../../registry/islands/', import.meta.url));
  componentReadPropsCache = props;
  return props;
}

function resolveColor(
  resolved: ReturnType<typeof resolveCssSchemeTokens>,
  scheme: CssTokenScheme,
  role: string,
): Color | undefined {
  const value = resolved[scheme].nsTokens[role];
  return value ? resolveCssColorExpression(value, resolved[scheme].customProps, scheme) : undefined;
}

function changedPropsOf(
  before: ReturnType<typeof resolveCssSchemeTokens>,
  after: ReturnType<typeof resolveCssSchemeTokens>,
  scheme: CssTokenScheme,
): string[] {
  const keys = new Set([
    ...Object.keys(before[scheme].customProps),
    ...Object.keys(after[scheme].customProps),
  ]);
  const changed: string[] = [];
  for (const key of keys) {
    if (before[scheme].customProps[key] !== after[scheme].customProps[key]) {
      changed.push(key);
    }
  }
  return changed;
}

/** The frame of a card or of a figure card, which a few settings can close. */
const FRAME_ROLE =
  /^--ns-(?:card-border-(?:top|side|bottom)|kpi-(?:border(?:-top|-right|-bottom|-left)?|first-left|gap|pad-x))$/;

function isAllowedRoleForSetting(setting: string, prop: string): boolean {
  if (FRAME_ROLE.test(prop)) {
    return ['corners', 'cardCorners', 'shadows', 'borders', 'lines'].includes(setting);
  }
  switch (setting) {
    case 'corners':
      return /radius/.test(prop);
    case 'cardCorners':
      return /^--ns-(?:radius-(?:card|lg|xl|2xl)|(?:studio-)?table-row-radius|(?:studio-)?topbar-radius|cupertino-radius-(?:container|sheet)|liquid-radius-(?:platter|window|sheet|group|row)|bloom-radius-(?:card|card-large|widget)|tonal-radius-(?:small|medium|large|extra-large))$/
        .test(
          prop,
        );
    case 'buttonCorners':
      return /^--ns-(?:radius-(?:control|badge|sm)|(?:studio-)?nav-radius|(?:studio-)?tabs(?:-item)?-radius|bloom-radius-(?:capsule|small)|liquid-radius-item|tonal-radius-(?:tiny|minimum))$/
        .test(
          prop,
        );
    case 'fieldCorners':
      return /^--ns-(?:radius-(?:input|checkbox|md)|studio-radius-checkbox|liquid-radius-field|tonal-radius-extra-small)$/
        .test(
          prop,
        );
    case 'density':
      return prop in DENSITY_ROLE_TABLES.comfortable;
    case 'shadows':
      return /(?:shadow|effect-[ld]-control-shadow|liquid-effect-shadow)/.test(prop);
    case 'borders':
      return prop === '--ns-border-width';
    case 'lines':
      if (prop === '--ns-frame') return true;
      return /(?:border|line|rule|divider|outline|edge|stroke|hairline)/.test(prop) &&
        !/(?:input|control|field|ring|key|tooltip|underline|bevel|button)/.test(prop);
    default:
      return false;
  }
}

const SHAPE_SETTINGS: ReadonlyArray<
  { readonly key: keyof BrandThemeInput; readonly values: readonly string[] }
> = [
  { key: 'corners', values: THEME_CORNER_PRESETS },
  { key: 'cardCorners', values: THEME_CORNER_PRESETS },
  { key: 'buttonCorners', values: THEME_CORNER_PRESETS },
  { key: 'fieldCorners', values: THEME_CORNER_PRESETS },
  { key: 'density', values: THEME_DENSITY_PRESETS },
  { key: 'shadows', values: THEME_SHADOW_PRESETS },
  { key: 'borders', values: THEME_BORDER_PRESETS },
  { key: 'lines', values: THEME_LINE_PRESETS },
];

type GeneratedEntry = {
  readonly before: ReturnType<typeof resolveCssSchemeTokens>;
  readonly after: ReturnType<typeof resolveCssSchemeTokens>;
  readonly css: string;
  readonly failures: ReturnType<typeof generateBrandTheme>['contrast']['failures'];
};
const matrixCache = new Map<string, GeneratedEntry>();
async function getMatrixEntry(
  id: string,
  key: keyof BrandThemeInput,
  value: string,
): Promise<GeneratedEntry> {
  const cacheKey = `${id}:${String(key)}:${value}`;
  const cached = matrixCache.get(cacheKey);
  if (cached) return cached;
  const allCss = await loadAllPresetCss();
  const baseCss = allCss.get(id)!;
  const before = resolveCssSchemeTokens(baseCss, id);
  const res = generateBrandTheme(
    { existingCss: baseCss, preset: id, [key]: value } as BrandThemeInput,
  );
  const entry: GeneratedEntry = {
    before,
    after: resolveCssSchemeTokens(res.css, id),
    css: res.css,
    failures: res.contrast.failures,
  };
  matrixCache.set(cacheKey, entry);
  return entry;
}

Deno.test('all 24 themes x every value of each shape setting x light and dark: role isolation, contrast, idempotency, CRLF, and reset', async () => {
  const allCss = await loadAllPresetCss();

  for (const { id } of TOKEN_PRESETS) {
    const baseCss = allCss.get(id)!;
    for (const { key, values } of SHAPE_SETTINGS) {
      for (const value of values) {
        const first = await getMatrixEntry(id, key, value);
        assertEquals(first.failures, [], `${id} ${key}=${value} contrast`);

        for (const scheme of SCHEMES) {
          const changed = changedPropsOf(first.before, first.after, scheme);
          const unexpected = changed.filter((prop) => !isAllowedRoleForSetting(key, prop));
          assertEquals(
            unexpected,
            [],
            `${id}/${scheme} ${key}=${value} unexpectedly changed: ${unexpected.join(', ')}`,
          );
        }

        // Running twice gives the exact same CSS block.
        const second = generateBrandTheme({
          existingCss: first.css,
          preset: id,
          [key]: value,
        } as BrandThemeInput);
        assertEquals(second.css, first.css, `${id} ${key}=${value} idempotency`);

        // --reset restores the original theme stylesheet.
        assertEquals(stripBrandThemeBlock(first.css), baseCss, `${id} ${key}=${value} reset`);
      }
    }

    // CRLF preservation with all shape settings combined.
    const crlfBase = baseCss.replaceAll('\n', '\r\n');
    const crlfResult = generateBrandTheme({
      existingCss: crlfBase,
      preset: id,
      corners: 'large',
      buttonCorners: 'round',
      density: 'compact',
      shadows: 'offset',
      borders: 'thick',
      lines: 'ink',
    });
    assertEquals(crlfResult.contrast.failures, [], `${id} combined CRLF contrast`);
    assert(crlfResult.css.includes('\r\n'), `${id} keeps CRLF`);
    assertEquals(
      crlfResult.css.replaceAll('\r\n', '').includes('\n'),
      false,
      `${id} has no bare LF`,
    );
    assertEquals(stripBrandThemeBlock(crlfResult.css), crlfBase, `${id} CRLF reset`);
  }
});

Deno.test('density: every v2 theme with its own sourceDensity stays unchanged, and KPI/text sizes stay untouched', async () => {
  const allCss = await loadAllPresetCss();
  const densityProps = Object.keys(DENSITY_ROLE_TABLES.comfortable);

  for (const preset of TOKEN_PRESETS) {
    const baseCss = allCss.get(preset.id)!;
    const before = resolveCssSchemeTokens(baseCss, preset.id);
    const ownDensity = preset.sourceDensity.toLowerCase() as typeof THEME_DENSITY_PRESETS[number];
    const result = generateBrandTheme({
      existingCss: baseCss,
      preset: preset.id,
      density: ownDensity,
    });
    const after = resolveCssSchemeTokens(result.css, preset.id);

    // Every v2 theme matches its sourceDensity table to the pixel.
    // ns-one uses legacy rem spacing and therefore intentionally differs from studio-cloud's px table.
    if (preset.id !== 'ns-one') {
      for (const scheme of SCHEMES) {
        for (const prop of densityProps) {
          assertEquals(
            resolveCustomProperty(prop, after[scheme].customProps),
            resolveCustomProperty(prop, before[scheme].customProps),
            `${preset.id}/${scheme} ${ownDensity} ${prop}`,
          );
        }
      }
    }

    // Changing to another density never touches KPI or text-size tokens.
    const other = ownDensity === 'airy' ? 'dense' : 'airy';
    const changed = generateBrandTheme({
      existingCss: baseCss,
      preset: preset.id,
      density: other,
    });
    const afterOther = resolveCssSchemeTokens(changed.css, preset.id);
    for (const prop of Object.keys(before.light.customProps)) {
      if (prop.startsWith('--ns-studio-kpi-') || prop.startsWith('--ns-text-')) {
        assertEquals(
          afterOther.light.customProps[prop],
          before.light.customProps[prop],
          `${preset.id} density=${other} must not change ${prop}`,
        );
      }
    }
  }
});

Deno.test('corners: checkbox never becomes circular, nested inner corners subtract padding, and topbar only rounds when floating', async () => {
  const allCss = await loadAllPresetCss();
  for (const { id } of TOKEN_PRESETS) {
    const baseCss = allCss.get(id)!;
    const before = resolveCssSchemeTokens(baseCss, id);
    const floats = Number.parseFloat(before.light.nsTokens['topbar-radius'] ?? '0') > 0;

    for (const preset of THEME_CORNER_PRESETS) {
      const result = generateBrandTheme({ existingCss: baseCss, preset: id, corners: preset });
      const after = resolveCssSchemeTokens(result.css, id);

      // Checkbox never exceeds 6px (never a circle).
      const checkboxPx = Number.parseFloat(after.light.nsTokens['radius-checkbox']);
      assert(checkboxPx <= 6, `${id} corners=${preset} checkbox=${checkboxPx}px`);
      if ('studio-radius-checkbox' in after.light.nsTokens) {
        assert(
          Number.parseFloat(after.light.nsTokens['studio-radius-checkbox']) <= 6,
          `${id} corners=${preset} studio-radius-checkbox`,
        );
      }

      // Top bar rounds only when it floats in the theme (studio-cloud).
      if ('topbar-radius' in before.light.nsTokens) {
        if (!floats) {
          assertEquals(
            after.light.nsTokens['topbar-radius'],
            before.light.nsTokens['topbar-radius'],
            `${id} non-floating topbar stays 0px`,
          );
        } else if (preset !== 'sharp') {
          assert(
            Number.parseFloat(after.light.nsTokens['topbar-radius']) > 0,
            `${id} floating topbar rounds for ${preset}`,
          );
        }
      }

      // Tabs inner item corner subtracts tabs padding when not pill/sharp.
      if ('tabs-radius' in after.light.nsTokens && 'tabs-item-radius' in after.light.nsTokens) {
        const outer = Number.parseFloat(after.light.nsTokens['tabs-radius']);
        const inner = Number.parseFloat(after.light.nsTokens['tabs-item-radius']);
        const pad = Number.parseFloat(before.light.nsTokens['tabs-pad'] ?? '0');
        if (outer > 0 && outer < 999) {
          assertEquals(inner, Math.max(0, outer - pad), `${id} corners=${preset} tabs inner`);
        }
      }
    }
  }
});

Deno.test('card-corners, button-corners, and field-corners win over corners in any theme code order', async () => {
  const allCss = await loadAllPresetCss();
  const baseCss = allCss.get('studio-cloud')!;

  const codeA =
    'ns2_studio-cloud.corners-sharp.card-corners-round.button-corners-large.field-corners-small';
  const codeB =
    'ns2_studio-cloud.field-corners-small.button-corners-large.card-corners-round.corners-sharp';
  const parsedA = parseThemeCode(codeA);
  const parsedB = parseThemeCode(codeB);
  assertEquals(parsedA, parsedB);
  assertEquals(formatThemeCode(parsedB), codeA);

  const result = generateBrandTheme({
    existingCss: baseCss,
    preset: 'studio-cloud',
    corners: parsedA.settings.corners,
    cardCorners: parsedA.settings['card-corners'],
    buttonCorners: parsedA.settings['button-corners'],
    fieldCorners: parsedA.settings['field-corners'],
  });
  const resolved = resolveCssSchemeTokens(result.css, 'studio-cloud');
  assertEquals(resolved.light.nsTokens['radius-card'], '28px');
  assertEquals(resolved.light.nsTokens['radius-control'], '10px');
  assertEquals(resolved.light.nsTokens['radius-badge'], '9999px');
  assertEquals(resolved.light.nsTokens['radius-input'], '4px');
  assertEquals(resolved.light.nsTokens['radius-checkbox'], '2px');
  // Avatar has no part override, so it keeps `corners-sharp` (0px).
  assertEquals(resolved.light.nsTokens['radius-avatar'], '0px');
});

Deno.test('--radius maps to --corners, matches BRAND_RADIUS_KNOBS, and rejects combination with --corners', async () => {
  const allCss = await loadAllPresetCss();
  const baseCss = allCss.get('ns-one')!;
  const pairs = [
    ['sharp', 'sharp'],
    ['default', 'medium'],
    ['soft', 'large'],
  ] as const;

  for (const [radius, corners] of pairs) {
    const viaRadius = generateBrandTheme({ existingCss: baseCss, preset: 'ns-one', radius });
    const viaCorners = generateBrandTheme({ existingCss: baseCss, preset: 'ns-one', corners });
    assertEquals(viaRadius.css, viaCorners.css);
    assertEquals(viaRadius.radius, radius);
    assertEquals(viaRadius.corners, corners);

    const resolved = resolveCssSchemeTokens(viaRadius.css, 'ns-one');
    for (const [prop, expected] of Object.entries(BRAND_RADIUS_KNOBS[radius])) {
      assertEquals(resolved.light.customProps[prop], expected, `ns-one --radius ${radius} ${prop}`);
    }
  }

  assertThrows(
    () =>
      generateBrandTheme({
        existingCss: baseCss,
        preset: 'ns-one',
        radius: 'soft',
        corners: 'large',
      }),
    Error,
    'Choose either --corners or --radius, not both.',
  );
});

Deno.test('shadows: blurred shadow takes gray hue and alpha; dark offset and block shadows reach 1.5:1 on page', async () => {
  const allCss = await loadAllPresetCss();

  // Blurred shadows take the hue of --gray (~12% light, ~45% dark).
  const sandFloat = generateBrandTheme({
    existingCss: allCss.get('studio-utility')!,
    preset: 'studio-utility',
    gray: 'sand',
    shadows: 'float',
  });
  const resolvedFloat = resolveCssSchemeTokens(sandFloat.css, 'studio-utility');
  const lightShadow = resolveColor(resolvedFloat, 'light', 'shadow-color')!;
  const darkShadow = resolveColor(resolvedFloat, 'dark', 'shadow-color')!;
  assert(Math.abs(Number(lightShadow.alpha) - 0.12) < 0.02, `light alpha=${lightShadow.alpha}`);
  assert(Math.abs(Number(darkShadow.alpha) - 0.45) < 0.02, `dark alpha=${darkShadow.alpha}`);
  const [, lightC, lightH] = oklchOf(lightShadow);
  assert(lightC > 0.005 && Math.abs(lightH - 85) < 10, `sand hue=${lightH} C=${lightC}`);

  // Dark offset and block shadows must reach at least 1.5:1 against the page across all 24 themes.
  for (const { id } of TOKEN_PRESETS) {
    for (const shadows of ['offset', 'block'] as const) {
      const res = generateBrandTheme({ existingCss: allCss.get(id)!, preset: id, shadows });
      const resolved = resolveCssSchemeTokens(res.css, id);
      for (const scheme of SCHEMES) {
        const bg = resolveColor(resolved, scheme, 'bg')!;
        const sc = resolveColor(resolved, scheme, 'shadow-color')!;
        const ratio = Color.contrast(sourceOver(sc, bg), bg, 'WCAG21');
        assert(
          ratio >= 1.5,
          `${id}/${scheme} shadows=${shadows} contrast=${ratio.toFixed(2)}:1 < 1.5:1`,
        );
      }
    }
  }
});

Deno.test('lines: quiet, clear, and ink scale border contrast while keeping input/control borders >= 3:1', async () => {
  const allCss = await loadAllPresetCss();
  for (const { id } of TOKEN_PRESETS) {
    const baseCss = allCss.get(id)!;
    const ratios = new Map<string, number>();
    for (const lines of THEME_LINE_PRESETS) {
      const res = generateBrandTheme({
        existingCss: baseCss,
        preset: id,
        gray: 'sand',
        lines,
      });
      assertEquals(res.contrast.failures, [], `${id} lines=${lines} contrast`);
      const resolved = resolveCssSchemeTokens(res.css, id);
      for (const scheme of SCHEMES) {
        const bg = resolveColor(resolved, scheme, 'bg')!;
        const card = sourceOver(resolveColor(resolved, scheme, 'card')!, bg);
        const border = sourceOver(resolveColor(resolved, scheme, 'border')!, card);
        const ratio = Color.contrast(border, card, 'WCAG21');
        ratios.set(`${scheme}:${lines}`, ratio);

        const control = resolveColor(resolved, scheme, 'border-control');
        if (control) {
          assert(
            Color.contrast(sourceOver(control, card), card, 'WCAG21') >= 3,
            `${id}/${scheme} lines=${lines} border-control < 3:1`,
          );
        }
      }
    }
    for (const scheme of SCHEMES) {
      const quiet = ratios.get(`${scheme}:quiet`)!;
      const clear = ratios.get(`${scheme}:clear`)!;
      const ink = ratios.get(`${scheme}:ink`)!;
      assert(
        quiet >= 1.1 && quiet < clear && clear < ink,
        `${id}/${scheme} expected quiet (${quiet.toFixed(2)}) < clear (${
          clear.toFixed(2)
        }) < ink (${ink.toFixed(2)})`,
      );
    }
  }
});

Deno.test('every setting value changes at least one component-read token except when the theme already has that value', async () => {
  const allCss = await loadAllPresetCss();
  const componentProps = await loadComponentReadProps();

  const normalizeLength = (val: string | undefined): string => {
    if (!val) return '';
    const trimmed = val.trim();
    if (trimmed === '0') return '0px';
    return trimmed;
  };
  const sameValue = (
    prop: string,
    before: ReturnType<typeof resolveCssSchemeTokens>,
    after: ReturnType<typeof resolveCssSchemeTokens>,
    scheme: CssTokenScheme,
  ): boolean => {
    const bRaw = resolveCustomProperty(prop, before[scheme].customProps);
    const aRaw = resolveCustomProperty(prop, after[scheme].customProps);
    if (normalizeLength(bRaw) === normalizeLength(aRaw)) return true;
    const bCol = bRaw
      ? resolveCssColorExpression(bRaw, before[scheme].customProps, scheme)
      : undefined;
    const aCol = aRaw
      ? resolveCssColorExpression(aRaw, after[scheme].customProps, scheme)
      : undefined;
    if (bCol && aCol && hexAlphaOf(bCol) === hexAlphaOf(aCol)) return true;
    return false;
  };

  const noOps: Record<string, string[]> = {};

  for (const { key, values } of SHAPE_SETTINGS) {
    for (const value of values) {
      const unchangedThemes: string[] = [];
      for (const { id } of TOKEN_PRESETS) {
        const { before, after } = await getMatrixEntry(id, key, value);

        let anyComponentChange = false;
        for (const scheme of SCHEMES) {
          for (const prop of componentProps) {
            if (!(prop in after[scheme].customProps)) continue;
            if (!sameValue(prop, before, after, scheme)) {
              anyComponentChange = true;
              break;
            }
          }
          if (anyComponentChange) break;
        }
        if (!anyComponentChange) unchangedThemes.push(id);
      }
      if (unchangedThemes.length > 0) {
        noOps[`${key}=${value}`] = unchangedThemes;
      }
    }
  }

  // Every no-op must be a theme that already has that exact value:
  // 1. Borders: thin (1px) on the 21 1px themes; medium (1.5px) on studio-workshop; thick (2px) on brutal and pixel.
  const expectedThin = TOKEN_PRESETS.filter((p) =>
    !['studio-workshop', 'brutal', 'pixel'].includes(p.id)
  ).map((p) => p.id);
  assertEquals(noOps['borders=thin'], expectedThin);
  assertEquals(noOps['borders=medium'], ['studio-workshop']);
  assertEquals(noOps['borders=thick'], ['brutal', 'pixel']);
  assertEquals(BORDER_WIDTH_VALUES.thin, '1px');

  // 2. Density: every v2 theme matches its own sourceDensity table.
  for (const density of THEME_DENSITY_PRESETS) {
    const expected = TOKEN_PRESETS.filter((p) =>
      p.id !== 'ns-one' && p.sourceDensity.toLowerCase() === density
    ).map((p) => p.id);
    assertEquals(noOps[`density=${density}`], expected, `density=${density} no-ops`);
  }

  // 3. Corners / part-corners: only themes that already have those exact corner values.
  // 4. Shadows and lines: no unexpected no-ops.
  for (const [entry, themes] of Object.entries(noOps)) {
    if (entry.startsWith('borders=') || entry.startsWith('density=')) continue;
    for (const themeId of themes) {
      const before = resolveCssSchemeTokens(allCss.get(themeId)!, themeId);
      const resolvedOf = (prop: string) => resolveCustomProperty(prop, before.light.customProps);
      if (entry === 'cardCorners=sharp') {
        assertEquals(resolvedOf('--ns-radius-card'), '0px', `${themeId} already sharp card`);
      } else if (entry === 'buttonCorners=sharp') {
        assertEquals(resolvedOf('--ns-radius-control'), '0px', `${themeId} already sharp button`);
      } else if (entry === 'fieldCorners=sharp') {
        assertEquals(resolvedOf('--ns-radius-input'), '0px', `${themeId} already sharp field`);
      } else if (entry === 'corners=sharp') {
        assertEquals(resolvedOf('--ns-radius-card'), '0px', `${themeId} already sharp`);
        assertEquals(resolvedOf('--ns-radius-control'), '0px', `${themeId} already sharp`);
        assertEquals(resolvedOf('--ns-radius-input'), '0px', `${themeId} already sharp`);
      } else if (entry === 'cardCorners=medium') {
        assertEquals(resolvedOf('--ns-radius-card'), '8px', `${themeId} already 8px card`);
      } else if (entry === 'cardCorners=large') {
        assertEquals(resolvedOf('--ns-radius-card'), '20px', `${themeId} already 20px card`);
      } else if (entry === 'fieldCorners=medium') {
        assertEquals(resolvedOf('--ns-radius-input'), '6px', `${themeId} already 6px field`);
      } else if (entry === 'fieldCorners=small') {
        assertEquals(resolvedOf('--ns-radius-input'), '4px', `${themeId} already 4px field`);
      } else if (entry === 'fieldCorners=large') {
        assertEquals(resolvedOf('--ns-radius-input'), '10px', `${themeId} already 10px field`);
      } else if (entry === 'buttonCorners=small') {
        assertEquals(resolvedOf('--ns-radius-control'), '4px', `${themeId} already 4px btn`);
      } else if (entry === 'buttonCorners=medium') {
        assertEquals(resolvedOf('--ns-radius-control'), '6px', `${themeId} already 6px btn`);
      } else if (entry === 'buttonCorners=large') {
        assertEquals(resolvedOf('--ns-radius-control'), '10px', `${themeId} already 10px btn`);
      } else {
        throw new Error(`Unexpected no-op: ${entry} on ${themeId}`);
      }
    }
  }
});

Deno.test('shadows: a question and an approval in a conversation have the shadow of a card', async () => {
  const shadowOf = async (component: string): Promise<string | undefined> => {
    const file = new URL(`../../registry/components/ui/${component}.css`, import.meta.url);
    const [root] = (await Deno.readTextFile(file)).match(
      new RegExp(`^\\.ns-${component} \\{[^}]*\\}`, 'm'),
    ) ?? [];
    return root?.match(/box-shadow: ([^;]+);/)?.[1];
  };
  const card = await shadowOf('card');
  assertEquals(card, 'var(--ns-shadow-xs)');
  assertEquals(await shadowOf('questionnaire'), card);
  assertEquals(await shadowOf('tool-approval-card'), card);
});

Deno.test('round corners and shadows give a closed frame to cards that have only a line above them', async () => {
  const css = await loadAllPresetCss();
  const roles = (id: string, input: Omit<BrandThemeInput, 'existingCss' | 'preset'>) => {
    const result = generateBrandTheme({ existingCss: css.get(id)!, preset: id, ...input });
    const props = resolveCssSchemeTokens(result.css, id).light.customProps;
    return (role: string) => resolveCustomProperty(`--ns-${role}`, props);
  };
  const open = roles('studio-atelier', { lines: 'quiet' });
  assertEquals([open('card-border-side'), open('kpi-border-left'), open('kpi-pad-x')], [
    '0px',
    '0px',
    '0px',
  ]);
  for (
    const input of [{ corners: 'medium' }, { cardCorners: 'small' }, { shadows: 'float' }] as const
  ) {
    const role = roles('studio-atelier', input);
    for (
      const side of ['card-border-side', 'card-border-bottom', 'kpi-border-left', 'kpi-first-left']
    ) {
      assertEquals(role(side), '1px', `${JSON.stringify(input)} ${side}`);
    }
    assertEquals([role('kpi-pad-x'), role('kpi-gap')], ['28px', '16px']);
  }
  // A sharp corner, a shadow only on menus and no shadow leave the line as it is.
  for (const input of [{ corners: 'sharp' }, { shadows: 'menus' }, { shadows: 'none' }] as const) {
    assertEquals(roles('studio-atelier', input)('card-border-side'), '0px');
  }
  // Figures without a gap between them stand apart.
  const ledger = roles('studio-ledger', { corners: 'large' });
  assertEquals([ledger('kpi-gap'), ledger('kpi-border-left')], ['12px', '1px']);
  const thick = roles('studio-utility', { borders: 'thick' });
  assertEquals([thick('card-border-top'), thick('card-border-side')], ['2px', '0px']);
});

Deno.test('clear and ink lines give borderless cards and figures a visible frame in both modes', async () => {
  const css = await loadAllPresetCss();
  for (const preset of ['studio-cloud', 'bloom', 'liquid']) {
    for (const lines of THEME_LINE_PRESETS) {
      const result = generateBrandTheme({
        existingCss: css.get(preset)!,
        preset,
        lines,
        shadows: 'none',
      });
      const tokens = resolveCssSchemeTokens(result.css, preset);
      for (const scheme of ['light', 'dark'] as const) {
        const role = (name: string) =>
          resolveCustomProperty(`--ns-${name}`, tokens[scheme].customProps);
        const label = `${preset} ${lines} ${scheme}`;
        for (
          const side of [
            'card-border-top',
            'card-border-side',
            'card-border-bottom',
            'kpi-border-left',
          ]
        ) {
          assertEquals(role(side), lines === 'quiet' ? '0px' : '1px', `${label} ${side}`);
        }
        if (lines === 'quiet') continue;
        for (const name of ['card-border', 'kpi-border']) {
          assertEquals(Number(resolveColor(tokens, scheme, name)?.alpha), 1, `${label} ${name}`);
          if (preset === 'studio-cloud') assertEquals(role(name), role('border'), label);
        }
      }
    }
  }
});
