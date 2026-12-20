/**
 * @component DesktopNotification
 * @layer 2
 * @depends theme-seed
 * @description Preview of a desktop notification. An optional button asks the desktop app to send
 * it.
 */

import type { VNode } from 'preact';

/** Copy-owned notification preview/request options. */
export interface DesktopNotificationRequest {
  readonly title: string;
  readonly body?: string;
  readonly icon?: string;
  readonly tag?: string;
  readonly requireInteraction?: boolean;
  readonly silent?: boolean | null;
}

/** Props for the desktop notification request surface. */
export interface DesktopNotificationProps {
  /** Notification options passed unchanged to the desktop controller. */
  readonly notification: DesktopNotificationRequest;
  /** Receives the request after an explicit user action. */
  readonly onRequest?: (notification: DesktopNotificationRequest) => void;
  /** Disable requests when notifications are unavailable. */
  readonly disabled?: boolean;
  /** Render the request action; defaults to true. A preview without it is read-only. */
  readonly action?: boolean;
  /** Request action label; defaults to "Notify me". */
  readonly actionLabel?: string;
  /** Additional root class name. */
  readonly class?: string;
}

function classes(...values: Array<string | undefined>): string {
  return values.filter((value): value is string => value !== undefined && value.length > 0).join(
    ' ',
  );
}

/** Render a side-effect-free preview and explicit native-notification intent. */
export function DesktopNotification({
  notification,
  onRequest,
  disabled = false,
  action = true,
  actionLabel = 'Notify me',
  class: className,
}: DesktopNotificationProps): VNode {
  return (
    <section
      aria-label='Desktop notification preview'
      class={classes('ns-desktop-notification', className)}
      data-scope='desktop-notification'
      data-part='root'
      data-state={disabled ? 'disabled' : 'ready'}
    >
      {notification.icon === undefined ? null : (
        <img
          alt=''
          class='ns-desktop-notification__icon'
          data-scope='desktop-notification'
          data-part='icon'
          height='40'
          src={notification.icon}
          width='40'
        />
      )}
      <div
        class='ns-desktop-notification__copy'
        data-scope='desktop-notification'
        data-part='copy'
      >
        <strong data-part='title' data-scope='desktop-notification'>{notification.title}</strong>
        {notification.body === undefined
          ? null
          : <span data-part='body' data-scope='desktop-notification'>{notification.body}</span>}
      </div>
      {action && (
        <button
          type='button'
          class='ns-desktop-notification__action'
          data-scope='desktop-notification'
          data-part='action'
          disabled={disabled}
          onClick={() => onRequest?.(notification)}
        >
          {actionLabel}
        </button>
      )}
    </section>
  );
}
