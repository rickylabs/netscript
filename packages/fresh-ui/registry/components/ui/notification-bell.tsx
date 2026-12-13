import type { VNode } from 'preact';
import { Icon, SrOnly } from '@netscript/fresh-ui/primitives';
import { notificationAnatomy, notificationParts } from '@netscript/fresh-ui/interactive';

export interface NotificationBellProps {
  count: number;
  open?: boolean;
  dotOnly?: boolean;
  loading?: boolean;
  offline?: boolean;
  onClick: () => void;
}
export function NotificationBell(
  { count, open = false, dotOnly, loading, offline, onClick }: NotificationBellProps,
): VNode {
  const part = notificationParts('notification-bell');
  const state = offline
    ? 'offline'
    : loading
    ? 'loading'
    : !count
    ? 'zero'
    : dotOnly
    ? 'dot-only'
    : count > 99
    ? 'overflow'
    : 'unread';
  const label = offline ? 'Offline' : loading ? 'Loading' : count + ' unread';
  return (
    <span {...part('root')} data-state={state} class='ns-notification-bell'>
      <button
        {...notificationAnatomy.bell(open, 'Notifications, ' + label, onClick)}
      >
        <span {...part('icon')}>
          <Icon name={loading ? 'loader-circle' : 'bell'} size={20} />
        </span>
        {offline
          ? <span {...part('badge')} aria-hidden='true'>!</span>
          : !loading && count > 0 && (dotOnly
            ? <span {...part('dot')} />
            : <span {...part('badge')} aria-hidden='true'>{count > 99 ? '99+' : count}</span>)}
      </button>
      <span {...part('live-region')} aria-live='polite'>
        <SrOnly>{label}</SrOnly>
      </span>
    </span>
  );
}
