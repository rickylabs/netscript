/**
 * Factory-owned discovery metadata for host tooling.
 *
 * Frontend contributions are discovered through the plugin manifest's frontend pointer, never by
 * scanning source for factory calls. These declarations tell the source scanner that the frontend
 * factories are known and contribute no registry axis of their own.
 *
 * @module
 */

/**
 * Registry axes for exported factories; null excludes values without a contribution id.
 *
 * @example
 * ```ts
 * import { NETSCRIPT_CONTRIBUTION_BUILDERS } from '@netscript/plugin-frontend-core/discovery';
 * const patterns = NETSCRIPT_CONTRIBUTION_BUILDERS;
 * console.log(patterns.map((pattern) => pattern.callee)); // ['defineFrontend', 'defineAppDescriptor']
 * ```
 *
 * Pass these immutable patterns through the plugin SDK's `additionalBuilders` option.
 * `defineFrontend` and `defineAppDescriptor` build the envelope that the manifest's frontend
 * pointer exports; they are not independent id-based registry entries.
 */
export const NETSCRIPT_CONTRIBUTION_BUILDERS: readonly Readonly<{
  callee: string;
  axis: string | null;
}>[] = Object.freeze([
  Object.freeze({ callee: 'defineFrontend', axis: null }),
  Object.freeze({ callee: 'defineAppDescriptor', axis: null }),
]);
