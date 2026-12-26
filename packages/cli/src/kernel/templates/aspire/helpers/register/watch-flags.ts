/**
 * Shared Deno watch-flag detection for generated Aspire resource registration helpers.
 *
 * Recognizes bare `--watch` / `--watch-hmr` as well as path-qualified forms such as
 * `--watch=src` and `--watch-hmr=src`, while ignoring unrelated flags such as `--watch-exclude=...`.
 *
 * @module
 */

/** Returns true when a single Deno CLI flag enables watch or HMR watch mode. */
export function isDenoWatchFlag(flag: string): boolean {
  return flag === '--watch' ||
    flag === '--watch-hmr' ||
    flag.startsWith('--watch=') ||
    flag.startsWith('--watch-hmr=');
}

/** Returns true when `watchMode` is enabled or any effective flag enables Deno watch mode. */
export function hasDenoWatchMode(
  watchMode: boolean,
  effectivePermissions: readonly string[],
): boolean {
  return watchMode || effectivePermissions.some(isDenoWatchFlag);
}

/**
 * Generates an inline runtime expression testing whether a resolved `perms` array enables Deno
 * watch or HMR watch mode (bare or path-qualified).
 */
export function renderPermsHasWatchExpr(permsVar: string): string {
  return `${permsVar}.some((f) => f === '--watch' || f === '--watch-hmr' || f.startsWith('--watch=') || f.startsWith('--watch-hmr='))`;
}
