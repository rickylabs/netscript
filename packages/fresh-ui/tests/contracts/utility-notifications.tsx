import {
  createInMemoryInboxDataSource,
  type InboxNotificationItem,
  type InboxPreferencesDocument,
  type PushSubscriptionController,
} from '../../interactive.ts';
import { inboxMachine } from '../../src/runtime/notifications/use-inbox.ts';
import { preferencesMachine } from '../../src/runtime/notifications/use-preferences.ts';
import { pushMachine } from '../../src/runtime/notifications/use-push.ts';
import { NotificationBell } from '../../registry/components/ui/notification-bell.tsx';
import { NotificationDrawer } from '../../registry/components/ui/notification-drawer.tsx';
import { NotificationPopover } from '../../registry/components/ui/notification-popover.tsx';
import { NotificationTabs } from '../../registry/components/ui/notification-tabs.tsx';
import { NotificationItem } from '../../registry/components/ui/notification-item.tsx';
import { NotificationFeed } from '../../registry/components/ui/notification-feed.tsx';
import { NotificationActions } from '../../registry/components/ui/notification-actions.tsx';
import { NotificationPreferences } from '../../registry/components/ui/notification-preferences.tsx';
import { NotificationQuietDay } from '../../registry/components/ui/notification-quiet-day.tsx';
import { NotificationSnoozeMenu } from '../../registry/components/ui/notification-snooze-menu.tsx';
import { NotificationSnoozeTimeField } from '../../registry/components/ui/notification-snooze-time-field.tsx';
import { NotificationInbox } from '../../registry/components/ui/notification-inbox.tsx';
import { NotificationToast } from '../../registry/islands/NotificationToast.tsx';
import { PushPermissionBanner } from '../../registry/components/ui/push-permission-banner.tsx';
import { PushDeviceList } from '../../registry/components/ui/push-device-list.tsx';
import type { ContractRenderFixture } from './style-provider.ts';

const noop = () => {};
export const item: InboxNotificationItem = {
  id: 'n1',
  kind: 'review',
  title: 'Review requested',
  body: 'Please review release 2.8.',
  severity: 'info',
  createdAt: '2026-01-01T00:00:00Z',
  deliveredChannels: ['in_app', 'push'],
  actions: [{ id: 'approve', label: 'Approve', style: 'primary', state: 'idle' }],
};
export const preferences: InboxPreferencesDocument = {
  schemaVersion: 1,
  version: 1,
  updatedAt: item.createdAt,
  globalMuted: false,
  channels: { in_app: true, push: true },
  categories: { Mentions: { in_app: true, push: false } },
  quietHours: {
    enabled: true,
    startTime: '22:00',
    endTime: '07:00',
    timeZone: 'America/New_York',
    daysOfWeek: [1, 2, 3, 4, 5],
  },
};
export const controller: PushSubscriptionController = {
  state: 'subscribed',
  devices: [{
    bindingId: 'b',
    deviceId: 'd',
    deviceLabel: 'Laptop',
    platform: 'web',
    isCurrentDevice: true,
    lastActiveAt: item.createdAt,
  }],
  revokeBinding: () => Promise.resolve(),
  disconnectThisBrowser: () => Promise.resolve(),
  subscribe: () => Promise.resolve('subscribed'),
  refreshDevices: () => Promise.resolve([]),
  sendTest: () => Promise.resolve({ ok: true }),
};
const dataSource = createInMemoryInboxDataSource({ items: [item], preferences });
const inbox = inboxMachine({ dataSource, initialPage: { items: [item] } });
const model = preferencesMachine({ dataSource, initialPreferences: preferences });
const push = pushMachine({ controller });
function fixture(
  component: string,
  props: string[],
  parts: string[],
  render: ContractRenderFixture['render'],
): ContractRenderFixture {
  return { component, scenario: 'notification center', props, parts, render };
}
export const notificationFixtures: readonly ContractRenderFixture[] = [
  fixture(
    'notification-bell',
    ['count', 'onClick'],
    ['trigger', 'badge', 'live-region'],
    () => <NotificationBell count={122} onClick={noop} />,
  ),
  fixture(
    'notification-popover',
    ['open', 'onClose'],
    ['content', 'body', 'close'],
    () => <NotificationPopover open onClose={noop}>Inbox</NotificationPopover>,
  ),
  fixture(
    'notification-drawer',
    ['open', 'onClose'],
    ['content', 'handle', 'body'],
    () => <NotificationDrawer open onClose={noop}>Inbox</NotificationDrawer>,
  ),
  fixture(
    'notification-tabs',
    ['value', 'onChange'],
    ['list', 'tab', 'indicator'],
    () => <NotificationTabs value='all' onChange={noop} />,
  ),
  fixture(
    'notification-item',
    ['inbox', 'item'],
    ['title', 'actions', 'quick-actions'],
    () => <NotificationItem item={item} inbox={inbox} />,
  ),
  fixture(
    'notification-feed',
    ['inbox'],
    ['list', 'group-label'],
    () => <NotificationFeed inbox={inbox} />,
  ),
  fixture(
    'notification-actions',
    ['actions', 'onInvoke'],
    ['action', 'status'],
    () => <NotificationActions actions={item.actions!} onInvoke={noop} />,
  ),
  fixture(
    'notification-snooze-menu',
    ['onSnooze'],
    ['trigger'],
    () => <NotificationSnoozeMenu onSnooze={noop} />,
  ),
  fixture(
    'notification-snooze-time-field',
    ['onSnooze'],
    ['date', 'time', 'timezone'],
    () => <NotificationSnoozeTimeField onSnooze={noop} />,
  ),
  fixture(
    'notification-preferences',
    ['model'],
    ['global-mute', 'category-row', 'quiet-hours'],
    () => <NotificationPreferences model={model} />,
  ),
  fixture(
    'notification-quiet-day',
    ['day', 'selected', 'onToggle'],
    [],
    () => <NotificationQuietDay day={1} selected onToggle={noop} />,
  ),
  fixture(
    'notification-toast',
    ['title', 'severity'],
    ['title', 'dismiss'],
    () => <NotificationToast title='Delivery failed' severity='urgent' />,
  ),
  fixture(
    'push-device-list',
    ['model'],
    ['item', 'device-icon', 'current-badge'],
    () => <PushDeviceList model={push} />,
  ),
  fixture(
    'push-permission-banner',
    ['model', 'onDismiss', 'onDevices'],
    ['title', 'dismiss'],
    () => <PushPermissionBanner model={push} onDismiss={noop} onDevices={noop} />,
  ),
  fixture(
    'notification-inbox',
    ['dataSource', 'initialOpen'],
    [],
    () => <NotificationInbox dataSource={dataSource} initialOpen />,
  ),
];
