/**
 * Style Dictionary formats deriving `guest-tokens.css` (`netscript/guest-css`) and
 * 76-key `mcp-ui-styles.json` (`netscript/mcp-ui-styles`) directly from NetScript's
 * DTCG 2025.10 + Figma token graph.
 *
 * Every emitted value is transitively resolved to a standalone CSS literal (zero dangling
 * `var(--ns-*)` references) so sandboxed guest iframes and third-party MCP Apps render
 * identically to the host design language without loading host stylesheets.
 *
 * @module
 */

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

const CURATED_GUEST_TOKEN_NAMES: readonly string[] = [
  'bg',
  'surface',
  'surface-raised',
  'card',
  'card-bg',
  'card-fg',
  'card-border',
  'muted',
  'muted-fg',
  'fg',
  'fg-subtle',
  'inverse',
  'inverse-fg',
  'accent',
  'accent-fg',
  'accent-subtle',
  'accent-border',
  'accent-text',
  'secondary',
  'secondary-fg',
  'secondary-subtle',
  'secondary-border',
  'secondary-text',
  'info',
  'info-fg',
  'info-subtle',
  'info-border',
  'info-text',
  'success',
  'success-fg',
  'success-subtle',
  'success-border',
  'success-text',
  'warning',
  'warning-fg',
  'warning-subtle',
  'warning-border',
  'warning-text',
  'destructive',
  'destructive-fg',
  'destructive-subtle',
  'destructive-border',
  'destructive-text',
  'border',
  'border-subtle',
  'border-strong',
  'border-hover',
  'border-control',
  'border-width',
  'ring',
  'state-disabled-container',
  'state-disabled-fg',
  'font-sans',
  'font-mono',
  'font-heading',
  'weight-body',
  'weight-label',
  'weight-strong',
  'weight-heading',
  'text-xs',
  'text-sm',
  'text-base',
  'text-lg',
  'text-xl',
  'text-2xl',
  'text-3xl',
  'text-4xl',
  'leading-tight',
  'leading-snug',
  'leading-normal',
  'leading-relaxed',
  'radius-checkbox',
  'radius-sm',
  'radius-md',
  'radius-lg',
  'radius-xl',
  'radius-2xl',
  'radius-full',
  'radius-card',
  'radius-control',
  'radius-badge',
  'shadow-xs',
  'shadow-sm',
  'shadow-md',
  'shadow-lg',
  'shadow-xl',
];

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
  if (seen.has(name)) {
    throw new Error(`Cyclic token reference while resolving guest token "${name}".`);
  }
  const token = tokens[name];
  if (!token) throw new Error(`Missing required DTCG semantic token "${name}" for guest output.`);
  seen.add(name);
  try {
    if (!preferModern && token.type === 'color' && token.hex) return token.hex;
    const raw = token.value;
    if (!raw.includes('var(--ns-')) return raw;
    return raw.replace(VAR_NS_RE, (_match, refName: string, fallback?: string) => {
      if (Object.hasOwn(tokens, refName)) {
        return resolveConcreteValue(tokens, refName, preferModern, new Set(seen));
      }
      if (fallback !== undefined) return fallback.trim();
      throw new Error(`Unresolvable reference var(--ns-${refName}) inside token "${name}".`);
    });
  } finally {
    seen.delete(name);
  }
}

function guestDeclarations(
  context: TokenContextOutput,
  modernKind?: ModernColorKind,
): string {
  const lines: string[] = [];
  for (const name of CURATED_GUEST_TOKEN_NAMES) {
    const token = context.tokens[name];
    if (!token) continue;
    const concreteFallback = resolveConcreteValue(context.tokens, name, false);
    if (!modernKind) {
      lines.push(`  --ns-${name}: ${concreteFallback};`);
      continue;
    }
    if (token.type !== 'color') continue;
    const concreteModern = resolveConcreteValue(context.tokens, name, true);
    if (classifyModernColor(concreteModern) === modernKind) {
      lines.push(`  --ns-${name}: ${concreteModern};`);
    }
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

function buildContextMcpUiVariables(context: TokenContextOutput): McpUiStyleVariables {
  const t = context.tokens;
  const c = (name: string): string => resolveConcreteValue(t, name, false);
  const headingWeight = Number(c('weight-heading'));
  const boldWeight = Number.isFinite(headingWeight) && headingWeight >= 700
    ? String(headingWeight)
    : '700';

  const mapped: Record<McpUiStyleVariableKey, string> = {
    // Background colors (10)
    '--color-background-primary': c('bg'),
    '--color-background-secondary': c('surface'),
    '--color-background-tertiary': c('surface-raised'),
    '--color-background-inverse': c('inverse'),
    '--color-background-ghost': 'transparent',
    '--color-background-info': c('info-subtle'),
    '--color-background-danger': c('destructive-subtle'),
    '--color-background-success': c('success-subtle'),
    '--color-background-warning': c('warning-subtle'),
    '--color-background-disabled': c('state-disabled-container'),
    // Text colors (10)
    '--color-text-primary': c('fg'),
    '--color-text-secondary': c('muted-fg'),
    '--color-text-tertiary': c('fg-subtle'),
    '--color-text-inverse': c('inverse-fg'),
    '--color-text-ghost': c('muted-fg'),
    '--color-text-info': c('info-text'),
    '--color-text-danger': c('destructive-text'),
    '--color-text-success': c('success-text'),
    '--color-text-warning': c('warning-text'),
    '--color-text-disabled': c('state-disabled-fg'),
    // Border colors (10)
    '--color-border-primary': c('border'),
    '--color-border-secondary': c('border-subtle'),
    '--color-border-tertiary': c('border-control'),
    '--color-border-inverse': c('border-strong'),
    '--color-border-ghost': 'transparent',
    '--color-border-info': c('info-border'),
    '--color-border-danger': c('destructive-border'),
    '--color-border-success': c('success-border'),
    '--color-border-warning': c('warning-border'),
    '--color-border-disabled': c('border-subtle'),
    // Ring colors (7)
    '--color-ring-primary': c('ring'),
    '--color-ring-secondary': c('secondary'),
    '--color-ring-inverse': c('inverse'),
    '--color-ring-info': c('info'),
    '--color-ring-danger': c('destructive'),
    '--color-ring-success': c('success'),
    '--color-ring-warning': c('warning'),
    // Typography - Family (2)
    '--font-sans': c('font-sans'),
    '--font-mono': c('font-mono'),
    // Typography - Weight (4)
    '--font-weight-normal': c('weight-body'),
    '--font-weight-medium': c('weight-label'),
    '--font-weight-semibold': c('weight-strong'),
    '--font-weight-bold': boldWeight,
    // Typography - Text Size (4)
    '--font-text-xs-size': c('text-xs'),
    '--font-text-sm-size': c('text-sm'),
    '--font-text-md-size': c('text-base'),
    '--font-text-lg-size': c('text-lg'),
    // Typography - Heading Size (7)
    '--font-heading-xs-size': c('text-sm'),
    '--font-heading-sm-size': c('text-base'),
    '--font-heading-md-size': c('text-lg'),
    '--font-heading-lg-size': c('text-xl'),
    '--font-heading-xl-size': c('text-2xl'),
    '--font-heading-2xl-size': c('text-3xl'),
    '--font-heading-3xl-size': c('text-4xl'),
    // Typography - Text Line Height (4)
    '--font-text-xs-line-height': c('leading-snug'),
    '--font-text-sm-line-height': c('leading-normal'),
    '--font-text-md-line-height': c('leading-normal'),
    '--font-text-lg-line-height': c('leading-relaxed'),
    // Typography - Heading Line Height (7)
    '--font-heading-xs-line-height': c('leading-snug'),
    '--font-heading-sm-line-height': c('leading-snug'),
    '--font-heading-md-line-height': c('leading-snug'),
    '--font-heading-lg-line-height': c('leading-tight'),
    '--font-heading-xl-line-height': c('leading-tight'),
    '--font-heading-2xl-line-height': c('leading-tight'),
    '--font-heading-3xl-line-height': c('leading-tight'),
    // Border radius (6)
    '--border-radius-xs': c('radius-checkbox'),
    '--border-radius-sm': c('radius-sm'),
    '--border-radius-md': c('radius-md'),
    '--border-radius-lg': c('radius-lg'),
    '--border-radius-xl': c('radius-xl'),
    '--border-radius-full': c('radius-full'),
    // Border width (1)
    '--border-width-regular': c('border-width'),
    // Shadows (4)
    '--shadow-hairline': c('shadow-xs'),
    '--shadow-sm': c('shadow-sm'),
    '--shadow-md': c('shadow-md'),
    '--shadow-lg': c('shadow-lg'),
  };

  for (const key of MCP_UI_STYLE_VARIABLE_KEYS) {
    const val = mapped[key];
    if (!val || val.includes('var(--ns-')) {
      throw new Error(
        `Invalid MCP UI style value for "${key}" in preset "${context.preset.id}/${context.scheme}": ${val}`,
      );
    }
  }
  return Object.freeze(mapped);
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
