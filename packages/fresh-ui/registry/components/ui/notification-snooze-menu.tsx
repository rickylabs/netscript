import type { VNode } from 'preact';
import {
  inboxLocalMinute,
  NotificationMenu,
  resolveSnoozeTime,
} from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';
import { NotificationSnoozeTimeField } from './notification-snooze-time-field.tsx';

export interface NotificationSnoozeMenuProps {
  onSnooze: (iso: string) => void;
  timeZone?: string;
}
export function NotificationSnoozeMenu(
  { onSnooze, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone }:
    NotificationSnoozeMenuProps,
): VNode {
  function morning(days: number) {
    const date = inboxLocalMinute(Date.now(), timeZone).slice(0, 10);
    const next = new Date(Date.parse(date + 'T00:00Z') + days * 86400000).toISOString().slice(
      0,
      10,
    );
    const { iso } = resolveSnoozeTime(next, '09:00', timeZone);
    if (iso) onSnooze(iso);
  }
  const later = () => {
    const now = Date.now();
    const { iso, state } = resolveSnoozeTime(
      inboxLocalMinute(now, timeZone).slice(0, 10),
      '18:00',
      timeZone,
      now,
    );
    onSnooze(iso && state !== 'past' ? iso : new Date(now + 3 * 3600000).toISOString());
  };
  return (
    <NotificationMenu
      class='ns-notification-menu'
      trigger={<Icon name='calendar' />}
      presets={[
        { label: '1 hour', select: () => onSnooze(new Date(Date.now() + 3600000).toISOString()) },
        { label: 'Later today', select: later },
        { label: 'Tomorrow 09:00', select: () => morning(1) },
        { label: 'Next week', select: () => morning(7) },
      ]}
      custom={(close) => (
        <NotificationSnoozeTimeField
          timeZone={timeZone}
          onCancel={close}
          onSnooze={(iso) => {
            close();
            onSnooze(iso);
          }}
        />
      )}
    />
  );
}
