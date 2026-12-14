import type { ComponentChildren, VNode } from 'preact';
import {
  type InboxNotificationItem,
  notificationAnatomy,
  notificationParts,
} from '@netscript/fresh-ui/interactive';
import { NotificationItem, type NotificationItemProps } from './notification-item.tsx';
import { Skeleton } from './skeleton.tsx';
import { Button } from './button.tsx';

export interface NotificationFeedProps<T extends InboxNotificationItem = InboxNotificationItem>
  extends Omit<NotificationItemProps<T>, 'item'> {
  offline?: boolean;
  reconnecting?: boolean;
  renderRows?: (items: readonly T[], render: (item: T) => VNode) => ComponentChildren;
}
export function NotificationFeed<T extends InboxNotificationItem>(
  { offline, reconnecting, renderRows, ...props }: NotificationFeedProps<T>,
): VNode {
  const part = notificationParts('notification-feed');
  const { inbox, now = Date.now() } = props;
  const { items, tab, loading, error, nextCursor } = inbox.snapshot.value;
  const row = (item: T) => <NotificationItem key={item.id} item={item} {...props} />;
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  const today = date.format(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = date.format(Date.parse(item.createdAt));
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  const state = offline ? 'offline' : reconnecting ? 'reconnecting' : error ??
    (loading ? items.length ? 'loading-more' : 'loading' : items.length ? 'ready' : 'empty');
  return (
    <div {...part('root')} class='ns-notification-feed' data-state={state}>
      {(offline || reconnecting || error === 'rollback') && (
        <div {...part('status-banner')} role='status'>
          {offline
            ? 'Offline · Showing saved notifications'
            : reconnecting
            ? 'Reconnecting…'
            : 'Change undone. Please try again.'}
        </div>
      )}
      {error === 'load' && (
        <div {...part('error')} role='alert'>
          Could not load notifications. <Button onClick={inbox.refresh}>Retry</Button>
        </div>
      )}
      {loading && !items.length
        ? (
          <div {...part('skeleton')} role='status' aria-label='Loading notifications'>
            <Skeleton variant='detail' />
          </div>
        )
        : !items.length && !error
        ? (
          <p {...part('empty')}>
            {tab === 'all' ? 'No notifications yet' : 'No ' + tab + ' notifications'}
          </p>
        )
        : (
          <div
            {...notificationAnatomy.feed(loading)}
          >
            {renderRows ? renderRows(items, row) : Array.from(
              groups,
              ([label, rows]) => (
                <section key={label} role='group' {...part('group')}>
                  <h3 {...part('group-label')}>
                    {label === today
                      ? 'Today'
                      : label === date.format(yesterday)
                      ? 'Yesterday'
                      : label}
                  </h3>
                  {rows.map(row)}
                </section>
              ),
            )}
          </div>
        )}
      {error === 'page' && (
        <div {...part('error')} role='alert'>Could not load more notifications.</div>
      )}
      {nextCursor && (
        <div {...part('load-more')}>
          <Button variant='ghost' loading={loading} onClick={inbox.loadMore}>
            {error === 'page' ? 'Retry' : 'Load more'}
          </Button>
        </div>
      )}
    </div>
  );
}
