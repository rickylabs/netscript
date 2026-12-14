import type { VNode } from 'preact';
import {
  formatInboxDateTime,
  type InboxInstantLike,
  type InboxMode,
  type InboxNotificationItem,
  isNotificationExpired,
  notificationAge,
  notificationAnatomy,
  type NotificationInboxModel,
  type NotificationLabels,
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
  now?: InboxInstantLike;
  timeZone?: string;
  locale?: string;
  labels?: NotificationLabels;
}
export function NotificationItem<T extends InboxNotificationItem>(
  { item, mode, inbox, onOpen, renderInput, now, timeZone, locale, labels }: NotificationItemProps<
    T
  >,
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
  const title = unknown ? (labels?.unknownTitle ?? 'Unrecognized notification type') : item.title;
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
                <SrOnly>{labels?.unread ?? 'Unread'}</SrOnly>
              </>
            )}
            {title}
          </button>
          <time {...part('time')} dateTime={item.createdAt}>
            {notificationAge(item.createdAt, now, labels)}
          </time>
        </div>
        <div {...part('description')}>
          {unknown ? (labels?.unknownBody ?? 'Update the app to view full details') : item.body}
        </div>
        {expired && <span>{labels?.expired ?? 'Expired'}</span>}
        {mode === 'connected' &&
          item.deliveredChannels?.map((channel) => (
            <span {...part('channel-badge')} key={channel}>
              <Badge variant={channel === 'push' ? 'info' : 'muted'}>
                {channel === 'in_app'
                  ? (labels?.inAppChannel ?? 'In-app')
                  : channel === 'push'
                  ? (labels?.pushChannel ?? 'Push')
                  : channel}
              </Badge>
            </span>
          ))}
        {snoozedUntil && (
          <span {...part('snooze-chip')}>
            {labels?.snoozedUntil ?? 'Snoozed until'}{' '}
            <time dateTime={snoozedUntil}>
              {formatInboxDateTime(snoozedUntil, { timeZone, locale })}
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
          <button
            type='button'
            onClick={read}
            aria-label={readAt
              ? (labels?.markUnread ?? 'Mark unread')
              : (labels?.markRead ?? 'Mark read')}
          >
            <Icon name={readAt ? 'circle' : 'check'} />
          </button>
          {!expired && !archivedAt && (snoozedUntil
            ? (
              <button
                type='button'
                {...part('unsnooze')}
                aria-label={labels?.unsnooze ?? 'Unsnooze'}
                onClick={() => inbox.unsnooze(id)}
              >
                {labels?.unsnooze ?? 'Unsnooze'}
              </button>
            )
            : (
              <NotificationSnoozeMenu
                timeZone={timeZone}
                now={now}
                labels={labels}
                onSnooze={(iso) => inbox.snooze(id, iso)}
              />
            ))}
          <button
            type='button'
            onClick={archive}
            aria-label={archivedAt
              ? (labels?.unarchive ?? 'Unarchive')
              : (labels?.archive ?? 'Archive')}
          >
            <Icon name={archivedAt ? 'arrow-left' : 'folder'} />
          </button>
        </div>
      </div>
    </article>
  );
}
