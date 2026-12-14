import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import type { NotificationInboxDataSource } from '@netscript/fresh-ui/interactive';
import type {
  createPluginInboxDataSource,
  PluginInboxDataSource,
} from '@netscript/plugin-notifications-core/sdk';
import {
  buildNotificationsBreakersPanel,
  buildNotificationsCliHintsPanel,
  buildNotificationsLedgerPanel,
  notificationsDevToolsEnvelope,
} from '../frontend/mod.ts';
import inspector from '../frontend/inspector-html.ts';

type Assignable<T extends NotificationInboxDataSource> = T;
type PluginSource = Assignable<PluginInboxDataSource>;
type FactorySource = Assignable<ReturnType<typeof createPluginInboxDataSource>>;

Deno.test('SDK and plugin sources satisfy the standalone browser interface without an adapter', () => {
  const assign = (source: PluginSource | FactorySource): NotificationInboxDataSource => source;
  assertEquals(typeof assign, 'function');
});

Deno.test('DevTools exposes only read procedures and copyable commands, with live controls confined to the inspector', () => {
  assertEquals(notificationsDevToolsEnvelope.requires?.procedures?.map((p) => p.kind), ['read']);
  const panel = buildNotificationsCliHintsPanel();
  assert(panel.kind === 'stack');
  const commands = panel.children.filter((n) => n.kind === 'code').map((n) => n.text);
  assertEquals(commands.length, 2);
  assertStringIncludes(commands[0], '/api/v1/notifications/operator/send-test');
  assertStringIncludes(commands[1], '/api/v1/notifications/operator/simulate-window');
  assertStringIncludes(commands[1], '"atIso"');
  assertStringIncludes(inspector, 'event.source !== window.parent');
  assertStringIncludes(inspector, '<th class="mono">Provider</th>');
  assertStringIncludes(inspector, 'color-scheme: light dark');
  // The MCP Apps iframe allows scripts but prohibits native form submission.
  assert(!inspector.includes('type="submit"'));
  assertStringIncludes(inspector, 'form.reportValidity()');
  assert(!inspector.includes('innerHTML'));
  assert(!inspector.includes('JSON.stringify(res,'));
});

Deno.test('ledger and breaker provider cells use the same read-only code presentation', () => {
  const provider = 'webpush';
  const ledger = buildNotificationsLedgerPanel([{
    id: 'attempt',
    deliveryId: 'delivery',
    notificationId: 'notification',
    tenantKey: 'tenant',
    recipientDigest: 'private-digest',
    channel: 'push',
    provider,
    outcomeStatus: 'accepted',
    attemptNumber: 1,
    recordedAt: Temporal.Instant.from('2026-01-01T00:00:00Z'),
  }]);
  const breakers = buildNotificationsBreakersPanel({
    endpointCounts: { active: 1, probation: 0, retired: 0, invalid: 0 },
    outboxPendingCount: 0,
    snoozedCount: 0,
    breakers: [{
      scope: { provider, credentialId: 'v1', relayOrigin: 'https://relay.example' },
      state: 'closed',
      failureCount: 0,
    }],
  });
  assert(ledger.kind === 'table' && breakers.kind === 'stack');
  const health = breakers.children.find((node) => node.kind === 'table');
  assert(health?.kind === 'table');
  for (const table of [ledger, health]) {
    assertEquals(table.rows[0][table.columns.indexOf('Provider')], {
      kind: 'code',
      text: provider,
    });
    assert(!JSON.stringify(table).includes('private-digest'));
  }
});
