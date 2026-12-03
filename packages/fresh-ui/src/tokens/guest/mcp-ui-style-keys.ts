/**
 * Exact 76 MCP Apps (`2026-01-26`) standard CSS custom-property keys and typed
 * DTCG-derived `mcp-ui-styles.json` bundle contracts.
 *
 * Mirrors `McpUiStyleVariableKey` from pinned `npm:@modelcontextprotocol/ext-apps@2.0.4/src/spec.types.ts`.
 *
 * @module
 */

import type { TokenScheme } from '../domain/token-contract.ts';

/** Exact 76 standard CSS variable keys defined by MCP Apps `2026-01-26`. */
export const MCP_UI_STYLE_VARIABLE_KEYS = [
  // Background colors (10)
  '--color-background-primary',
  '--color-background-secondary',
  '--color-background-tertiary',
  '--color-background-inverse',
  '--color-background-ghost',
  '--color-background-info',
  '--color-background-danger',
  '--color-background-success',
  '--color-background-warning',
  '--color-background-disabled',
  // Text colors (10)
  '--color-text-primary',
  '--color-text-secondary',
  '--color-text-tertiary',
  '--color-text-inverse',
  '--color-text-ghost',
  '--color-text-info',
  '--color-text-danger',
  '--color-text-success',
  '--color-text-warning',
  '--color-text-disabled',
  // Border colors (10)
  '--color-border-primary',
  '--color-border-secondary',
  '--color-border-tertiary',
  '--color-border-inverse',
  '--color-border-ghost',
  '--color-border-info',
  '--color-border-danger',
  '--color-border-success',
  '--color-border-warning',
  '--color-border-disabled',
  // Ring colors (7)
  '--color-ring-primary',
  '--color-ring-secondary',
  '--color-ring-inverse',
  '--color-ring-info',
  '--color-ring-danger',
  '--color-ring-success',
  '--color-ring-warning',
  // Typography - Family (2)
  '--font-sans',
  '--font-mono',
  // Typography - Weight (4)
  '--font-weight-normal',
  '--font-weight-medium',
  '--font-weight-semibold',
  '--font-weight-bold',
  // Typography - Text Size (4)
  '--font-text-xs-size',
  '--font-text-sm-size',
  '--font-text-md-size',
  '--font-text-lg-size',
  // Typography - Heading Size (7)
  '--font-heading-xs-size',
  '--font-heading-sm-size',
  '--font-heading-md-size',
  '--font-heading-lg-size',
  '--font-heading-xl-size',
  '--font-heading-2xl-size',
  '--font-heading-3xl-size',
  // Typography - Text Line Height (4)
  '--font-text-xs-line-height',
  '--font-text-sm-line-height',
  '--font-text-md-line-height',
  '--font-text-lg-line-height',
  // Typography - Heading Line Height (7)
  '--font-heading-xs-line-height',
  '--font-heading-sm-line-height',
  '--font-heading-md-line-height',
  '--font-heading-lg-line-height',
  '--font-heading-xl-line-height',
  '--font-heading-2xl-line-height',
  '--font-heading-3xl-line-height',
  // Border radius (6)
  '--border-radius-xs',
  '--border-radius-sm',
  '--border-radius-md',
  '--border-radius-lg',
  '--border-radius-xl',
  '--border-radius-full',
  // Border width (1)
  '--border-width-regular',
  // Shadows (4)
  '--shadow-hairline',
  '--shadow-sm',
  '--shadow-md',
  '--shadow-lg',
] as const;

/** Exact 76-member union of standard MCP Apps style variable keys. */
export type McpUiStyleVariableKey = (typeof MCP_UI_STYLE_VARIABLE_KEYS)[number];

/** Complete 76-key concrete CSS variable map for a single `(preset, scheme)` context. */
export type McpUiStyleVariables = Readonly<Record<McpUiStyleVariableKey, string>>;

/** Light and dark 76-key variable maps for one Fresh-UI preset. */
export interface McpUiPresetStyles {
  /** Concrete 76-key CSS variables for light mode. */
  readonly light: McpUiStyleVariables;
  /** Concrete 76-key CSS variables for dark mode. */
  readonly dark: McpUiStyleVariables;
}

/** Deterministic `mcp-ui-styles.json` bundle emitted by Style Dictionary (`netscript/mcp-ui-styles`). */
export interface McpUiHostStylesBundle {
  /** Schema version. */
  readonly version: 1;
  /** Generator provenance string. */
  readonly generatedBy: string;
  /** Default preset ID matching `buildTokens({ preset })`. */
  readonly defaultPreset: string;
  /** Exact 76-key variable sets indexed by Fresh-UI preset ID. */
  readonly presets: Readonly<Record<string, McpUiPresetStyles>>;
}

/** Resolved MCP Apps host style payload for `ui/initialize` and `ui/notifications/host-context-changed`. */
export interface McpUiResolvedHostStyles {
  /** Fresh-UI preset ID. */
  readonly theme: string;
  /** Resolved light or dark color scheme. */
  readonly colorScheme: TokenScheme;
  /** All 76 standard MCP Apps CSS custom properties resolved to standalone CSS values. */
  readonly variables: McpUiStyleVariables;
}
