/**
 * Notifications plugin adapter CLI entrypoint.
 *
 * @module
 */

import { createPluginAdapter, type PluginCliEntrypoint } from '@netscript/plugin/adapter';
import { notificationsAdapterPlugin } from './src/adapter/plugin.ts';

export type {
  PluginCliArgs,
  PluginCliEntrypoint,
  PluginCliResult,
} from '@netscript/plugin/adapter';

/** Notifications adapter CLI entrypoint. */
const cli: PluginCliEntrypoint = createPluginAdapter(notificationsAdapterPlugin).toCli();

export default cli;
