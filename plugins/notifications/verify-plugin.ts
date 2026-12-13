/**
 * Manifest verification for `@netscript/plugin-notifications`.
 *
 * @module
 */

import {
  type PluginVerificationResult,
  runPluginVerificationCli,
  verifyPlugin,
} from '@netscript/plugin';
import { notificationsPlugin } from './src/public/mod.ts';
import { PLUGIN_PACKAGE_VERSION } from './src/package-metadata.generated.ts';

export type { InspectionReport } from '@netscript/plugin';

/** Verify that the notifications plugin manifest exposes all required contribution axes. */
export function verifyNotificationsPlugin(): PluginVerificationResult {
  return verifyPlugin(notificationsPlugin, {
    name: '@netscript/plugin-notifications',
    version: PLUGIN_PACKAGE_VERSION,
    services: [{
      name: 'notifications-api',
      message: 'expected a notifications-api service contribution',
    }],
    backgroundProcessors: [{
      name: 'notifications-processor',
      message: 'expected a notifications-processor background child contribution',
    }],
    contractVersions: [{
      version: 'v1',
      loader: './contracts/v1/mod.ts',
      message: 'expected the notifications v1 contract contribution',
    }],
    runtimeConfigTopics: [{
      name: 'notifications',
      message: 'expected the notifications runtime config topic contribution',
    }],
  });
}

if (import.meta.main) {
  runPluginVerificationCli(verifyNotificationsPlugin());
}
