import type { VNode } from 'preact';
import {
  type InboxTab,
  NotificationTabList,
  type NotificationTabProps,
} from '@netscript/fresh-ui/interactive';

export function NotificationTabs<K extends string = InboxTab>(
  props: NotificationTabProps<K>,
): VNode {
  return <NotificationTabList {...props} class='ns-notification-tabs' />;
}
