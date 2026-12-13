/**
 * Plugin manifest for `@netscript/plugin-notifications`.
 *
 * Strictly thin Archetype-5 manifest delegating all contracts, delivery logic, and adapters to
 * `@netscript/plugin-notifications-core`, `@netscript/push-webpush`, and `@netscript/push-fcm`.
 *
 * @module
 */

import { definePlugin, type PluginManifest } from '@netscript/plugin';
import { PLUGIN_PACKAGE_VERSION } from '../package-metadata.generated.ts';

const NOTIFICATIONS_PERMISSIONS = [
  '--unstable-kv',
  '--allow-net',
  '--allow-env',
  '--allow-read',
] as const;

const notificationsManifest = definePlugin(
  '@netscript/plugin-notifications',
  PLUGIN_PACKAGE_VERSION,
)
  .withDisplayName('Notifications')
  .withType('background-processor')
  .withDescription(
    'First-class notifications, sovereign Web Push, FCM HTTP v1, and composable in-app inbox for NetScript.',
  )
  .withAuthor('NetScript Team')
  .withLicense('Apache-2.0')
  .withTags(['notifications', 'inbox', 'push', 'webpush', 'fcm', 'realtime'])
  .withPermissions(NOTIFICATIONS_PERMISSIONS)
  .withService({
    name: 'notifications-api',
    entrypoint: './services/src/main.ts',
  })
  .withBackgroundProcessor({
    name: 'notifications-processor',
    entrypoint: './processor/src/main.ts',
    concurrency: 1,
  })
  .withStreamTopics([
    {
      name: 'notifications.inbox',
      subject: 'notifications.inbox.*',
    },
  ])
  .withContractVersions([
    {
      version: 'v1',
      loader: './contracts/v1/mod.ts',
    },
  ])
  .withSdkClients([
    {
      protocol: { family: 'netscript.sdk-client', major: 1 },
      id: '@netscript/plugin-notifications:client',
      module: '@netscript/plugin-notifications-core/sdk',
      export: 'createNotificationsSdkClientContribution',
      targets: ['browser', 'server'],
    },
  ])
  .withRuntimeConfigTopics([
    {
      name: 'notifications',
      schemaPath: './runtime/notifications.schema.json',
    },
  ])
  .withFrontend({
    export: './frontend',
    framework: 'fresh',
  })
  .withDoctor('./src/adapter/plugin.ts')
  .withMetadata({
    repository: 'https://github.com/rickylabs/netscript',
    documentation: 'https://netscript.dev/plugins/notifications',
    features: [
      'Typed NotificationContract & channel projections',
      'Composable In-App Inbox (standalone & push-connected)',
      'Sovereign W3C Web Push (RFC 8030/8291/8292 + Declarative)',
      'Firebase Cloud Messaging HTTP v1 (token & fid)',
      'Temporal quiet hours & tenant staffed-hours scheduling',
      'Read-only DevTools console & authorized MCP App inspector',
    ],
    requirements: {
      deno: '>=2.9.0',
      netscript: '>=0.0.11',
    },
  })
  .build();

/** Plugin manifest for NetScript Notifications. */
export const notificationsPlugin: PluginManifest = notificationsManifest;
