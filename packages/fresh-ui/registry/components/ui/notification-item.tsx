import type { VNode } from 'preact';
import {
  type InboxMode,
  type InboxNotificationItem,
  isNotificationExpired,
  notificationAge,
  notificationAnatomy,
  type NotificationInboxModel,
  notificationParts,
  safeNotificationUrl,
} from '@netscript/fresh-ui/interactive';
import { Icon, SrOnly } from '@netscript/fresh-ui/primitives';
import { Badge } from './badge.tsx';
import { NotificationActions, type NotificationActionsProps } from './notification-actions.tsx';
import { NotificationSnoozeMenu } from './notification-snooze-menu.tsx';

export interface NotificationItemProps<T extends InboxNotificationItem = InboxNotificationItem> {
  item: T;
  mode?: InboxMode;
  inbox: NotificationInboxModel<T>;
  onOpen?: (item: T) => void;
  renderInput?: NotificationActionsProps['renderInput'];
  now?: number;
}
export function NotificationItem<T extends InboxNotificationItem>(
  { item, mode, inbox, onOpen, renderInput, now }: NotificationItemProps<T>,
): VNode {
  const part = notificationParts('notification-item');
  const unknown = item.kind === '__unknown__';
  const expired = isNotificationExpired(item, now);
  const { id, readAt, archivedAt, snoozedUntil, severity } = item;
  const state = unknown
    ? 'unknown-kind'
    : expired
    ? 'expired'
    : archivedAt
    ? 'archived'
    : snoozedUntil
    ? 'snoozed'
    : readAt
    ? 'read'
    : item.seenAt
    ? 'seen'
    : 'unread';
  const read = () => readAt ? inbox.markUnread([id]) : inbox.markRead([id]);
  const archive = () => archivedAt ? inbox.unarchive([id]) : inbox.archive([id]);
  const open = () => {
    if (expired || unknown) return;
    if (!readAt) void inbox.markRead([id]);
    onOpen?.(item);
  };
  const icon = {
    info: 'info',
    success: 'circle-check',
    warning: 'alert-triangle',
    urgent: 'circle-alert',
  } as const;
  const title = unknown ? 'Unrecognized notification type' : item.title;
  const avatarSrc = !unknown ? safeNotificationUrl(item.avatarUrl) : undefined;
  return (
    <article
      {...notificationAnatomy.item(item, title, {
        open,
        read,
        archive,
        seen: () => inbox.markSeen([id]),
      })}
      class='ns-notification-item'
      data-state={state}
      data-variant={severity === 'urgent' ? 'destructive' : severity}
    >
      <span {...part('media')}>
        {avatarSrc
          ? <img alt='' src={avatarSrc} referrerPolicy='no-referrer' />
          : <Icon name={icon[severity]} size={18} />}
      </span>
      <div {...part('body')}>
        <div {...part('meta')}>
          <button type='button' {...part('title')} disabled={expired || unknown} onClick={open}>
            {!readAt && (
              <>
                <span aria-hidden='true' {...part('unread-dot')} />
                <SrOnly>Unread</SrOnly>
              </>
            )}
            {title}
          </button>
          <time {...part('time')} dateTime={item.createdAt}>
            {notificationAge(item.createdAt, now)}
          </time>
        </div>
        <div {...part('description')}>
          {unknown ? 'Update the app to view full details' : item.body}
        </div>
        {expired && <span>Expired</span>}
        {mode === 'connected' &&
          item.deliveredChannels?.map((channel) => (
            <span {...part('channel-badge')} key={channel}>
              <Badge variant={channel === 'push' ? 'info' : 'muted'}>
                {channel === 'in_app' ? 'In-app' : channel === 'push' ? 'Push' : channel}
              </Badge>
            </span>
          ))}
        {snoozedUntil && (
          <span {...part('snooze-chip')}>
            Snoozed until{' '}
            <time dateTime={snoozedUntil}>
              {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
                .format(Date.parse(snoozedUntil))}
            </time>
          </span>
        )}
        {!unknown && !!item.actions?.length && (
          <div {...part('actions')}>
            <NotificationActions
              actions={item.actions}
              unavailable={expired}
              renderInput={renderInput}
              onReload={inbox.refresh}
              onInvoke={(action, input) => inbox.invokeAction(id, action, input)}
            />
          </div>
        )}
        <div {...part('quick-actions')}>
          <button type='button' onClick={read} aria-label={readAt ? 'Mark unread' : 'Mark read'}>
            <Icon name={readAt ? 'circle' : 'check'} />
          </button>
          {!expired && !archivedAt && (snoozedUntil
            ? (
              <button
                type='button'
                {...part('unsnooze')}
                aria-label='Unsnooze'
                onClick={() => inbox.unsnooze(id)}
              >
                Unsnooze
              </button>
            )
            : <NotificationSnoozeMenu onSnooze={(iso) => inbox.snooze(id, iso)} />)}
          <button type='button' onClick={archive} aria-label={archivedAt ? 'Unarchive' : 'Archive'}>
            <Icon name={archivedAt ? 'arrow-left' : 'folder'} />
          </button>
        </div>
      </div>
    </article>
  );
}
