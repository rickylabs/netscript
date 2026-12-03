/**
 * Runtime resolver returning all 76 concrete MCP Apps (`2026-01-26`) CSS style variables for
 * any shipped Fresh-UI preset (or custom `buildTokens()` bundle) in `light` or `dark` mode.
 *
 * @module
 */

import { mcpUiStyles } from '../assets/mcp-ui-styles.generated.ts';
import type { TokenScheme } from '../domain/token-contract.ts';
import {
  MCP_UI_STYLE_VARIABLE_KEYS,
  type McpUiHostStylesBundle,
  type McpUiResolvedHostStyles,
  type McpUiStyleVariableKey,
  type McpUiStyleVariables,
} from './mcp-ui-style-keys.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Resolve all 76 standard MCP Apps CSS variables for a Fresh-UI `theme` preset and `colorScheme`
 * (`'light'` or `'dark'`) for `ui/initialize` and `ui/notifications/host-context-changed`.
 *
 * Rejects unknown preset names, invalid color schemes, or incomplete custom bundles fail-closed.
 * Pass a custom `bundle` parsed from `buildTokens().files['mcp-ui-styles.json']` when app
 * overrides are active.
 */
export function resolveMcpUiHostStyles(
  theme: string,
  colorScheme: TokenScheme,
  bundle: McpUiHostStylesBundle = mcpUiStyles,
): McpUiResolvedHostStyles {
  if (colorScheme !== 'light' && colorScheme !== 'dark') {
    throw new Error(
      `Invalid MCP UI colorScheme "${String(colorScheme)}"; expected "light" or "dark".`,
    );
  }
  if (!isPlainObject(bundle) || !isPlainObject(bundle.presets)) {
    throw new Error('Invalid MCP UI host styles bundle: expected an object with a "presets" map.');
  }
  if (typeof theme !== 'string' || !Object.hasOwn(bundle.presets, theme)) {
    throw new Error(`Unknown Fresh-UI token preset "${String(theme)}" for MCP UI host styles.`);
  }
  const presetStyles = bundle.presets[theme];
  if (!isPlainObject(presetStyles) || !Object.hasOwn(presetStyles, colorScheme)) {
    throw new Error(
      `MCP UI host styles bundle is missing "${colorScheme}" scheme for preset "${theme}".`,
    );
  }
  const rawVars = presetStyles[colorScheme];
  if (!isPlainObject(rawVars)) {
    throw new Error(
      `MCP UI host styles bundle has invalid "${colorScheme}" variable map for preset "${theme}".`,
    );
  }

  const variables = {} as Record<McpUiStyleVariableKey, string>;
  for (const key of MCP_UI_STYLE_VARIABLE_KEYS) {
    const val = Object.hasOwn(rawVars, key) ? rawVars[key] : undefined;
    if (typeof val !== 'string' || val.trim().length === 0) {
      throw new Error(
        `MCP UI host styles bundle for "${theme}" (${colorScheme}) is missing valid value for "${key}".`,
      );
    }
    variables[key] = val;
  }

  return Object.freeze({
    theme,
    colorScheme,
    variables: Object.freeze(variables) as McpUiStyleVariables,
  });
}
