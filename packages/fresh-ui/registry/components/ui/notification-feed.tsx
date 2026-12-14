import type { ComponentChildren, VNode } from 'preact';
import {
  inboxGroupDateLabel,
  type InboxNotificationItem,
  inboxNowMs,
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
  const { inbox, timeZone, locale, labels } = props;
  const now = inboxNowMs(props.now);
  const { items, tab, loading, error, nextCursor } = inbox.snapshot.value;
  const row = (item: T) => <NotificationItem key={item.id} item={item} {...props} now={now} />;
  const groups = new Map<string, { label: string; rows: T[] }>();
  for (const item of items) {
    const { key, label } = inboxGroupDateLabel(item.createdAt, { now, timeZone, locale, labels });
    const bucket = groups.get(key);
    if (bucket) bucket.rows.push(item);
    else groups.set(key, { label, rows: [item] });
  }
  const state = offline ? 'offline' : reconnecting ? 'reconnecting' : error ??
    (loading ? items.length ? 'loading-more' : 'loading' : items.length ? 'ready' : 'empty');
  return (
    <div {...part('root')} class='ns-notification-feed' data-state={state}>
      {(offline || reconnecting || error === 'rollback') && (
        <div {...part('status-banner')} role='status'>
          {offline
            ? (labels?.offline ?? 'Offline · Showing saved notifications')
            : reconnecting
            ? (labels?.reconnecting ?? 'Reconnecting…')
            : (labels?.rollbackError ?? 'Change undone. Please try again.')}
        </div>
      )}
      {error === 'load' && (
        <div {...part('error')} role='alert'>
          {labels?.loadError ?? 'Could not load notifications.'}{' '}
          <Button onClick={inbox.refresh}>{labels?.retry ?? 'Retry'}</Button>
        </div>
      )}
      {loading && !items.length
        ? (
          <div
            {...part('skeleton')}
            role='status'
            aria-label={labels?.loading ?? 'Loading notifications'}
          >
            <Skeleton variant='detail' />
          </div>
        )
        : !items.length && !error
        ? (
          <p {...part('empty')}>
            {tab === 'all'
              ? (labels?.emptyAll ?? 'No notifications yet')
              : labels?.emptyTab
              ? labels.emptyTab(tab)
              : 'No ' + tab + ' notifications'}
          </p>
        )
        : (
          <div
            {...notificationAnatomy.feed(loading)}
          >
            {renderRows ? renderRows(items, row) : Array.from(
              groups.entries(),
              ([key, { label, rows }]) => (
                <section key={key} role='group' {...part('group')}>
                  <h3 {...part('group-label')}>{label}</h3>
                  {rows.map(row)}
                </section>
              ),
            )}
          </div>
        )}
      {error === 'page' && (
        <div {...part('error')} role='alert'>
          {labels?.loadMoreError ?? 'Could not load more notifications.'}
        </div>
      )}
      {nextCursor && (
        <div {...part('load-more')}>
          <Button variant='ghost' loading={loading} onClick={inbox.loadMore}>
            {error === 'page' ? (labels?.retry ?? 'Retry') : (labels?.loadMore ?? 'Load more')}
          </Button>
        </div>
      )}
    </div>
  );
}
