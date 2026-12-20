/** @component NotificationInbox
 * @layer 3
 * @description Complete inbox: bell, list, tabs and settings, with optional push notifications.
 */
import type { VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  type InboxMode,
  type InboxNotificationItem,
  type InboxPreferencesDocument,
  type NotificationInboxOptions,
  type NotificationLabels,
  useNotificationInbox,
  useNotificationPreferences,
  usePushSubscription,
} from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';
import { NotificationBell } from './notification-bell.tsx';
import { NotificationPopover } from './notification-popover.tsx';
import { NotificationDrawer } from './notification-drawer.tsx';
import { NotificationFeed } from './notification-feed.tsx';
import { NotificationPreferences } from './notification-preferences.tsx';
import { NotificationTabs } from './notification-tabs.tsx';
import { PushPermissionBanner } from './push-permission-banner.tsx';
import { PushDeviceList } from './push-device-list.tsx';

export interface NotificationInboxProps<T extends InboxNotificationItem = InboxNotificationItem>
  extends NotificationInboxOptions<T> {
  mode?: InboxMode;
  initialOpen?: boolean;
  initialView?: 'feed' | 'preferences' | 'devices';
  initialPreferences?: InboxPreferencesDocument;
  categories?: readonly string[];
  presentation?: 'auto' | 'popover' | 'bottom-sheet' | 'side-sheet';
  timeZone?: string;
  locale?: string;
  labels?: NotificationLabels;
  onOpen?: (item: T) => void;
  onViewAll?: () => void;
  renderInput?: import('./notification-feed.tsx').NotificationFeedProps<T>['renderInput'];
}

export function NotificationInbox<T extends InboxNotificationItem>(
  props: NotificationInboxProps<T>,
): VNode {
  const { mode = 'standalone', presentation = 'auto', dataSource } = props;
  const connected = mode === 'connected';
  const [open, setOpen] = useState(props.initialOpen ?? false);
  const [view, setView] = useState(props.initialView ?? 'feed');
  const [dismissed, dismiss] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [offline, setOffline] = useState(false);
  const inbox = useNotificationInbox(props);
  const { counts, loading, tab } = inbox.snapshot.value;
  const push = usePushSubscription({ controller: connected ? dataSource.push : undefined });
  const state = push.snapshot.value.state;
  const preferences = useNotificationPreferences({
    dataSource,
    mode,
    initialPreferences: props.initialPreferences,
    channelUnavailable: ['unsupported', 'in-app-browser', 'ios-a2hs-required', 'denied'].includes(
      state,
    ),
  });
  useEffect(() => {
    const query = globalThis.matchMedia('(max-width: 640px)');
    const resize = () => setMobile(query.matches);
    const network = () => {
      setOffline(!navigator.onLine);
      if (navigator.onLine) {
        dataSource.reconnect();
        void inbox.refresh();
      }
    };
    resize();
    setOffline(!navigator.onLine);
    query.addEventListener('change', resize);
    globalThis.addEventListener('online', network);
    globalThis.addEventListener('offline', network);
    return () => {
      query.removeEventListener('change', resize);
      globalThis.removeEventListener('online', network);
      globalThis.removeEventListener('offline', network);
    };
  }, [inbox, dataSource]);
  useEffect(() => {
    if (open && connected && view === 'devices') void push.refresh();
  }, [push, open, connected, view]);
  const close = () => {
    setOpen(false);
    setView('feed');
  };
  const devices = () => setView('devices');
  const settings = <NotificationPreferences model={preferences} categories={props.categories} />;
  const body = view === 'feed'
    ? (
      <NotificationTabs value={tab} counts={counts} onChange={inbox.selectTab}>
        {connected && !dismissed && (
          <PushPermissionBanner
            model={push}
            onDismiss={() => dismiss(true)}
            onDevices={devices}
          />
        )}
        <NotificationFeed
          renderInput={props.renderInput}
          now={props.now?.()}
          timeZone={props.timeZone}
          locale={props.locale}
          labels={props.labels}
          inbox={inbox}
          mode={mode}
          onOpen={props.onOpen}
          offline={offline}
        />
      </NotificationTabs>
    )
    : connected
    ? (
      <NotificationTabs
        value={view}
        onChange={setView}
        options={[
          { value: 'preferences', label: props.labels?.preferencesTab ?? 'Preferences' },
          { value: 'devices', label: props.labels?.devicesTab ?? 'Devices' },
        ]}
      >
        {view === 'devices'
          ? <PushDeviceList model={push} now={props.now?.()} labels={props.labels} />
          : settings}
      </NotificationTabs>
    )
    : settings;
  const layer = {
    open,
    onClose: close,
    anchor: (
      <NotificationBell
        count={counts.unread}
        open={open}
        loading={loading && !counts.all}
        offline={offline}
        onClick={() => open ? close() : setOpen(true)}
      />
    ),
    header: view === 'feed'
      ? (
        <>
          <Icon name='bell' size={18} />
          <strong>Notifications</strong>
          <button type='button' aria-label='Settings' onClick={() => setView('preferences')}>
            <Icon name='settings' size={18} />
          </button>
          <button
            type='button'
            aria-label='Mark all read'
            disabled={!counts.unread}
            onClick={inbox.markAllRead}
          >
            <Icon name='check' size={18} />
          </button>
        </>
      )
      : (
        <>
          <button type='button' aria-label='Back to notifications' onClick={() => setView('feed')}>
            <Icon name='arrow-left' />
          </button>
          <strong>Notification settings</strong>
        </>
      ),
    children: body,
    footer: view === 'feed' && (props.onViewAll || connected)
      ? (
        <>
          {props.onViewAll && (
            <button type='button' onClick={props.onViewAll}>
              View all notifications <Icon name='arrow-right' />
            </button>
          )}
          {connected && <button type='button' onClick={devices}>Devices</button>}
        </>
      )
      : null,
  };
  const variant = presentation === 'auto' ? mobile ? 'bottom-sheet' : 'popover' : presentation;
  return (
    <div
      data-scope='notification-inbox'
      data-part='root'
      data-state={open ? 'open' : 'closed'}
      data-mode={mode}
    >
      {variant === 'popover'
        ? <NotificationPopover {...layer} />
        : <NotificationDrawer {...layer} variant={variant} />}
    </div>
  );
}
