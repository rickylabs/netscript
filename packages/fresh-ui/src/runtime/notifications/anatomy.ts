import type { ButtonHTMLAttributes, FieldsetHTMLAttributes, HTMLAttributes } from 'preact';
import type { InboxNotificationItem, PushEnrollmentState } from './types.ts';
import { notificationFeedKey, notificationParts } from './parts.tsx';

type Part = { 'data-scope': string; 'data-part': string };
type Attributes<T extends HTMLElement = HTMLElement> = Part & HTMLAttributes<T>;
type Control = Part & ButtonHTMLAttributes<HTMLButtonElement>;

/** Headless semantics for the copy-owned controls. Native buttons retain Enter and Space. */
export interface NotificationAnatomy {
  bell(open: boolean, label: string, onClick: () => void): Control;
  feed(loading: boolean): Attributes<HTMLDivElement>;
  item(
    item: InboxNotificationItem,
    label: string,
    actions: NotificationRowActions,
  ): Omit<Attributes, 'role'>;
  actions(): Attributes<HTMLDivElement>;
  quietDay(label: string, selected: boolean, toggle: () => void): Control;
  preferences(saving: boolean): FieldsetHTMLAttributes<HTMLFieldSetElement>;
  permission(state: PushEnrollmentState, busy: boolean): Attributes;
  devices(busy: boolean): Attributes;
}

/** Keyboard actions never run for events from nested controls. */
export interface NotificationRowActions {
  open: () => void;
  seen: () => void;
  read: () => void;
  archive: () => void;
}

export const notificationAnatomy: NotificationAnatomy = {
  bell(open, label, onClick) {
    return {
      ...notificationParts('notification-bell')('trigger'),
      type: 'button',
      'aria-expanded': open ? 'true' : 'false',
      'aria-haspopup': 'dialog',
      'aria-label': label,
      onClick,
    };
  },
  feed(loading) {
    return {
      ...notificationParts('notification-feed')('list'),
      role: 'feed',
      'aria-label': 'Notifications',
      'aria-busy': loading ? 'true' : 'false',
      onKeyDown: notificationFeedKey,
    };
  },
  item(item, label, actions) {
    return {
      ...notificationParts('notification-item')('root'),
      tabIndex: 0,
      'aria-label': label,
      onFocus(e) {
        if (e.target === e.currentTarget && !item.seenAt) actions.seen();
      },
      onKeyDown(e) {
        if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
        switch (e.key) {
          case 'Enter':
            actions.open();
            break;
          case 'r':
            actions.read();
            break;
          case 'e':
            actions.archive();
            break;
          case 's':
            e.currentTarget.querySelector<HTMLButtonElement>(
              '[data-scope="notification-snooze-menu"] [data-part="trigger"],[data-part="unsnooze"]',
            )?.click();
            break;
          default:
            return;
        }
        e.preventDefault();
      },
    };
  },
  actions() {
    return {
      ...notificationParts('notification-actions')('root'),
      role: 'group',
      'aria-label': 'Notification actions',
    };
  },
  quietDay(label, selected, toggle) {
    return {
      ...notificationParts('notification-quiet-day')('root'),
      type: 'button',
      'aria-label': label,
      'aria-pressed': selected ? 'true' : 'false',
      onClick: toggle,
    };
  },
  preferences(saving) {
    return {
      disabled: saving,
      'aria-label': 'Notification preferences',
      'aria-busy': saving ? 'true' : 'false',
    };
  },
  permission(state, busy) {
    return {
      ...notificationParts('push-permission-banner')('root'),
      role: 'region',
      'aria-label': 'Push notifications',
      'aria-busy': busy ? 'true' : 'false',
      'data-state': state,
    };
  },
  devices(busy) {
    return {
      ...notificationParts('push-device-list')('root'),
      'aria-label': 'Push devices',
      'aria-busy': busy ? 'true' : 'false',
    };
  },
};
