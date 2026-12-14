/**
 * Notifications plugin adapter scaffold entrypoint.
 *
 * @module
 */

import {
  createPluginAdapter,
  type PluginScaffoldEntrypoint,
  runPluginScaffoldCli,
  type ScaffoldResult,
} from '@netscript/plugin/adapter';
import { createNotificationsAdapterPlugin } from './src/adapter/plugin.ts';

export type {
  AppTarget,
  FrontendFramework,
  PluginLogger,
  PluginScaffoldEntrypoint,
  ScaffolderContext,
  ScaffoldResult,
} from '@netscript/plugin/adapter';

/** Notifications adapter scaffold entrypoint (supports `includeServiceWorker: false`). */
const scaffold: PluginScaffoldEntrypoint = (context): Promise<ScaffoldResult> => {
  const config = context.options.configuration;
  const includeSwFlag = config !== null && typeof config === 'object'
    ? Reflect.get(config, 'includeServiceWorker')
    : undefined;
  const includeServiceWorker = includeSwFlag === false ? false : true;
  return createPluginAdapter(createNotificationsAdapterPlugin({ includeServiceWorker }))
    .toScaffold()(context);
};

export default scaffold;

if (import.meta.main) {
  await runPluginScaffoldCli(scaffold);
}
