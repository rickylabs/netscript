/**
 * `@netscript/plugin-notifications` — Thin NetScript delivery plugin for notifications, push
 * delivery, and composable in-app inbox.
 *
 * @module
 */

export { notificationsPlugin } from './src/public/mod.ts';
export {
  createNotificationsAdapterPlugin,
  notificationsAdapterPlugin,
} from './src/adapter/plugin.ts';
export { verifyNotificationsPlugin } from './verify-plugin.ts';
export type { PluginManifest, PluginVerificationResult } from '@netscript/plugin';
