/**
 * Factory-owned discovery metadata for host tooling.
 *
 * Notification kinds and contracts are typed schema definitions composed into application gateways
 * and services, not standalone id-based plugin registry entries. These declarations tell the
 * source scanner that the notification contract factories are known and contribute no registry
 * axis of their own.
 *
 * @module
 */

/**
 * Registry axes for exported factories; `null` excludes schema definitions without a registry id.
 *
 * @example
 * ```ts
 * import { NETSCRIPT_CONTRIBUTION_BUILDERS } from '@netscript/plugin-notifications-core/discovery';
 * const patterns = NETSCRIPT_CONTRIBUTION_BUILDERS;
 * console.log(patterns.map((pattern) => pattern.callee));
 * // ['defineNotificationContract', 'defineNotificationKind']
 * ```
 *
 * Pass these immutable patterns through the plugin SDK's `additionalBuilders` option.
 */
export const NETSCRIPT_CONTRIBUTION_BUILDERS: readonly Readonly<{
  callee: string;
  axis: string | null;
}>[] = Object.freeze([
  Object.freeze({ callee: 'defineNotificationContract', axis: null }),
  Object.freeze({ callee: 'defineNotificationKind', axis: null }),
]);
