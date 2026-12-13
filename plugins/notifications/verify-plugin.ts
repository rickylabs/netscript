/**
 * Manifest and contract-soundness verification for `@netscript/plugin-notifications` (`S-M4`).
 *
 * @module
 */

import {
  type PluginVerificationResult,
  runPluginVerificationCli,
  verifyPlugin,
} from '@netscript/plugin';
import {
  notificationsContract,
  notificationsInboxStreamEndpoint,
} from '@netscript/plugin-notifications-core/contracts/v1';
import { notificationsPlugin } from './src/public/mod.ts';
import { PLUGIN_PACKAGE_VERSION } from './src/package-metadata.generated.ts';

export type { InspectionReport } from '@netscript/plugin';

const EXPECTED_V1_ROUTE_COUNT = 28;

/**
 * Verify that the notifications plugin manifest exposes all required contribution axes,
 * SDK client metadata, closed 28-procedure v1 contract, and authenticated inbox stream endpoint.
 */
export function verifyNotificationsPlugin(): PluginVerificationResult {
  const base = verifyPlugin(notificationsPlugin, {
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

  const extraErrors: string[] = [];
  const routeKeys = Object.keys(notificationsContract);
  if (routeKeys.length !== EXPECTED_V1_ROUTE_COUNT) {
    extraErrors.push(
      `expected ${EXPECTED_V1_ROUTE_COUNT} v1 contract procedures, found ${routeKeys.length}`,
    );
  }
  if (
    notificationsInboxStreamEndpoint.path !== '/api/v1/notifications/inbox/stream' ||
    notificationsInboxStreamEndpoint.access.authentication !== 'required'
  ) {
    extraErrors.push(
      'expected authenticated notificationsInboxStreamEndpoint at /api/v1/notifications/inbox/stream',
    );
  }
  const sdkClients = notificationsPlugin.contributions?.sdkClients ?? [];
  if (!sdkClients.some((c) => c.id === '@netscript/plugin-notifications:client')) {
    extraErrors.push('expected @netscript/plugin-notifications:client sdkClients contribution');
  }

  if (extraErrors.length === 0) return base;
  return {
    ...base,
    ok: false,
    findings: [...base.findings, ...extraErrors],
  };
}

if (import.meta.main) {
  runPluginVerificationCli(verifyNotificationsPlugin());
}
