import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import {
  createInMemoryInboxDataSource,
  type InboxNotificationItem,
  type InboxRealtimeEvent,
  isNotificationExpired,
  notificationAge,
  type NotificationInboxDataSource,
  type PushSubscriptionController,
  quietHoursError,
  resolveSnoozeTime,
  safeNotificationUrl,
  useNotificationInbox,
  useNotificationPreferences,
  usePushSubscription,
} from '../../../interactive.ts';
import { inboxMachine } from '../../../src/runtime/notifications/use-inbox.ts';
import { NotificationActions } from '../../../registry/components/ui/notification-actions.tsx';
import { NotificationInbox } from '../../../registry/components/ui/notification-inbox.tsx';
import { NotificationFeed } from '../../../registry/components/ui/notification-feed.tsx';
import { NotificationPreferences } from '../../../registry/components/ui/notification-preferences.tsx';
import { NotificationSnoozeTimeField } from '../../../registry/components/ui/notification-snooze-time-field.tsx';
import { PushDeviceList } from '../../../registry/components/ui/push-device-list.tsx';
import { PushPermissionBanner } from '../../../registry/components/ui/push-permission-banner.tsx';
import { controller, item, preferences } from '../../contracts/utility-notifications.tsx';

function hook<T>(useModel: () => T): T {
  let result!: T;
  function Harness() {
    result = useModel();
    return null;
  }
  render(<Harness />);
  return result;
}
const noop = () => {};
const items = [item, { ...item, id: 'n2' }];
function source() {
  return createInMemoryInboxDataSource({ items, preferences });
}

Deno.test('useNotificationInbox rolls back one failed write without losing other edits', async () => {
  const dataSource = { ...source(), archive: () => Promise.reject(new Error('offline')) };
  const inbox = hook(() => useNotificationInbox({ dataSource, initialPage: { items } }));
  const read = () => inbox.snapshot.value;
  const archived = inbox.archive([item.id]);
  assertEquals(read().items.length, 1);
  assertEquals(read().counts.archived, 1);
  const marked = inbox.markRead(['n2']);
  assertEquals(read().counts.unread, 0);
  await Promise.all([archived, marked]);
  assertEquals(read().counts.unread, 1);
  assertEquals(read().items.length, 2);
  assertEquals(read().error, 'rollback');
  assertStringIncludes(render(<NotificationFeed inbox={inbox} />), 'Change undone');
});

Deno.test('useNotificationInbox tab transitions, read-all, seen, archive and snooze', async () => {
  const inbox = hook(() => useNotificationInbox({ dataSource: source(), initialPage: { items } }));
  const first = () => inbox.snapshot.value.items[0];
  await inbox.markSeen([item.id]);
  assert(first().seenAt);
  await inbox.markAllRead();
  assertEquals(inbox.snapshot.value.counts.unread, 0);
  await inbox.markUnread([item.id]);
  await inbox.selectTab('unread');
  assertEquals(first().id, item.id);
  await inbox.snooze(item.id, '2099-01-01T00:00:00Z');
  assertEquals(inbox.snapshot.value.items, []);
  await inbox.selectTab('snoozed');
  assert(first().snoozedUntil);
  await inbox.unsnooze(item.id);
  await inbox.selectTab('all');
  await inbox.archive([item.id]);
  await inbox.selectTab('archived');
  assert(first().archivedAt);
  await inbox.unarchive([item.id]);
  assertEquals(inbox.snapshot.value.counts.all, 2);
});

Deno.test('pagination failure preserves cursor and retries exactly the failed page', async () => {
  const memory = source();
  let fail = true;
  const dataSource: NotificationInboxDataSource = {
    ...memory,
    list(query) {
      if (query.cursor && fail) {
        fail = false;
        return Promise.reject(new Error());
      }
      return memory.list(query);
    },
  };
  const inbox = hook(() => useNotificationInbox({ dataSource, pageSize: 1 }));
  await inbox.refresh();
  await inbox.loadMore();
  assertEquals(inbox.snapshot.value.nextCursor, 'n1');
  assertStringIncludes(render(<NotificationFeed inbox={inbox} />), 'Retry');
  await inbox.loadMore();
  assertEquals(inbox.snapshot.value.items, items);
  assertEquals(inbox.snapshot.value.nextCursor, null);
});

Deno.test('realtime updates survive stale reads, resync, tab changes and release on cleanup', async () => {
  const memory = source();
  let calls = 0;
  const inbox = inboxMachine({
    dataSource: {
      ...memory,
      list(q) {
        calls++;
        return memory.list(q);
      },
    },
  });
  const stop = inbox.connect();
  memory.upsert({ ...item, title: 'Updated' });
  memory.remove('n2');
  await Promise.resolve();
  assertEquals(inbox.snapshot.value.items.map((i) => i.title), ['Updated']);
  assertEquals(inbox.snapshot.value.counts.all, 1);
  memory.reconnect();
  assertEquals(calls, 2);
  await inbox.selectTab('archived');
  memory.upsert({ ...item, id: 'added' });
  assertEquals(inbox.snapshot.value.items, []);
  assertEquals(inbox.snapshot.value.counts.all, 2);
  stop();
  memory.remove('added');
  assertEquals(inbox.snapshot.value.counts.all, 2);
});

Deno.test('action retries retain the key, suppress concurrent submits and expose result summaries', async () => {
  const keys: string[] = [];
  const dataSource: NotificationInboxDataSource = {
    ...source(),
    invokeAction(_id, _action, _input, key) {
      keys.push(key!);
      if (keys.length === 1) return Promise.reject(new Error());
      return Promise.resolve({
        ...item,
        actions: [{ ...item.actions![0], state: 'completed', resultSummary: 'Approved' }],
      });
    },
  };
  const inbox = hook(() => useNotificationInbox({ dataSource, initialPage: { items } }));
  const state = () => inbox.snapshot.value.items[0].actions![0].state;
  const first = inbox.invokeAction('n1', 'approve');
  assertEquals(state(), 'pending');
  await inbox.invokeAction('n1', 'approve');
  await first;
  assertEquals(state(), 'failed');
  await inbox.invokeAction('n1', 'approve');
  assertEquals(state(), 'completed');
  assert(keys[0] && keys.length === 2 && keys[0] === keys[1]);
  assertStringIncludes(render(<NotificationFeed inbox={inbox} />), 'Approved');
});

Deno.test('expired and unrecognized items never expose actionable payloads', async () => {
  for (const value of [{ ...item, expiresAt: item.createdAt }, { ...item, kind: '__unknown__' }]) {
    const inbox = hook(() =>
      useNotificationInbox({ dataSource: source(), initialPage: { items: [value] } })
    );
    const html = render(<NotificationFeed inbox={inbox} />);
    assert(!html.includes('Approve'));
    if (isNotificationExpired(value)) assertStringIncludes(html, 'Expired');
    else {
      assertStringIncludes(html, 'Unrecognized notification type');
      assertStringIncludes(html, 'Update the app to view full details');
      assert(!html.includes(item.title));
    }
    await inbox.invokeAction(value.id, 'approve');
    assertEquals(inbox.snapshot.value.items[0], value);
  }
});

Deno.test('preferences preserve remote changes across conflict rebase and protect unavailable channels', async () => {
  const dataSource = source();
  const model = hook(() =>
    useNotificationPreferences({
      dataSource,
      initialPreferences: preferences,
      mode: 'connected',
      channelUnavailable: true,
    })
  );
  model.patch({ globalMuted: true, channels: { in_app: false, push: false } });
  assertEquals(model.snapshot.value.document?.channels.push, true);
  model.toggleDay(7);
  await dataSource.updatePreferences({
    channels: { push: false, in_app: true },
    locale: 'es',
    expectedVersion: 1,
  });
  await model.save();
  assertEquals(model.snapshot.value.status, 'conflict-rebase');
  const html = render(<NotificationPreferences model={model} />);
  assertStringIncludes(html, 'All notifications are muted');
  assertStringIncludes(html, 'data-part="conflict-banner"');
  assertStringIncludes(html, 'available in this browser');
  assertEquals(html.match(/aria-pressed=/g)?.length, 7);
  await model.save();
  const result = await dataSource.getPreferences();
  assertEquals(result.version, 3);
  assertEquals(result.channels, { in_app: false, push: false });
  assertEquals(result.locale, 'es');
  assertEquals(result.quietHours?.daysOfWeek, [1, 2, 3, 4, 5, 7]);
  assert(quietHoursError({ ...result.quietHours!, timeZone: 'Invalid/Zone' }));
  assert(quietHoursError({ ...result.quietHours!, startTime: '24:00' }));
  assert(quietHoursError({ ...result.quietHours!, daysOfWeek: [] }));
});

Deno.test('time field round-trips DST gaps and overlaps and blocks elapsed instants', () => {
  const zone = 'America/New_York';
  const spring = resolveSnoozeTime('2027-03-14', '02:30', zone, 0);
  assertEquals(spring.state, 'dst-gap');
  assertEquals(spring.iso, '2027-03-14T07:30:00.000Z');
  const fall = resolveSnoozeTime('2027-11-07', '01:30', zone, 0);
  assertEquals(fall.state, 'dst-overlap');
  assertEquals(fall.iso, '2027-11-07T05:30:00.000Z');
  assertEquals(resolveSnoozeTime('2027-02-29', '01:00', zone, 0).state, 'invalid');
  assertEquals(notificationAge(item.createdAt, Date.parse(item.createdAt) + 86400000), '1d');
  const html = render(
    <NotificationSnoozeTimeField date='2020-01-01' timeZone={zone} onSnooze={noop} />,
  );
  assertStringIncludes(html, 'aria-disabled="true"');
  assertStringIncludes(html, 'data-state="past"');
});

Deno.test('all ten enrollment states render and revocation cannot disconnect a browser', async () => {
  const states = new Set<string>();
  const observe = (model: ReturnType<typeof usePushSubscription>) => {
    const html = render(<PushPermissionBanner model={model} onDismiss={noop} onDevices={noop} />);
    states.add(model.snapshot.value.state);
    assertStringIncludes(html, 'data-state="' + model.snapshot.value.state + '"');
  };
  for (
    const state of [
      'prompt',
      'unsupported',
      'install_required',
      'in_app_browser',
      'reactivate_required',
      'denied',
      'subscribed',
    ] as const
  ) {
    const model = hook(() => usePushSubscription({ controller: { ...controller, state } }));
    observe(model);
    if (state === 'prompt') {
      model.prompt();
      observe(model);
    }
  }
  for (const code of ['TARGET_CAP_EXCEEDED', 'network']) {
    const model = hook(() =>
      usePushSubscription({
        controller: { ...controller, state: 'prompt', subscribe: () => Promise.reject({ code }) },
      })
    );
    await model.subscribe();
    observe(model);
  }
  assertEquals(states.size, 10);
  const calls: string[] = [];
  const connected: PushSubscriptionController = {
    ...controller,
    revokeBinding(id) {
      calls.push(id);
      return Promise.resolve();
    },
    disconnectThisBrowser() {
      calls.push('browser');
      return Promise.resolve();
    },
  };
  const model = hook(() => usePushSubscription({ controller: connected }));
  await model.revoke('b');
  assertEquals(calls, ['b']);
  await model.disconnectBrowser();
  assertEquals(calls, ['b', 'browser']);
});

Deno.test('standalone inbox omits device chrome and never reads the controller, connected views compose it', () => {
  const standalone = {
    ...source(),
    get push(): never {
      throw new Error('Standalone accessed push');
    },
  };
  for (const initialView of ['feed', 'preferences', 'devices'] as const) {
    for (const presentation of ['popover', 'side-sheet', 'bottom-sheet'] as const) {
      const props = {
        initialView,
        presentation,
        initialPage: { items },
        initialOpen: true,
        initialPreferences: preferences,
      };
      const html = render(
        <NotificationInbox {...props} dataSource={standalone} mode='standalone' />,
      );
      assert(!/push|devices|disconnect browser/i.test(html));
      if (initialView === 'feed') {
        assert(!html.includes('In-app'));
        assertStringIncludes(html, 'role="tablist"');
        assertStringIncludes(html, 'aria-haspopup="dialog"');
        assertStringIncludes(html, 'data-part="actions"');
      } else assertStringIncludes(html, 'Pause notifications during quiet hours');
      const connected = render(
        <NotificationInbox
          {...props}
          dataSource={{ ...source(), push: controller }}
          mode='connected'
        />,
      );
      assertStringIncludes(
        connected,
        initialView === 'feed'
          ? 'Push is on'
          : initialView === 'devices'
          ? 'Remove device'
          : 'Push',
      );
    }
  }
});

Deno.test('Step 12 review regressions (M1, L1, L3, L7): action conflict state, Active now copy, safeNotificationUrl & SrOnly unread indicator', async () => {
  // M1: 409 / CONFLICT action rejection transitions action to `conflict` and renders Reload button
  const conflictSource: NotificationInboxDataSource = {
    ...source(),
    invokeAction: () => Promise.reject(Object.assign(new Error('Conflict'), { status: 409 })),
  };
  const model = inboxMachine({ dataSource: conflictSource, initialPage: { items: [item] } });
  await model.invokeAction(item.id, 'approve');
  const updatedAction = model.snapshot.value.items[0]?.actions?.[0];
  assertEquals(updatedAction?.state, 'conflict');
  const conflictHtml = render(
    <NotificationActions
      actions={[updatedAction!]}
      onInvoke={noop}
      onReload={model.refresh}
    />,
  );
  assertStringIncludes(conflictHtml, 'data-state="conflict"');
  assertStringIncludes(conflictHtml, 'A newer update is available.');
  assertStringIncludes(conflictHtml, 'Reload');

  // L1: Device active < 1 minute renders "Active now" (never "Active now ago")
  const justNowDevice: PushSubscriptionController = {
    ...controller,
    devices: [{
      ...controller.devices[0],
      bindingId: 'b-now',
      deviceId: 'd-now',
      deviceLabel: 'Current laptop',
      lastActiveAt: new Date().toISOString(),
    }],
  };
  const pushModel = hook(() => usePushSubscription({ controller: justNowDevice }));
  const devicesHtml = render(<PushDeviceList model={pushModel} />);
  assertStringIncludes(devicesHtml, 'Active now');
  assert(!devicesHtml.includes('Active now ago'));

  // L3: safeNotificationUrl allows https & same-origin relative, rejects javascript/data/creds
  assertEquals(safeNotificationUrl('https://cdn.example/a.png'), 'https://cdn.example/a.png');
  assertEquals(
    safeNotificationUrl('/reviews/42?tab=diff', 'https://app.example'),
    'https://app.example/reviews/42?tab=diff',
  );
  assertEquals(safeNotificationUrl('javascript:alert(1)'), undefined);
  assertEquals(safeNotificationUrl('data:text/html,<script>1</script>'), undefined);
  assertEquals(safeNotificationUrl('https://user:pass@evil.example/a.png'), undefined);
  assertEquals(safeNotificationUrl('//evil.example/a.png'), undefined);

  // L7: Unread indicator uses aria-hidden dot + SrOnly text (no aria-label on generic span)
  const feedHtml = render(<NotificationFeed inbox={model} />);
  assert(!feedHtml.includes('aria-label="Unread"'));
  assertStringIncludes(
    feedHtml,
    'aria-hidden="true" data-scope="notification-item" data-part="unread-dot"',
  );
  assertStringIncludes(feedHtml, '>Unread<');
  assertStringIncludes(feedHtml, 'role="group"');
});

Deno.test('Stage 5 H1 regression: stale item.upserted replay cannot overwrite newer read state', async () => {
  const readItem: InboxNotificationItem = {
    ...item,
    id: 'n-h1',
    version: 2,
    readAt: '2026-04-10T10:05:00Z',
  };
  let emit: ((e: InboxRealtimeEvent) => void) | null = null;
  const ds: NotificationInboxDataSource = {
    ...source(),
    list: () =>
      Promise.resolve({
        items: [readItem],
        nextCursor: null,
        counts: { all: 1, unread: 0, snoozed: 0, archived: 0 },
      }),
    subscribe: (listener) => {
      emit = listener;
      return () => {
        emit = null;
      };
    },
  };
  const model = inboxMachine({ dataSource: ds });
  const disconnect = model.connect();
  try {
    await model.refresh();
    assertEquals(model.snapshot.value.items[0]?.readAt, '2026-04-10T10:05:00Z');
    assertEquals(model.snapshot.value.counts.unread, 0);

    // Replayed historical version 1 event with readAt: null MUST be ignored!
    emit!({
      type: 'item.upserted',
      item: { ...item, id: 'n-h1', version: 1, readAt: null },
    });
    assertEquals(model.snapshot.value.items[0]?.readAt, '2026-04-10T10:05:00Z');
    assertEquals(model.snapshot.value.counts.unread, 0);

    // Legitimate newer version 3 (e.g. explicit markUnread) MUST apply cleanly!
    emit!({
      type: 'item.upserted',
      item: { ...item, id: 'n-h1', version: 3, readAt: null },
    });
    assertEquals(model.snapshot.value.items[0]?.readAt, null);
    assertEquals(model.snapshot.value.counts.unread, 1);
  } finally {
    disconnect();
  }
});

Deno.test('G8: Temporal.Instant clock, explicit IANA timeZone grouping (Europe/Zurich), and localized labels', async () => {
  const { inboxGroupDateLabel, resolveSnoozeTime, notificationAge } = await import(
    '../../../interactive.ts'
  );
  // 2026-06-15T22:30:00Z is 2026-06-16 00:30 in Europe/Zurich (UTC+2), while still 2026-06-15 in UTC!
  const nowInstant = Temporal.Instant.from('2026-06-15T23:00:00Z'); // 2026-06-16 01:00 CEST
  const createdAfterZurichMidnight = '2026-06-15T22:30:00Z'; // 2026-06-16 00:30 CEST (Today in Zurich)
  const createdBeforeZurichMidnight = '2026-06-15T21:30:00Z'; // 2026-06-15 23:30 CEST (Yesterday in Zurich)

  const zurichToday = inboxGroupDateLabel(createdAfterZurichMidnight, {
    now: nowInstant,
    timeZone: 'Europe/Zurich',
    locale: 'fr-CH',
    labels: { today: 'Aujourd’hui', yesterday: 'Hier' },
  });
  const zurichYesterday = inboxGroupDateLabel(createdBeforeZurichMidnight, {
    now: nowInstant,
    timeZone: 'Europe/Zurich',
    locale: 'fr-CH',
    labels: { today: 'Aujourd’hui', yesterday: 'Hier' },
  });
  assertEquals(zurichToday, { key: '2026-06-16', label: 'Aujourd’hui' });
  assertEquals(zurichYesterday, { key: '2026-06-15', label: 'Hier' });

  // Same instant in UTC is STILL Today for both!
  assertEquals(
    inboxGroupDateLabel(createdBeforeZurichMidnight, { now: nowInstant, timeZone: 'UTC' }),
    { key: '2026-06-15', label: 'Today' },
  );

  // Temporal DST gap & overlap in Europe/Zurich (2027-03-28 02:30 gap -> 03:30; 2027-10-31 02:30 overlap -> 02:30+02)
  const gap = resolveSnoozeTime('2027-03-28', '02:30', 'Europe/Zurich', nowInstant);
  assertEquals(gap.state, 'dst-gap');
  assertEquals(gap.localTime, '2027-03-28T03:30');
  const overlap = resolveSnoozeTime('2027-10-31', '02:30', 'Europe/Zurich', nowInstant);
  assertEquals(overlap.state, 'dst-overlap');
  assertEquals(overlap.iso, '2027-10-31T00:30:00.000Z');

  // Localized relative age
  assertEquals(
    notificationAge('2026-06-15T22:55:00Z', nowInstant, {
      minutesAgo: (m) => `il y a ${m} min`,
    }),
    'il y a 5 min',
  );

  // Render NotificationFeed with Temporal.Instant + Europe/Zurich + fr-CH labels
  const frItems: InboxNotificationItem[] = [
    { ...item, id: 'z1', title: 'Rendez-vous confirmé', createdAt: createdAfterZurichMidnight },
    { ...item, id: 'z2', title: 'Rappel atelier', createdAt: createdBeforeZurichMidnight },
  ];
  const model = inboxMachine({
    dataSource: createInMemoryInboxDataSource({ items: frItems, now: () => nowInstant }),
    initialPage: { items: frItems },
    now: () => nowInstant,
  });
  const html = render(
    <NotificationFeed
      inbox={model}
      now={nowInstant}
      timeZone='Europe/Zurich'
      locale='fr-CH'
      labels={{
        today: 'Aujourd’hui',
        yesterday: 'Hier',
        unread: 'Non lu',
        markRead: 'Marquer comme lu',
        archive: 'Archiver',
        minutesAgo: (m) => `${m} min`,
      }}
    />,
  );
  assertStringIncludes(html, 'Aujourd’hui');
  assertStringIncludes(html, 'Hier');
  assertStringIncludes(html, 'Non lu');
  assertStringIncludes(html, '30 min');
});
