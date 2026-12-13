import type { VNode } from 'preact';
import { useState } from 'preact/hooks';
import { type InboxNotificationItem, notificationParts } from '@netscript/fresh-ui/interactive';
import { ToastSurface } from './Toast.tsx';
import { Icon } from '@netscript/fresh-ui/primitives';

export interface NotificationToastProps {
  title: string;
  body?: string;
  severity: InboxNotificationItem['severity'];
  action?: { label: string; invoke: () => void };
  onDismiss?: () => void;
}
/** Persistent live notification using the Toast sheet, independent of redirect-flash timers. */
export function NotificationToast(
  { title, body, severity, action, onDismiss }: NotificationToastProps,
): VNode | null {
  const [hidden, hide] = useState(false);
  if (hidden) return null;
  const part = notificationParts('notification-toast');
  const icon = {
    info: 'info',
    success: 'circle-check',
    warning: 'alert-triangle',
    urgent: 'circle-alert',
  } as const;
  return (
    <div class='ns-toast-wrapper'>
      <ToastSurface
        class='ns-notification-notice'
        {...part('root')}
        type={severity === 'urgent' ? 'error' : severity}
        data-state={severity}
        role={severity === 'urgent' ? 'alert' : 'status'}
      >
        <span {...part('icon')}>
          <Icon name={icon[severity]} size={18} />
        </span>
        <div>
          <strong {...part('title')}>{title}</strong>
          <div {...part('body')}>{body}</div>
          {action && (
            <button
              {...part('action')}
              class='ns-btn'
              data-variant='outline'
              data-size='md'
              type='button'
              onClick={action.invoke}
            >
              {action.label}
            </button>
          )}
        </div>
        <button
          {...part('dismiss')}
          type='button'
          aria-label='Dismiss notification'
          onClick={() => {
            hide(true);
            onDismiss?.();
          }}
        >
          <Icon name='x' />
        </button>
      </ToastSurface>
    </div>
  );
}
export default NotificationToast;
