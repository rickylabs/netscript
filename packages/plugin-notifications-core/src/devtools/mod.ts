/**
 * Read-only NetScript DevTools UI node builders (`RFC 0005` closed `DevToolsUiNode` vocabulary)
 * and authorized interactive MCP App / Frontend descriptor helpers (`RFC 0010` / `0014`).
 *
 * @module
 */

import type {
  DevToolsCell,
  DevToolsContributionEnvelope,
  DevToolsUiNode,
} from '@netscript/devtools-core';
import { DEVTOOLS_FAMILY } from '@netscript/devtools-core';
import type { DeliveryLedgerEntry } from '../domain/target/mod.ts';
import type { CircuitBreakerSnapshot } from '../ports/security/mod.ts';

/** Bounded read-only snapshot rendered inside `notifications.console/v1` and `plugin.detail/v1`. */
export interface NotificationsDevToolsSnapshot {
  readonly pluginMountId: string;
  readonly activeAdapters: readonly string[];
  readonly outboxPendingCount: number;
  readonly snoozedCount: number;
  readonly endpointCounts: {
    readonly active: number;
    readonly probation: number;
    readonly retired: number;
    readonly invalid: number;
  };
  readonly recentAttempts: readonly DeliveryLedgerEntry[];
  readonly breakers: readonly CircuitBreakerSnapshot[];
}

function outcomeTone(status: string): 'ok' | 'warn' | 'error' {
  if (status === 'accepted') return 'ok';
  if (status === 'suppressed' || status === 'rate_limited' || status === 'probation') return 'warn';
  return 'error';
}

/** Build the read-only Delivery Ledger `DevToolsUiNode` table (strictly redacted). */
export function buildNotificationsLedgerPanel(
  entries: readonly DeliveryLedgerEntry[],
): DevToolsUiNode {
  const rows: (readonly DevToolsCell[])[] = entries.slice(0, 50).map((entry) => [
    { kind: 'code', text: entry.deliveryId.slice(0, 12) },
    { kind: 'text', text: entry.channel },
    { kind: 'code', text: entry.provider ?? '—' },
    { kind: 'text', text: entry.relayOrigin ?? '—', tone: 'muted' },
    { kind: 'text', text: entry.httpStatus !== undefined ? String(entry.httpStatus) : '—' },
    { kind: 'badge', text: entry.outcomeStatus, tone: outcomeTone(entry.outcomeStatus) },
    { kind: 'text', text: entry.ttlSeconds !== undefined ? `${entry.ttlSeconds}s` : '—' },
    entry.traceId
      ? { kind: 'link', label: 'Trace', link: { target: 'aspire.trace', traceId: entry.traceId } }
      : { kind: 'text', text: '—', tone: 'muted' },
  ]);

  return {
    kind: 'table',
    columns: ['Delivery', 'Channel', 'Provider', 'Relay', 'HTTP', 'Outcome', 'TTL', 'Trace'],
    rows,
    emptyText: 'No notification delivery attempts recorded yet.',
  };
}

/** Build the read-only Circuit Breaker & Endpoint Health `DevToolsUiNode` stack. */
export function buildNotificationsBreakersPanel(
  snapshot: Pick<
    NotificationsDevToolsSnapshot,
    'endpointCounts' | 'breakers' | 'outboxPendingCount' | 'snoozedCount'
  >,
): DevToolsUiNode {
  const breakerRows: (readonly DevToolsCell[])[] = snapshot.breakers.map((b) => [
    { kind: 'code', text: b.scope.provider },
    { kind: 'code', text: b.scope.credentialId },
    { kind: 'text', text: b.scope.relayOrigin },
    {
      kind: 'badge',
      text: b.state,
      tone: b.state === 'closed' ? 'ok' : b.state === 'half_open' ? 'warn' : 'error',
    },
    { kind: 'text', text: String(b.failureCount) },
  ]);

  return {
    kind: 'stack',
    direction: 'column',
    children: [
      {
        kind: 'keyValue',
        entries: [
          { key: 'Active endpoints', value: String(snapshot.endpointCounts.active) },
          { key: 'Probation endpoints', value: String(snapshot.endpointCounts.probation) },
          { key: 'Retired endpoints', value: String(snapshot.endpointCounts.retired) },
          { key: 'Invalid endpoints', value: String(snapshot.endpointCounts.invalid) },
          { key: 'Outbox pending', value: String(snapshot.outboxPendingCount) },
          { key: 'Snoozed items', value: String(snapshot.snoozedCount) },
        ],
      },
      {
        kind: 'table',
        columns: ['Provider', 'Credential', 'Relay Origin', 'State', 'Failures'],
        rows: breakerRows,
        emptyText: 'All push circuit breakers are closed with zero credential failures.',
      },
    ],
  };
}

/** Build RFC 0005 read-only operator invocation hints (`code` nodes). */
export function buildNotificationsCliHintsPanel(): DevToolsUiNode {
  return {
    kind: 'stack',
    direction: 'column',
    children: [
      {
        kind: 'text',
        text:
          'Mutations stay outside DevTools v1. Use the authorized MCP App inspector or authenticated operator API endpoints (CLI shorthands planned):',
        tone: 'muted',
      },
      {
        kind: 'code',
        lang: 'shell',
        text:
          'POST /api/v1/notifications/operator/test-send  # { "bindingId": "<id>", "dryRun": true }',
      },
      {
        kind: 'code',
        lang: 'shell',
        text:
          'POST /api/v1/notifications/operator/simulate-window  # { "timeZone": "Europe/Zurich", "nowIso": "2026-03-29T01:30:00Z", "ttlSeconds": 3600 }',
      },
    ],
  };
}

/** Build the standard `DEVTOOLS_FAMILY` v1 envelope contributed by `plugins/notifications`. */
export function buildNotificationsDevToolsEnvelope(
  pluginKind: string = 'notifications',
): DevToolsContributionEnvelope {
  return {
    contract: DEVTOOLS_FAMILY,
    pluginKind,
    contributions: [
      {
        kind: 'panel',
        id: 'delivery-ledger',
        apiMajor: 1,
        title: 'Notification Delivery Ledger',
        description: 'Redacted recent push & in-app delivery attempts.',
        icon: 'bell',
        zone: 'notifications.console/v1',
        order: 0,
      },
      {
        kind: 'panel',
        id: 'breakers-and-endpoints',
        apiMajor: 1,
        title: 'Circuit Breakers & Endpoints',
        description: 'Scoped push relay breaker states and active/probation/retired counts.',
        icon: 'shield-alert',
        zone: 'plugin.detail/v1',
        order: 10,
      },
    ],
    requires: {
      procedures: [
        {
          protocol: { family: 'netscript.devtools-data', major: 1 },
          id: 'notifications:console-snapshot',
          module: '@netscript/plugin-notifications/devtools/procedures',
          export: 'notificationsConsoleSnapshot',
          kind: 'read',
        },
      ],
    },
  };
}
