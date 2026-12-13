/**
 * Frontend contribution entrypoint for `@netscript/plugin-notifications`.
 *
 * Contributes:
 * 1. Read-only `DEVTOOLS_FAMILY` v1 envelope targeting `'notifications.console/v1'` & `'plugin.detail/v1'`.
 * 2. Authorized `APP_FAMILY` v1 `mcp-app-resource` (`ui://netscript-notifications/inspector`) with
 *    restrictive CSP and host-mediated operator procedure grants (`operatorListLedger`,
 *    `operatorSimulateWindow`, `operatorSendTest`).
 *
 * @module
 */

import type { DevToolsContributionEnvelope } from '@netscript/devtools-core';
import {
  APP_FAMILY,
  type AppContributionEnvelope,
  type McpAppResourceContribution,
} from '@netscript/plugin-frontend-core';
import {
  buildNotificationsBreakersPanel,
  buildNotificationsCliHintsPanel,
  buildNotificationsDevToolsEnvelope,
  buildNotificationsLedgerPanel,
} from '@netscript/plugin-notifications-core/devtools';

/** Read-only DevTools contribution envelope (`notifications.console/v1` + `plugin.detail/v1`). */
export const notificationsDevToolsEnvelope: DevToolsContributionEnvelope =
  buildNotificationsDevToolsEnvelope('notifications');

/** Interactive MCP App Notification & Push Inspector resource contribution. */
export const notificationsInspectorResource: McpAppResourceContribution = {
  kind: 'mcp-app-resource',
  id: 'notifications-inspector',
  apiMajor: 1,
  title: 'Notification & Push Inspector',
  description:
    'Authorized operator console for redacted delivery ledger filtering, DST window simulation, and confirmed test push delivery.',
  resourceUri: 'ui://netscript-notifications/inspector',
  htmlAssetExport: './mcp-apps/inspector',
  _meta: {
    ui: {
      csp: {
        connectDomains: [],
      },
      permissions: {
        clipboardWrite: {},
      },
    },
  },
  procedureId: 'operatorListLedger',
  owningService: 'notifications',
};

/** App-family frontend contribution envelope exposing the MCP App inspector & operator procedures. */
export const notificationsAppEnvelope: AppContributionEnvelope = {
  contract: APP_FAMILY,
  pluginKind: 'notifications',
  contributions: [
    notificationsInspectorResource,
    {
      kind: 'procedure',
      id: 'operator-list-ledger',
      apiMajor: 1,
      title: 'List Redacted Delivery Ledger',
      procedureId: 'operatorListLedger',
      owningService: 'notifications',
    },
    {
      kind: 'procedure',
      id: 'operator-simulate-window',
      apiMajor: 1,
      title: 'Simulate Delivery Window',
      procedureId: 'operatorSimulateWindow',
      owningService: 'notifications',
    },
    {
      kind: 'procedure',
      id: 'operator-send-test',
      apiMajor: 1,
      title: 'Send Confirmed Test Push',
      procedureId: 'operatorSendTest',
      owningService: 'notifications',
    },
  ],
};

/** All contribution envelopes exported by `@netscript/plugin-notifications/frontend`. */
export const frontendEnvelopes: readonly [
  DevToolsContributionEnvelope,
  AppContributionEnvelope,
] = [
  notificationsDevToolsEnvelope,
  notificationsAppEnvelope,
];

export {
  buildNotificationsBreakersPanel,
  buildNotificationsCliHintsPanel,
  buildNotificationsLedgerPanel,
};

export default frontendEnvelopes;
