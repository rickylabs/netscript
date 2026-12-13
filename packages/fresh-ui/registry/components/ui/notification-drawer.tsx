import type { VNode } from 'preact';
import { NotificationLayer, type NotificationLayerProps } from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';

export function NotificationDrawer(
  { variant = 'bottom-sheet', ...props }: NotificationLayerProps,
): VNode {
  return (
    <NotificationLayer
      {...props}
      variant={variant}
      class='ns-notification-layer'
      closeIcon={<Icon name='x' size={18} />}
    />
  );
}
