import Color from 'npm:colorjs.io@0.5.2';
import { pairs, roleRegistry } from '../assets/quality.generated.ts';
import { TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import {
  collectReferencedCustomProps,
  hexAlphaOf,
  hexOf,
  mixOklab,
  mixWithTransparent,
  resolveCssColorExpression,
  sourceOver,
  toSrgb,
} from './color-math.ts';
import {
  closestShade,
  CONTRAST_MARGIN,
  leastContrast,
  oklchOf,
  readableOn,
  ROUNDING_LOSS,
} from './contrast-shades.ts';
import { belongsToTheme } from './css-contrast.ts';
import { AREA_SELECTOR_SUFFIXES } from './css-syntax.ts';
import { grayFamilyOf, isGrayRole, isRampStep } from './gray-roles.ts';
import { type ColorOfRole, correctRegisteredPairs } from './registered-pairs.ts';
import type {
  BrandColorAdjustment,
  CssTokenScheme,
  ThemeAreaName,
  ThemeAreaSurface,
} from './theme-contract.ts';

const WHITE = new Color('srgb', [1, 1, 1]);
const BLACK = new Color('srgb', [0, 0, 0]);
const INK = new Color('srgb', [0.07, 0.07, 0.08]);

/** A value that is only a reference to another `--ns-*` role. */
const REFERENCE = /^\s*var\(\s*--ns-([\w-]+)\s*\)\s*$/;

/** Scheme-split intermediate tokens (`*-l-*`, `*-d-*`) are never read directly by component CSS. */
const SCHEME_INTERNAL = /(?:^|-)(?:l|d)-/;

/** Color ramp steps read directly by shipped component stylesheets (`button.css`, `switch.css`). */
const CSS_READ_RAMPS: ReadonlySet<string> = new Set(['gray-1', 'gray-12', 'red-6']);

/** Roles that stand for the area's primary ground and take `brandBg` directly. */
const BRAND_GROUND_ROLES: ReadonlySet<string> = new Set([
  'bg',
  'topbar-bg',
  'studio-topbar-bg',
  'bloom-canvas',
  'cupertino-surface-bg',
  'liquid-surface-bg',
  'fluent-solid-base',
  'fluent-mica-tint',
  'tactile-surface-base',
]);

/** Roles that stand for the area's primary text ink and take `brandFg` directly. */
const BRAND_INK_ROLES: ReadonlySet<string> = new Set([
  'fg',
  'ink',
  'control-ink',
  'frame-ink',
]);

/** Roles that may carry a tint in some themes but belong to structural surfaces/lines in a brand area. */
const AREA_STRUCTURAL_ROLE =
  /^(?:hover|nav-active|nav-track|selected|topbar-rule|tabs-track|tabs-sel-bg|tabs-sel-border|studio-nav-active|studio-nav-track|studio-topbar-rule|studio-tabs-track|studio-tabs-sel-bg)$/;

/** Roles with their own semantic/data/popup color that must not be remapped as gray surfaces/lines. */
const NON_GRAY_SEMANTIC_ROLE =
  /(?:^|-)(?:destructive|danger|error|critical|success|warning|warn|info|important|chart|code|kpi|aurora|block|avatar|traffic|window|tooltip)(?:-|$)/;

/** Surface/fill/container roles that must stay close to `brandBg` so text stays readable on them. */
const SURFACE_ROLE =
  /(?:^|-)(?:bg|surface|card|container|muted|hover|selected|nav-active|nav-track|tabs-track|tabs-sel-bg|well|layer|control-solid|control-alt|control-input|control-default|control-secondary|control-tertiary|secondary|zebra|footer|track|fill)(?:-|$)/;

/** Border, line, and rule roles positioned between background and text in a brand area. */
const LINE_ROLE =
  /(?:^|-)(?:border|rule|outline|line|edge|divider|input-border|scrollbar-thumb)(?:-|$)/;

/** Muted text roles positioned closer to `brandFg` in a brand area. */
const MUTED_TEXT_ROLE =
  /(?:^|-)(?:muted-fg|fg-subtle|text-muted|text-secondary|text-tertiary|secondary-fg|secondary-text)(?:-|$)/;

/** Maximum dark-mode OKLCH lightness and chroma for a `brand` area background. */
const DARK_BRAND_MAX_LIGHTNESS = 0.34;
const DARK_BRAND_MAX_CHROMA = 0.1;

const MAX_AREA_REPAIR_PASSES = 4;

/** One rendered CSS rule emitted inside the brand block for a sidebar or top bar area. */
export interface AreaCssRule {
  readonly area: ThemeAreaName;
  /** The page scheme this rule targets (`undefined` for mode-independent `page`/`light`/`dark` rules). */
  readonly scheme?: CssTokenScheme;
  readonly selectors: readonly string[];
  readonly colorScheme?: CssTokenScheme;
  readonly declarations: Record<string, string>;
}

/** Input to derive all area CSS rules for `--sidebar` and/or `--topbar`. */
export interface AreaRulesInput {
  readonly sidebar?: ThemeAreaSurface;
  readonly topbar?: ThemeAreaSurface;
  readonly language?: string;
  readonly presets: ReadonlySet<string>;
  readonly darkSelectors: readonly string[];
  /** Root custom properties (`--ns-*`) after root brand, surface, and error settings. */
  readonly rootSchemes: Readonly<Record<CssTokenScheme, Readonly<Record<string, string>>>>;
  /** Original unmodified theme custom properties (`--ns-*`) for contrast-pair baselines. */
  readonly themeSchemes: Readonly<Record<CssTokenScheme, Readonly<Record<string, string>>>>;
}

/** Output of `deriveAreaRules`. */
export interface AreaRulesResult {
  readonly rules: readonly AreaCssRule[];
  readonly adjustments: readonly BrandColorAdjustment[];
}

function colorReader(
  properties: Readonly<Record<string, string>>,
  scheme: CssTokenScheme,
): ColorOfRole {
  const memo = new Map<string, Color | null>();
  const known = new Map<string, Color | undefined>();
  return (role) => {
    if (!known.has(role)) {
      const value = properties[`--ns-${role}`];
      known.set(
        role,
        value ? resolveCssColorExpression(value, properties, scheme, new Set(), memo) : undefined,
      );
    }
    return known.get(role);
  };
}

function isAreaActiveRole(role: string, scheme: CssTokenScheme, language?: string): boolean {
  if (!Object.hasOwn(roleRegistry.roles, `--ns-${role}`)) return false;
  if (SCHEME_INTERNAL.test(role)) return false;
  if (!belongsToTheme(role, scheme, language)) return false;
  if (isRampStep(role) && !CSS_READ_RAMPS.has(role)) return false;
  return true;
}

function areaSelectors(area: ThemeAreaName, rootSelectors: readonly string[]): string[] {
  const suffixes = AREA_SELECTOR_SUFFIXES[area];
  return rootSelectors.flatMap((root) => suffixes.map((suffix) => `${root} ${suffix}`));
}

/** Build the hover shade for `primary` (= `brandFg`) on `primary-fg` (= `brandBg`) while keeping 4.5:1. */
function brandAreaPrimaryHover(brandFg: Color, brandBg: Color): Color {
  const candidate = mixOklab(brandFg, brandBg, 0.88);
  if (Color.contrast(candidate, brandBg, 'WCAG21') >= TEXT_CONTRAST_MINIMUM + ROUNDING_LOSS) {
    return candidate;
  }
  let lo = 0.88;
  let hi = 1;
  for (let step = 0; step < 10; step++) {
    const mid = (lo + hi) / 2;
    const trial = mixOklab(brandFg, brandBg, mid);
    if (Color.contrast(trial, brandBg, 'WCAG21') >= TEXT_CONTRAST_MINIMUM + 0.05) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return mixOklab(brandFg, brandBg, hi);
}

/**
 * Select every active role whose color differs from any `compareAgainst` map (or is forced), expand
 * transitively over every role referencing a selected role via `var(--ns-*)`, and format resolved
 * hex values while keeping pure `var()` references whose targets are also emitted.
 */
function buildAreaDeclarations(
  areaProps: Readonly<Record<string, string>>,
  areaScheme: CssTokenScheme,
  compareAgainst: readonly {
    readonly props: Readonly<Record<string, string>>;
    readonly scheme: CssTokenScheme;
  }[],
  language: string | undefined,
  forceRoles: ReadonlySet<string> = new Set(),
): Record<string, string> {
  const areaColor = colorReader(areaProps, areaScheme);
  const compareColors = compareAgainst.map(({ props, scheme }) => colorReader(props, scheme));

  const activeRoles = Object.keys(areaProps)
    .filter((prop) => prop.startsWith('--ns-'))
    .map((prop) => prop.slice('--ns-'.length))
    .filter((role) => isAreaActiveRole(role, areaScheme, language));

  const selected = new Set<string>();
  for (const role of activeRoles) {
    if (forceRoles.has(role)) {
      selected.add(role);
      continue;
    }
    if (roleRegistry.roles[`--ns-${role}`] !== 'color') continue;
    const ac = areaColor(role);
    if (!ac) continue;
    const areaHex = hexAlphaOf(ac);
    const differs = compareColors.some((reader) => {
      const rc = reader(role);
      return !rc || hexAlphaOf(rc) !== areaHex;
    });
    if (differs) selected.add(role);
  }

  // Transitive closure: any active role whose expression in the area or in any compared root
  // references a selected role must also be re-declared in the area rule so CSS computes it here.
  const sources = [areaProps, ...compareAgainst.map(({ props }) => props)];
  let added = true;
  while (added) {
    added = false;
    for (const role of activeRoles) {
      if (selected.has(role)) continue;
      const prop = `--ns-${role}`;
      const referencesSelected = sources.some((source) => {
        const expr = source[prop];
        if (!expr || !expr.includes('var(')) return false;
        return collectReferencedCustomProps(expr).some((ref) =>
          ref.startsWith('--ns-') && selected.has(ref.slice('--ns-'.length))
        );
      });
      if (referencesSelected) {
        selected.add(role);
        added = true;
      }
    }
  }

  const declarations: Record<string, string> = {};
  for (const role of [...selected].sort()) {
    const prop = `--ns-${role}`;
    const raw = areaProps[prop];
    if (!raw) continue;
    const ref = raw.match(REFERENCE)?.[1];
    if (ref && selected.has(ref)) {
      declarations[prop] = `var(--ns-${ref})`;
    } else if (roleRegistry.roles[prop] === 'color') {
      const resolved = areaColor(role);
      if (resolved) declarations[prop] = hexAlphaOf(resolved);
    } else {
      declarations[prop] = raw;
    }
  }
  return declarations;
}

/** Ensure `topbar-bg` (and `studio-topbar-bg` when present) is opaque over `bg`. */
function ensureOpaqueTopbar(
  props: Record<string, string>,
  scheme: CssTokenScheme,
): void {
  const reader = colorReader(props, scheme);
  const areaBg = reader('bg');
  if (!areaBg) return;
  for (const role of ['topbar-bg', 'studio-topbar-bg']) {
    if (!(`--ns-${role}` in props)) continue;
    const current = reader(role);
    if (current && Number(current.alpha) < 1) {
      props[`--ns-${role}`] = hexOf(sourceOver(current, areaBg));
    }
  }
}

function paintedLayers(colorOf: ColorOfRole, layers: readonly string[]): Color | undefined {
  return layers.reduce<Color | undefined>((below, layer) => {
    const paint = colorOf(layer);
    return below && paint && sourceOver(paint, below);
  }, colorOf('bg'));
}

function recordAreaAdjustment(
  adjustments: BrandColorAdjustment[],
  entry: BrandColorAdjustment,
): void {
  const index = adjustments.findIndex((existing) =>
    existing.area === entry.area && existing.scheme === entry.scheme && existing.role === entry.role
  );
  adjustments.splice(index < 0 ? adjustments.length : index, 1, {
    ...entry,
    requested: adjustments[index]?.requested ?? entry.requested,
  });
}

/**
 * Fallback for saturated brand grounds where a chromatic foreground cannot reach 4.5:1 while
 * keeping its original chroma: desaturate smoothly toward `targetInk` (the area's text color)
 * until every registered ground passes.
 */
function desaturateRemainingAreaPairs(
  areaProps: Record<string, string>,
  baseScheme: CssTokenScheme,
  reportScheme: CssTokenScheme,
  area: ThemeAreaName,
  presets: ReadonlySet<string>,
  themeProps: Readonly<Record<string, string>>,
  adjustments: BrandColorAdjustment[],
): void {
  const before = colorReader(themeProps, baseScheme);
  const after = colorReader(areaProps, baseScheme);
  const areaFg = after('fg') ?? WHITE;
  const activePairs = pairs.pairs.filter((pair) =>
    !pair.exemption &&
    !SCHEME_INTERNAL.test(pair.foreground) &&
    !pair.background.some((bg) => SCHEME_INTERNAL.test(bg)) &&
    (!pair.schemes || pair.schemes.includes(baseScheme)) &&
    (!pair.presets || pair.presets.some((id) => presets.has(id)))
  );
  for (const [role, rows] of Map.groupBy(activePairs, ({ foreground }) => foreground)) {
    const ink = after(role);
    const oldInk = before(role);
    if (!ink || !oldInk) continue;
    const grounds: Color[] = [];
    let minimum = 0;
    let failing = false;
    for (const row of rows) {
      const ground = paintedLayers(after, row.background);
      const oldGround = paintedLayers(before, row.background);
      if (!ground || !oldGround) continue;
      if (leastContrast(sourceOver(oldInk, oldGround), [oldGround]) < row.minimum) continue;
      minimum = Math.max(minimum, row.minimum);
      const shown = sourceOver(ink, ground);
      grounds.push(ground);
      if (leastContrast(shown, [ground]) < row.minimum + ROUNDING_LOSS) failing = true;
    }
    if (!failing || grounds.length === 0) continue;

    // Step from `ink` toward `areaFg`, then pure white / black if needed.
    let applied: Color | undefined;
    for (const target of [areaFg, WHITE, BLACK]) {
      for (let step = 1; step <= 20; step++) {
        const candidate = new Color(hexOf(mixOklab(ink, target, 1 - step / 20)));
        if (leastContrast(candidate, grounds) >= minimum + CONTRAST_MARGIN) {
          applied = toSrgb(candidate);
          break;
        }
      }
      if (applied) break;
    }
    if (!applied) continue;
    const appliedHex = hexOf(applied);
    const requestedHex = hexOf(sourceOver(ink, grounds[0]));
    if (appliedHex === requestedHex) continue;
    areaProps[`--ns-${role}`] = appliedHex;
    recordAreaAdjustment(adjustments, {
      scheme: reportScheme,
      area,
      role,
      requested: requestedHex,
      applied: appliedHex,
      minimum,
    });
  }
}

/** Run `correctRegisteredPairs` inside an area palette and collect adjustments with `area`. */
function correctAreaPairs(
  areaProps: Record<string, string>,
  baseScheme: CssTokenScheme,
  reportScheme: CssTokenScheme,
  area: ThemeAreaName,
  presets: ReadonlySet<string>,
  themeProps: Readonly<Record<string, string>>,
  adjustments: BrandColorAdjustment[],
): void {
  const before = colorReader(themeProps, baseScheme);
  for (let pass = 0; pass < MAX_AREA_REPAIR_PASSES; pass++) {
    const corrections = correctRegisteredPairs({
      scheme: baseScheme,
      presets,
      before,
      after: colorReader(areaProps, baseScheme),
      referenceOf: (role) => areaProps[`--ns-${role}`]?.match(REFERENCE)?.[1],
    }).filter(({ role }) => !SCHEME_INTERNAL.test(role));
    if (corrections.length === 0) break;
    for (const { role, requested, applied, minimum } of corrections) {
      const prop = `--ns-${role}`;
      const appliedHex = hexOf(applied);
      const requestedHex = hexOf(requested);
      areaProps[prop] = appliedHex;
      recordAreaAdjustment(adjustments, {
        scheme: reportScheme,
        area,
        role,
        requested: requestedHex,
        applied: appliedHex,
        minimum,
      });
    }
  }
  desaturateRemainingAreaPairs(
    areaProps,
    baseScheme,
    reportScheme,
    area,
    presets,
    themeProps,
    adjustments,
  );

  // A menu paints its items over the card, including its hover layer. The page alone
  // is not the background of a destructive item inside a menu.
  const after = colorReader(areaProps, baseScheme);
  const ink = after('destructive-text');
  const card = paintedLayers(after, ['card']);
  const hovered = paintedLayers(after, ['card', 'hover']);
  if (ink && card && hovered) {
    const grounds = [
      card,
      hovered,
      ...activeGrounds(after, baseScheme, presets, 'destructive-text'),
    ];
    const corrected = closestShade(ink, grounds, TEXT_CONTRAST_MINIMUM);
    if (corrected && hexOf(corrected) !== hexOf(ink)) {
      areaProps['--ns-destructive-text'] = hexOf(corrected);
      recordAreaAdjustment(adjustments, {
        area,
        scheme: reportScheme,
        role: 'destructive-text',
        requested: hexOf(ink),
        applied: hexOf(corrected),
        minimum: TEXT_CONTRAST_MINIMUM,
      });
    }
  }
}

function activeGrounds(
  after: ColorOfRole,
  scheme: CssTokenScheme,
  presets: ReadonlySet<string>,
  role: string,
): Color[] {
  return pairs.pairs.flatMap((pair) => {
    if (
      pair.foreground !== role || pair.exemption ||
      (pair.schemes && !pair.schemes.includes(scheme)) ||
      (pair.presets && !pair.presets.some((id) => presets.has(id)))
    ) return [];
    return paintedLayers(after, pair.background) ?? [];
  });
}

// The builder uses the same shade for a sample before the reader selects Brand.
export function brandAreaBackground(rawPrimary: Color, mode: CssTokenScheme): Color {
  if (mode === 'light') return rawPrimary;
  const [l, c, h] = oklchOf(rawPrimary);
  let targetL = Math.min(l, DARK_BRAND_MAX_LIGHTNESS);
  let targetC = Math.min(c, DARK_BRAND_MAX_CHROMA);
  let shade = new Color(hexOf(new Color('oklch', [targetL, targetC, h])));
  for (let step = 0; step < 8; step++) {
    const [sl, sc] = oklchOf(shade);
    if (sl <= DARK_BRAND_MAX_LIGHTNESS && sc <= DARK_BRAND_MAX_CHROMA) break;
    if (sl > DARK_BRAND_MAX_LIGHTNESS) {
      targetL = Math.max(0, targetL - (sl - DARK_BRAND_MAX_LIGHTNESS + 0.002));
    }
    if (sc > DARK_BRAND_MAX_CHROMA) {
      targetC = Math.max(0, targetC - (sc - DARK_BRAND_MAX_CHROMA + 0.002));
    }
    shade = new Color(hexOf(new Color('oklch', [targetL, targetC, h])));
  }
  return toSrgb(shade);
}

/** Build the complete custom-property map for a `brand` area in one mode (`light` or `dark`). */
function buildBrandAreaProps(
  mode: CssTokenScheme,
  input: AreaRulesInput,
): {
  readonly props: Record<string, string>;
  readonly baseScheme: CssTokenScheme;
  readonly controls: Record<string, string>;
} {
  const { rootSchemes, language } = input;
  const modeReader = colorReader(rootSchemes[mode], mode);
  const rawPrimary = modeReader('primary') ?? new Color('#2563eb');
  const brandBg = brandAreaBackground(rawPrimary, mode);

  const darkInk = colorReader(rootSchemes.dark, 'dark')('fg') ?? WHITE;
  const lightInk = colorReader(rootSchemes.light, 'light')('fg') ?? INK;
  const { color: brandFg, isLight } = readableOn(brandBg, darkInk, lightInk);
  const baseScheme: CssTokenScheme = isLight ? 'dark' : 'light';

  const baseProps = rootSchemes[baseScheme];
  const baseColor = colorReader(baseProps, baseScheme);
  const baseBg = baseColor('bg') ?? (baseScheme === 'dark' ? BLACK : WHITE);
  const baseFg = baseColor('fg') ?? (baseScheme === 'dark' ? WHITE : BLACK);
  const baseBgL = oklchOf(baseBg)[0];
  const baseFgL = oklchOf(baseFg)[0];
  const lSpan = baseFgL - baseBgL || (isLight ? 0.8 : -0.8);
  const baseFamily = grayFamilyOf(baseColor);
  const baseBrand = ['primary', 'brand', 'ring'].flatMap((role) => baseColor(role) ?? []);

  const awayFromFg = isLight ? BLACK : WHITE;
  const canStepTowardFg =
    Color.contrast(mixOklab(brandBg, brandFg, 0.85), brandFg, 'WCAG21') >= 5.2;
  const surfaceTarget = canStepTowardFg ? brandFg : awayFromFg;

  const areaProps: Record<string, string> = { ...baseProps };

  const activeRoles = Object.keys(baseProps)
    .filter((prop) => prop.startsWith('--ns-'))
    .map((prop) => prop.slice('--ns-'.length))
    .filter((role) => isAreaActiveRole(role, baseScheme, language));

  // 1. Primary, accent, and focus ring roles on the brand surface.
  const primaryHover = brandAreaPrimaryHover(brandFg, brandBg);
  const activeFill = hexOf(mixOklab(brandBg, surfaceTarget, 0.86));
  const primarySubtle = mixWithTransparent(surfaceTarget, 0.14);
  const primaryBorder = mixWithTransparent(brandFg, 0.3);
  const primaryContainer = mixOklab(brandBg, surfaceTarget, 0.86);

  const brandOverrides: Record<string, string> = {
    '--ns-bg': hexOf(brandBg),
    '--ns-fg': hexOf(brandFg),
    '--ns-primary': 'var(--ns-fg)',
    '--ns-primary-fg': 'var(--ns-bg)',
    '--ns-primary-hover': hexOf(primaryHover),
    '--ns-primary-text': 'var(--ns-fg)',
    '--ns-primary-stroke': 'var(--ns-ring)',
    '--ns-primary-subtle': hexAlphaOf(primarySubtle),
    '--ns-primary-border': hexAlphaOf(primaryBorder),
    '--ns-primary-container': hexOf(primaryContainer),
    '--ns-primary-on-container': 'var(--ns-fg)',
    '--ns-action-primary-bg': 'var(--ns-primary)',
    '--ns-action-primary-fg': 'var(--ns-primary-fg)',
    '--ns-action-primary-border': 'var(--ns-primary)',
    '--ns-accent': 'var(--ns-primary)',
    '--ns-accent-fg': 'var(--ns-primary-fg)',
    '--ns-accent-hover': 'var(--ns-primary-hover)',
    '--ns-accent-text': 'var(--ns-primary-text)',
    '--ns-accent-subtle': 'var(--ns-primary-subtle)',
    '--ns-accent-border': 'var(--ns-primary-border)',
    '--ns-ring': 'var(--ns-fg)',
  };
  for (
    const [role, value] of [
      ['brand', 'var(--ns-primary)'],
      ['brand-fg', 'var(--ns-primary-fg)'],
      ['accent-solid-hover', 'var(--ns-primary-hover)'],
      ['switch-thumb', 'var(--ns-primary-fg)'],
      // The active link and avatar need distinct fills even on a bright brand background.
      ['nav-active', activeFill],
      ['muted', activeFill],
      ['marker', 'var(--ns-fg)'],
      ['studio-signal-marker', 'var(--ns-fg)'],
      ['studio-primary-bg', 'var(--ns-primary)'],
      ['studio-primary-bg-hover', 'var(--ns-primary-hover)'],
      ['studio-primary-fg', 'var(--ns-primary-fg)'],
      ['cupertino-primary-default', 'var(--ns-primary)'],
      ['cupertino-primary-hover', 'var(--ns-primary-hover)'],
      ['cupertino-primary-fg', 'var(--ns-primary-fg)'],
      ['liquid-primary-default', 'var(--ns-primary)'],
      ['liquid-material-tinted-primary', 'var(--ns-primary)'],
      ['liquid-primary-hover', 'var(--ns-primary-hover)'],
      ['liquid-primary-fg', 'var(--ns-primary-fg)'],
      ['component-button-bg', 'var(--ns-primary)'],
      ['component-button-fg', 'var(--ns-primary-fg)'],
      ['component-button-hover', 'var(--ns-primary-hover)'],
    ]
  ) {
    if (`--ns-${role}` in baseProps) brandOverrides[`--ns-${role}`] = value;
  }
  const fixedRoles = new Set(Object.keys(brandOverrides).map((prop) => prop.slice('--ns-'.length)));

  // 2. Gray roles keep their relative place between background and text.
  for (const role of activeRoles) {
    if (fixedRoles.has(role)) continue;
    const prop = `--ns-${role}`;
    if (roleRegistry.roles[prop] !== 'color') continue;

    if (BRAND_GROUND_ROLES.has(role)) {
      areaProps[prop] = hexOf(brandBg);
      continue;
    }
    if (BRAND_INK_ROLES.has(role)) {
      areaProps[prop] = hexOf(brandFg);
      continue;
    }

    const color = baseColor(role);
    const alpha = Number(color?.alpha);
    if (!color || alpha === 0) continue;

    // Preserve pure var() references to non-ramp roles that are themselves re-derived.
    const ref = baseProps[prop]?.match(REFERENCE)?.[1];
    if (ref && !isRampStep(ref) && !SCHEME_INTERNAL.test(ref)) continue;

    if (NON_GRAY_SEMANTIC_ROLE.test(role)) continue;
    const isGray = isGrayRole(role, color, baseFamily, baseBrand, baseColor);
    if (!isGray && !AREA_STRUCTURAL_ROLE.test(role)) continue;

    const painted = alpha < 1 ? sourceOver(color, baseBg) : color;
    const rawT = (oklchOf(painted)[0] - baseBgL) / lSpan;

    if (
      MUTED_TEXT_ROLE.test(role) ||
      (!SURFACE_ROLE.test(role) && !LINE_ROLE.test(role) && rawT >= 0.55)
    ) {
      const t = Math.min(1, Math.max(0.72, rawT));
      const next = mixOklab(brandBg, brandFg, 1 - t);
      next.alpha = alpha;
      areaProps[prop] = hexAlphaOf(next);
    } else if (LINE_ROLE.test(role) || (!SURFACE_ROLE.test(role) && rawT >= 0.25)) {
      if (alpha < 0.6) {
        areaProps[prop] = hexAlphaOf(mixWithTransparent(brandFg, Math.max(0.18, alpha)));
      } else {
        const t = Math.min(0.55, Math.max(0.22, rawT));
        const next = mixOklab(brandBg, brandFg, 1 - t);
        next.alpha = alpha;
        areaProps[prop] = hexAlphaOf(next);
      }
    } else {
      const step = Math.min(0.14, Math.max(0.04, Math.abs(rawT)));
      if (alpha < 1) {
        // Distinguish translucent ink washes (e.g. white at 5% alpha) from dark/light glass layers
        // whose own RGB sits near the background (e.g. #1e1e1eb3 or #3a3a3a4c).
        const ownT = (oklchOf(color)[0] - baseBgL) / lSpan;
        if (ownT > 0.6) {
          areaProps[prop] = hexAlphaOf(
            mixWithTransparent(surfaceTarget, Math.min(0.14, alpha)),
          );
        } else {
          const layerTarget = ownT < 0 ? awayFromFg : surfaceTarget;
          const layer = mixOklab(brandBg, layerTarget, 1 - step);
          layer.alpha = alpha;
          areaProps[prop] = hexAlphaOf(layer);
        }
      } else {
        areaProps[prop] = hexOf(mixOklab(brandBg, surfaceTarget, 1 - step));
      }
    }
  }

  Object.assign(areaProps, brandOverrides);
  // Quiet buttons use the area foreground on hover and press. Follow the same direction as
  // the other surface layers so a fill never moves too close to that foreground.
  const controls = {
    '--ns-deco-marker': '1',
    '--ns-button-quiet-hover': hexOf(mixOklab(brandBg, surfaceTarget, 0.92)),
    '--ns-button-quiet-active': activeFill,
  };
  return { props: areaProps, baseScheme, controls };
}

/**
 * Derive CSS area override rules for `--sidebar` and `--topbar` (`page`, `light`, `dark`, `brand`)
 * and run registered contrast-pair corrections inside each area.
 */
export function deriveAreaRules(input: AreaRulesInput): AreaRulesResult {
  const rules: AreaCssRule[] = [];
  const adjustments: BrandColorAdjustment[] = [];
  const entries: readonly [ThemeAreaName, ThemeAreaSurface | undefined][] = [
    ['sidebar', input.sidebar],
    ['topbar', input.topbar],
  ];

  for (const [area, surface] of entries) {
    if (!surface) continue;

    // Translucent styles need the same opaque background used for the contrast checks.
    const background = {
      '--ns-area-bg': area === 'topbar' ? 'var(--ns-topbar-bg)' : 'var(--ns-bg)',
    };
    if (surface === 'page') {
      const declarations: Record<string, string> = { ...background };
      if (area === 'topbar') {
        declarations['--ns-topbar-bg'] = 'var(--ns-bg)';
        if ('--ns-studio-topbar-bg' in input.rootSchemes.light) {
          declarations['--ns-studio-topbar-bg'] = 'var(--ns-bg)';
        }
      }
      rules.push({
        area,
        selectors: areaSelectors(area, [':root']),
        declarations,
      });
      continue;
    }

    if (surface === 'light' || surface === 'dark') {
      const areaProps: Record<string, string> = { ...input.rootSchemes[surface] };
      if (area === 'topbar') ensureOpaqueTopbar(areaProps, surface);
      correctAreaPairs(
        areaProps,
        surface,
        surface,
        area,
        input.presets,
        input.themeSchemes[surface],
        adjustments,
      );
      const forceRoles = new Set<string>(area === 'topbar' ? ['topbar-bg'] : []);
      const declarations = buildAreaDeclarations(
        areaProps,
        surface,
        [
          { props: input.rootSchemes.light, scheme: 'light' },
          { props: input.rootSchemes.dark, scheme: 'dark' },
        ],
        input.language,
        forceRoles,
      );
      rules.push({
        area,
        selectors: areaSelectors(area, [':root']),
        colorScheme: surface,
        declarations: { ...background, ...declarations },
      });
      continue;
    }

    // `brand`: two rules — light mode on `:root`, dark mode on the theme's dark selectors.
    const lightBuilt = buildBrandAreaProps('light', input);
    if (area === 'topbar') ensureOpaqueTopbar(lightBuilt.props, lightBuilt.baseScheme);
    correctAreaPairs(
      lightBuilt.props,
      lightBuilt.baseScheme,
      'light',
      area,
      input.presets,
      input.themeSchemes[lightBuilt.baseScheme],
      adjustments,
    );
    const lightDeclarations = buildAreaDeclarations(
      lightBuilt.props,
      lightBuilt.baseScheme,
      [{ props: input.rootSchemes.light, scheme: 'light' }],
      input.language,
      new Set<string>(area === 'topbar' ? ['bg', 'fg', 'topbar-bg'] : ['bg', 'fg']),
    );
    rules.push({
      area,
      scheme: 'light',
      selectors: areaSelectors(area, [':root']),
      colorScheme: lightBuilt.baseScheme,
      declarations: { ...background, ...lightDeclarations, ...lightBuilt.controls },
    });

    const darkBuilt = buildBrandAreaProps('dark', input);
    if (area === 'topbar') ensureOpaqueTopbar(darkBuilt.props, darkBuilt.baseScheme);
    correctAreaPairs(
      darkBuilt.props,
      darkBuilt.baseScheme,
      'dark',
      area,
      input.presets,
      input.themeSchemes[darkBuilt.baseScheme],
      adjustments,
    );
    // The light rule also matches `:root` in dark mode, so compare dark against both dark root and
    // the light rule's effective declarations so nothing from the light brand rule leaks into dark.
    const lightShadowRoles = new Set<string>(
      Object.keys(lightDeclarations).map((prop) => prop.slice('--ns-'.length)),
    );
    const darkDeclarations = buildAreaDeclarations(
      darkBuilt.props,
      darkBuilt.baseScheme,
      [
        { props: input.rootSchemes.dark, scheme: 'dark' },
        { props: lightBuilt.props, scheme: lightBuilt.baseScheme },
      ],
      input.language,
      new Set<string>([
        ...(area === 'topbar' ? ['bg', 'fg', 'topbar-bg'] : ['bg', 'fg']),
        ...lightShadowRoles,
      ]),
    );
    rules.push({
      area,
      scheme: 'dark',
      selectors: areaSelectors(area, input.darkSelectors),
      colorScheme: darkBuilt.baseScheme,
      declarations: { ...background, ...darkDeclarations, ...darkBuilt.controls },
    });
  }

  return { rules, adjustments };
}

/** Format an `AreaCssRule` into its CSS block string with `color-scheme` and `color: var(--ns-fg)`. */
export function formatAreaCssRule(rule: AreaCssRule): string {
  const lines: string[] = [];
  if (rule.colorScheme) lines.push(`  color-scheme: ${rule.colorScheme};`);
  lines.push('  color: var(--ns-fg);');
  for (const [prop, value] of Object.entries(rule.declarations)) {
    lines.push(`  ${prop}: ${value};`);
  }
  return `${rule.selectors.join(',\n')} {\n${lines.join('\n')}\n}`;
}
