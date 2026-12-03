/**
 * Style Dictionary formats deriving `guest-tokens.css` and 76-key `mcp-ui-styles.json`.
 *
 * @module
 */

import Color from 'npm:colorjs.io@0.5.2';
import { effectiveContexts } from '../adapters/format-css.ts';
import type { BuiltToken, TokenContextOutput } from '../domain/token-output.ts';
import {
  MCP_UI_STYLE_VARIABLE_KEYS,
  type McpUiHostStylesBundle,
  type McpUiPresetStyles,
  type McpUiStyleVariableKey,
  type McpUiStyleVariables,
} from './mcp-ui-style-keys.ts';

const VAR_NS_RE = /var\(--ns-([a-z0-9-]+)(?:\s*,\s*([^)]+))?\)/g;

const CURATED_GUEST_TOKEN_NAMES: readonly string[] = (
  'bg surface surface-raised card card-bg card-fg card-border muted muted-fg fg fg-subtle inverse inverse-fg ' +
  'accent accent-fg accent-subtle accent-border accent-text secondary secondary-fg secondary-subtle secondary-border secondary-text ' +
  'info info-fg info-subtle info-border info-text success success-fg success-subtle success-border success-text ' +
  'warning warning-fg warning-subtle warning-border warning-text destructive destructive-fg destructive-subtle destructive-border destructive-text ' +
  'border border-subtle border-strong border-hover border-control border-width ring state-disabled-container state-disabled-fg ' +
  'font-sans font-mono font-heading weight-body weight-label weight-strong weight-heading ' +
  'text-xs text-sm text-base text-lg text-xl text-2xl text-3xl text-4xl leading-tight leading-snug leading-normal leading-relaxed ' +
  'radius-checkbox radius-sm radius-md radius-lg radius-xl radius-2xl radius-full radius-card radius-control radius-badge ' +
  'shadow-xs shadow-sm shadow-md shadow-lg shadow-xl'
).split(' ');

type ModernColorKind = 'oklch' | 'mix';

function classifyModernColor(value: string): ModernColorKind | undefined {
  if (value.startsWith('oklch(')) return 'oklch';
  if (value.startsWith('color-mix(')) return 'mix';
  return undefined;
}

function resolveConcreteValue(
  tokens: Readonly<Record<string, BuiltToken>>,
  name: string,
  preferModern: boolean,
  seen: Set<string> = new Set(),
): string {
  if (seen.has(name)) throw new Error(`Cyclic guest token reference "${name}".`);
  const token = tokens[name];
  if (!token) throw new Error(`Missing required DTCG semantic token "${name}".`);
  seen.add(name);
  try {
    if (!preferModern && token.type === 'color' && token.hex) return token.hex;
    const raw = token.value;
    if (!raw.includes('var(--ns-')) return raw;
    return raw.replace(VAR_NS_RE, (_m, ref: string, fb?: string) => {
      if (Object.hasOwn(tokens, ref)) {
        return resolveConcreteValue(tokens, ref, preferModern, new Set(seen));
      }
      if (fb !== undefined) return fb.trim();
      throw new Error(`Unresolvable var(--ns-${ref}) in "${name}".`);
    });
  } finally {
    seen.delete(name);
  }
}

function guestDeclarations(context: TokenContextOutput, modernKind?: ModernColorKind): string {
  const lines: string[] = [];
  for (const name of CURATED_GUEST_TOKEN_NAMES) {
    const token = context.tokens[name];
    if (!token) continue;
    if (!modernKind) {
      lines.push(`  --ns-${name}: ${resolveConcreteValue(context.tokens, name, false)};`);
      continue;
    }
    if (token.type !== 'color') continue;
    const modern = resolveConcreteValue(context.tokens, name, true);
    if (classifyModernColor(modern) === modernKind) lines.push(`  --ns-${name}: ${modern};`);
  }
  return lines.join('\n');
}

/**
 * Style Dictionary `netscript/guest-css` format emitting `guest-tokens.css` for sandboxed
 * guest iframes and Tier-3 HTML widgets (`:root` light and `[data-scheme='dark'], [data-theme='dark']`
 * dark with sRGB hex fallbacks plus `@supports` `oklch`/`color-mix` progressive enhancement).
 */
export function formatGuestTokensCss(
  contexts: readonly TokenContextOutput[],
  defaultPreset: string,
): string {
  const unique = effectiveContexts(contexts);
  const light = unique.find((c) => c.preset.id === defaultPreset && c.scheme === 'light');
  const dark = unique.find((c) => c.preset.id === defaultPreset && c.scheme === 'dark');
  if (!light || !dark) {
    throw new Error(`Missing light/dark contexts for preset "${defaultPreset}".`);
  }

  const lightSel = ':root';
  const darkSel = "[data-scheme='dark'],\n[data-theme='dark']";
  const blocks: string[] = [
    `/* Generated through Style Dictionary 5.7.1 (${defaultPreset}); curated standalone guest tokens. */`,
    `${lightSel} {\n  color-scheme: light;\n${guestDeclarations(light)}\n}`,
    `${darkSel} {\n  color-scheme: dark;\n${guestDeclarations(dark)}\n}`,
  ];

  for (
    const [kind, condition] of [
      ['oklch', '(color: oklch(50% 0.1 120))'],
      ['mix', '(color: oklch(50% 0.1 120)) and (color: color-mix(in oklab, red, blue))'],
    ] as const
  ) {
    const inner: string[] = [];
    const lightMod = guestDeclarations(light, kind);
    if (lightMod) inner.push(`${lightSel} {\n${lightMod}\n}`);
    const darkMod = guestDeclarations(dark, kind);
    if (darkMod) inner.push(`${darkSel} {\n${darkMod}\n}`);
    if (inner.length > 0) {
      blocks.push(`@supports ${condition} {\n${inner.join('\n\n')}\n}`);
    }
  }

  return blocks.join('\n\n') + '\n';
}

function parsePx(raw: string): { readonly px: number; readonly unit: 'px' | 'rem' } | null {
  const m = /^(-?\d+(?:\.\d+)?)(px|rem)$/i.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = m[2]!.toLowerCase() === 'rem' ? 'rem' : 'px';
  return { px: unit === 'rem' ? n * 16 : n, unit };
}

function fmtLen(px: number, unit: 'px' | 'rem'): string {
  return unit === 'rem' ? `${Number((px / 16).toFixed(4))}rem` : `${Math.round(px)}px`;
}

function parseWeight(raw: string, fb: number): number {
  const n = Number(raw.trim());
  return Number.isFinite(n) && n >= 100 && n <= 950 ? Math.round(n) : fb;
}

function isFlatShadow(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  return s === 'none' || s === '0' ||
    /^0(?:px)?\s+0(?:px)?\s+0(?:px)?(?:\s+0(?:px)?)?(?:\s+(?:transparent|#[0-9a-f]{6}00))?$/.test(
      s,
    );
}

function overBg(fg: Color, bg: Color): Color {
  const a = Number(fg.alpha);
  if (!Number.isFinite(a) || a >= 1) return fg.to('srgb');
  const solid = fg.clone();
  solid.alpha = 1;
  return bg.range(solid, { space: 'srgb', premultiplied: true })(Math.max(0, a)).to('srgb');
}

function pickRing(candidates: readonly string[], bg1: Color, bg2: Color): string {
  let best = candidates[0]!;
  let bestRatio = -1;
  for (const val of candidates) {
    try {
      const p = new Color(val).to('srgb');
      p.toGamut({ space: 'srgb', method: 'css' });
      const r = Math.min(
        Color.contrast(bg1, overBg(p, bg1), 'WCAG21'),
        Color.contrast(bg2, overBg(p, bg2), 'WCAG21'),
      );
      if (r >= 3.0) return val;
      if (r > bestRatio) {
        bestRatio = r;
        best = val;
      }
    } catch { /* skip unparseable candidate */ }
  }
  return best;
}

function buildHeadingRamp(
  t: Readonly<Record<string, BuiltToken>>,
  c: (name: string) => string,
): readonly [string, string, string, string, string, string, string] {
  const xs = parsePx(c('text-sm'));
  const sm = parsePx(c('text-base'));
  const md = parsePx(c('text-lg'));
  if (!xs || !sm || !md) {
    return [
      c('text-sm'),
      c('text-base'),
      c('text-lg'),
      c('text-xl'),
      c('text-2xl'),
      c('text-3xl'),
      c('text-4xl'),
    ];
  }
  const u = md.unit;
  const xsP = xs.px;
  const smP = Math.max(xsP, sm.px);
  const mdP = Math.max(smP, md.px);
  const kpiP = parsePx(Object.hasOwn(t, 'text-kpi') ? c('text-kpi') : c('text-3xl'))?.px ?? mdP;
  const titleP = parsePx(Object.hasOwn(t, 'text-title') ? c('text-title') : c('text-4xl'))?.px ??
    kpiP;
  if (Math.max(mdP, kpiP, titleP, parsePx(c('text-4xl'))?.px ?? mdP) <= mdP) {
    const f = fmtLen(mdP, u);
    return [fmtLen(xsP, u), fmtLen(smP, u), f, f, f, f, f];
  }
  const t2 = Math.max(mdP, kpiP);
  const t3 = Math.max(t2, titleP);
  const lgP = Math.min(t2, Math.max(mdP, Math.round(mdP * 1.33)));
  const xlP = Math.min(t2, Math.max(lgP, Math.round(lgP * 1.33)));
  const twoXlP = Math.max(xlP, t2);
  const threeXlP = t3 > twoXlP ? t3 : Math.round(twoXlP * 1.2);
  return [
    fmtLen(xsP, u),
    fmtLen(smP, u),
    fmtLen(mdP, u),
    fmtLen(lgP, u),
    fmtLen(xlP, u),
    fmtLen(twoXlP, u),
    fmtLen(threeXlP, u),
  ];
}

function buildRadii(
  c: (name: string) => string,
): readonly [string, string, string, string, string, string] {
  const np = (raw: string, fb: number) => {
    const p = parsePx(raw);
    return !p || p.px >= 999 ? fb : Math.max(0, p.px);
  };
  const u = parsePx(c('radius-md'))?.unit ?? 'px';
  const md = np(c('radius-md'), 6);
  const lg = Math.max(md, np(c('radius-lg'), md));
  const xl = Math.max(lg, np(c('radius-xl'), lg));
  const sm = Math.min(Math.max(0, parsePx(c('radius-control'))?.px ?? md), md);
  const xs = Math.min(Math.max(0, parsePx(c('radius-checkbox'))?.px ?? sm), sm);
  return [
    fmtLen(xs, u),
    fmtLen(sm, u),
    fmtLen(md, u),
    fmtLen(lg, u),
    fmtLen(xl, u),
    c('radius-full'),
  ];
}

const DIRECT_MCP_KEYS: readonly (readonly [McpUiStyleVariableKey, string])[] = (
  '--color-background-tertiary:surface-raised --color-background-inverse:inverse ' +
  '--color-background-info:info-subtle --color-background-danger:destructive-subtle ' +
  '--color-background-success:success-subtle --color-background-warning:warning-subtle ' +
  '--color-background-disabled:state-disabled-container --color-text-secondary:muted-fg ' +
  '--color-text-tertiary:fg-subtle --color-text-inverse:inverse-fg --color-text-ghost:muted-fg ' +
  '--color-text-info:info-text --color-text-danger:destructive-text --color-text-success:success-text ' +
  '--color-text-warning:warning-text --color-text-disabled:state-disabled-fg ' +
  '--color-border-inverse:border-strong --color-border-info:info-border ' +
  '--color-border-danger:destructive-border --color-border-success:success-border ' +
  '--color-border-warning:warning-border --font-sans:font-sans --font-mono:font-mono ' +
  '--font-text-xs-size:text-xs --font-text-sm-size:text-sm --font-text-md-size:text-base ' +
  '--font-text-lg-size:text-lg --font-text-xs-line-height:leading-snug ' +
  '--font-text-sm-line-height:leading-normal --font-text-md-line-height:leading-normal ' +
  '--font-text-lg-line-height:leading-relaxed --border-width-regular:border-width ' +
  '--shadow-sm:shadow-sm --shadow-md:shadow-md --shadow-lg:shadow-lg'
).split(' ').map((pair) => pair.split(':') as [McpUiStyleVariableKey, string]);

function buildContextMcpUiVariables(context: TokenContextOutput): McpUiStyleVariables {
  const t = context.tokens;
  const c = (name: string): string => resolveConcreteValue(t, name, false);
  const bg1 = c('bg');
  const bg2 = c('surface');
  const bg1c = new Color(bg1).to('srgb');
  bg1c.alpha = 1;
  const bg2c = overBg(new Color(bg2).to('srgb'), bg1c);
  const bs = c('border-subtle');

  const wNorm = parseWeight(c('weight-body'), 400);
  const wMed = Math.max(wNorm, parseWeight(c('weight-label'), 500));
  const wSemi = Math.max(wMed, parseWeight(c('weight-strong'), 600), wMed < 600 ? 600 : wMed);
  const wBold = Math.max(wSemi, parseWeight(c('weight-heading'), 700), 700);
  const hRamp = buildHeadingRamp(t, c);
  const rRamp = buildRadii(c);
  const rawXs = c('shadow-xs');
  const ringOf = (...names: string[]) => pickRing(names.map(c), bg1c, bg2c);

  const mapped = {} as Record<McpUiStyleVariableKey, string>;
  for (const [k, tok] of DIRECT_MCP_KEYS) mapped[k] = c(tok);
  const hSizes = ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl'] as const;
  const rSizes = ['xs', 'sm', 'md', 'lg', 'xl', 'full'] as const;
  const lSnug = c('leading-snug');
  const lTight = c('leading-tight');
  hSizes.forEach((s, i) => {
    mapped[`--font-heading-${s}-size`] = hRamp[i]!;
    mapped[`--font-heading-${s}-line-height`] = i < 3 ? lSnug : lTight;
  });
  rSizes.forEach((s, i) => {
    mapped[`--border-radius-${s}`] = rRamp[i]!;
  });
  const bRaw1 = c('border');
  const bRaw2 = bs;
  const cRatio = (val: string) => {
    const p = new Color(val).to('srgb');
    p.toGamut({ space: 'srgb', method: 'css' });
    return Color.contrast(bg1c, overBg(p, bg1c), 'WCAG21');
  };
  const b1 = cRatio(bRaw1) >= cRatio(bRaw2) ? bRaw1 : bRaw2;
  const b2 = cRatio(bRaw1) >= cRatio(bRaw2) ? bRaw2 : bRaw1;
  const b2c = overBg(new Color(b2).to('srgb'), bg1c);
  b2c.toGamut({ space: 'srgb', method: 'css' });
  const b3 = bg1c.range(b2c, { space: 'srgb' })(0.6).to('srgb').toString({ format: 'hex' });

  Object.assign(mapped, {
    '--color-background-primary': bg1,
    '--color-background-secondary': bg2,
    '--color-background-ghost': 'transparent',
    '--color-text-primary': c('fg'),
    '--color-border-primary': b1,
    '--color-border-secondary': b2,
    '--color-border-tertiary': b3,
    '--color-border-ghost': 'transparent',
    '--color-border-disabled': b2,
    '--color-ring-primary': ringOf('ring', 'border-control', 'fg'),
    '--color-ring-secondary': ringOf('ring', 'border-control', 'secondary-text', 'fg'),
    '--color-ring-inverse': ringOf('inverse', 'fg', 'border-control'),
    '--color-ring-info': ringOf('info', 'info-text', 'ring', 'fg'),
    '--color-ring-danger': ringOf('destructive', 'destructive-text', 'ring', 'fg'),
    '--color-ring-success': ringOf('success', 'success-text', 'ring', 'fg'),
    '--color-ring-warning': ringOf('warning', 'warning-text', 'ring', 'border-control', 'fg'),
    '--font-weight-normal': String(wNorm),
    '--font-weight-medium': String(wMed),
    '--font-weight-semibold': String(wSemi),
    '--font-weight-bold': String(wBold),
    '--shadow-hairline': isFlatShadow(rawXs) ? `0 0 0 1px ${bs}` : rawXs,
  });

  const ordered = {} as Record<McpUiStyleVariableKey, string>;
  for (const key of MCP_UI_STYLE_VARIABLE_KEYS) {
    const val = mapped[key];
    if (!val || val.includes('var(--ns-')) {
      throw new Error(
        `Invalid MCP UI style value for "${key}" in preset "${context.preset.id}/${context.scheme}": ${val}`,
      );
    }
    ordered[key] = val;
  }
  return Object.freeze(ordered);
}

/**
 * Style Dictionary `netscript/mcp-ui-styles` format emitting `mcp-ui-styles.json` with all 76
 * standard MCP Apps CSS variables mapped for both `light` and `dark` across every preset.
 */
export function formatMcpUiStylesJson(
  contexts: readonly TokenContextOutput[],
  defaultPreset: string,
): McpUiHostStylesBundle {
  const unique = effectiveContexts(contexts);
  const presets: Record<string, McpUiPresetStyles> = {};
  for (const light of unique) {
    if (light.scheme !== 'light') continue;
    const dark = unique.find((c) => c.preset.id === light.preset.id && c.scheme === 'dark');
    if (!dark) throw new Error(`Missing dark context for preset "${light.preset.id}".`);
    presets[light.preset.id] = {
      light: buildContextMcpUiVariables(light),
      dark: buildContextMcpUiVariables(dark),
    };
  }
  return {
    version: 1,
    generatedBy: 'Style Dictionary 5.7.1',
    defaultPreset,
    presets,
  };
}
