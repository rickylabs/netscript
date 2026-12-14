/**
 * NetScript adapter contract for `@netscript/plugin-notifications`.
 *
 * @module
 */

import {
  type InstallStarterResource,
  type ItemScaffolder,
  type NetScriptPlugin,
  type ScaffoldArtifact,
  textArtifact,
} from '@netscript/plugin/adapter';
import { PLUGIN_PACKAGE_VERSION } from '../package-metadata.generated.ts';
import {
  DEFAULT_NOTIFICATIONS_CONTRACT_INPUT,
  DEFAULT_NOTIFICATIONS_SW_INPUT,
  notificationsContractScaffolder,
  notificationsServiceWorkerScaffolder,
} from './resources/mod.ts';

const controlPlaneModuleScaffolder: ItemScaffolder<Readonly<Record<string, never>>> = {
  name: 'control-plane-module',
  emit(): readonly ScaffoldArtifact[] {
    return [
      textArtifact(
        'notifications/plugin.ts',
        `/** Generated notifications control-plane module. */\n\nexport { notificationsPlugin } from '@netscript/plugin-notifications';\n`,
      ),
    ];
  },
};

/** Options controlling starter resources emitted during plugin installation. */
export interface NotificationsAdapterOptions {
  /** Emit the zero-PII constant-fallback Service Worker starter (`true` by default). */
  readonly includeServiceWorker?: boolean;
}

/** Build the starter resource list for `netscript plugin install notifications`. */
export function buildNotificationsStarterResources(
  options: NotificationsAdapterOptions = {},
): readonly InstallStarterResource[] {
  const resources: InstallStarterResource[] = [
    { scaffolder: controlPlaneModuleScaffolder, input: {} },
    { scaffolder: notificationsContractScaffolder, input: DEFAULT_NOTIFICATIONS_CONTRACT_INPUT },
  ];
  if (options.includeServiceWorker !== false) {
    resources.push({
      scaffolder: notificationsServiceWorkerScaffolder,
      input: DEFAULT_NOTIFICATIONS_SW_INPUT,
    });
  }
  return resources;
}

/** Default starter resources emitted by `netscript plugin install notifications`. */
export const notificationsStarterResources: readonly InstallStarterResource[] =
  buildNotificationsStarterResources();

/** Create the thin adapter connector consumed by `@netscript/plugin/adapter`. */
export function createNotificationsAdapterPlugin(
  options: NotificationsAdapterOptions = {},
): NetScriptPlugin {
  return {
    name: '@netscript/plugin-notifications',
    kind: 'notifications',
    displayName: 'Notifications',
    install: {
      dependencySpecifier: `jsr:@netscript/plugin-notifications@${PLUGIN_PACKAGE_VERSION}`,
      starterResources: buildNotificationsStarterResources(options),
      configParams: [
        'NETSCRIPT_NOTIFICATIONS_APP_ORIGIN',
        'NETSCRIPT_NOTIFICATIONS_AUTHORITY_URL',
        'NETSCRIPT_WEBPUSH_VAPID_PUBLIC_KEY',
        'NETSCRIPT_WEBPUSH_VAPID_PRIVATE_KEY',
        'NETSCRIPT_WEBPUSH_VAPID_SUBJECT',
      ],
      wiringEntry: '@netscript/plugin-notifications/services',
    },
    doctor: {
      healthEndpoint: '/health',
      requiredConfigKeys: ['NETSCRIPT_NOTIFICATIONS_APP_ORIGIN'],
    },
    info: {
      capabilities: [
        'typed notification contracts & projections',
        'standalone & push-connected in-app inbox',
        'sovereign W3C Web Push (RFC 8030/8291/8292)',
        'FCM HTTP v1 (token & fid)',
        'provider-neutral email channel & signed delivery webhooks',
        'PostgreSQL-only & KV store modes with operator delivery controls',
        'Temporal quiet hours & staffed-hours scheduling',
        'DevTools delivery ledger & MCP App inspector',
      ],
      versionSource: 'package',
    },
    update: {
      strategy: 'dependency',
      targetSpecifier: `jsr:@netscript/plugin-notifications@${PLUGIN_PACKAGE_VERSION}`,
    },
    remove: {
      strategy: 'manifest-only',
    },
    resources: [],
  };
}

/** Default thin adapter plugin for `@netscript/plugin-notifications`. */
export const notificationsAdapterPlugin: NetScriptPlugin = createNotificationsAdapterPlugin();
