/**
 * Runtime resolver returning all 76 concrete MCP Apps (`2026-01-26`) CSS style variables for
 * any shipped Fresh-UI preset (or custom `buildTokens()` bundle) in `light` or `dark` mode.
 *
 * @module
 */

import { mcpUiStyles } from '../assets/mcp-ui-styles.generated.ts';
import type { TokenScheme } from '../domain/token-contract.ts';
import type {
  McpUiHostStylesBundle,
  McpUiResolvedHostStyles,
} from './mcp-ui-style-keys.ts';

/**
 * Resolve all 76 standard MCP Apps CSS variables for a Fresh-UI `theme` preset and `colorScheme`
 * (`'light'` or `'dark'`) for `ui/initialize` and `ui/notifications/host-context-changed`.
 *
 * Rejects unknown preset names or invalid color schemes fail-closed. Pass a custom
 * `bundle` parsed from `buildTokens().files['mcp-ui-styles.json']` when app overrides are active.
 */
export function resolveMcpUiHostStyles(
  theme: string,
  colorScheme: TokenScheme,
  bundle: McpUiHostStylesBundle = mcpUiStyles,
): McpUiResolvedHostStyles {
  if (colorScheme !== 'light' && colorScheme !== 'dark') {
    throw new Error(`Invalid MCP UI colorScheme "${String(colorScheme)}"; expected "light" or "dark".`);
  }
  if (!Object.hasOwn(bundle.presets, theme)) {
    throw new Error(`Unknown Fresh-UI token preset "${theme}" for MCP UI host styles.`);
  }
  const presetStyles = bundle.presets[theme]!;
  return Object.freeze({
    theme,
    colorScheme,
    variables: Object.freeze({ ...presetStyles[colorScheme] }),
  });
}
