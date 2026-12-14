import type { VNode } from 'preact';
import { NotificationLayer, type NotificationLayerProps } from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';

export function NotificationPopover(props: Omit<NotificationLayerProps, 'variant'>): VNode {
  return (
    <NotificationLayer
      {...props}
      class='ns-notification-layer'
      closeIcon={<Icon name='x' size={18} />}
    />
  );
}
