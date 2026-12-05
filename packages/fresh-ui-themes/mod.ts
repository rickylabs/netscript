/**
 * Theme presets, the generated token catalog and theme documentation for the Fresh UI copy registry.
 *
 * The token catalog `registry/theme/tokens.json` is build output. Its authored DTCG source and
 * resolver live in `@netscript/fresh-ui` (`tokens/v2/`), which `deno task tokens:build` compiles.
 *
 * `@netscript/fresh-ui` merges this content into its `FRESH_UI_REGISTRY_CONTENT` lookup, so CLI
 * and MCP registry commands read one map. Import this package directly only to read theme bytes
 * without the component registry.
 *
 * @example Read a theme preset stylesheet
 * ```ts
 * import { FRESH_UI_THEME_REGISTRY_CONTENT } from '@netscript/fresh-ui-themes';
 *
 * const utility = FRESH_UI_THEME_REGISTRY_CONTENT['registry/theme/presets/studio-utility.css'];
 * console.log(utility?.includes('--ns-') ?? false);
 * ```
 *
 * @module
 */

export { FRESH_UI_THEME_REGISTRY_CONTENT } from './themes.generated.ts';
