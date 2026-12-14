import type { VNode } from 'preact';
import {
  inboxAddDays,
  inboxInstantIso,
  type InboxInstantLike,
  inboxLocalDate,
  inboxNowMs,
  type NotificationLabels,
  NotificationMenu,
  resolveSnoozeTime,
} from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';
import { NotificationSnoozeTimeField } from './notification-snooze-time-field.tsx';

export interface NotificationSnoozeMenuProps {
  onSnooze: (iso: string) => void;
  timeZone?: string;
  now?: InboxInstantLike;
  labels?: NotificationLabels;
}
export function NotificationSnoozeMenu(
  {
    onSnooze,
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
    now,
    labels,
  }: NotificationSnoozeMenuProps,
): VNode {
  function morning(days: number) {
    const currentMs = inboxNowMs(now);
    const next = inboxAddDays(inboxLocalDate(currentMs, timeZone), days);
    const { iso } = resolveSnoozeTime(next, '09:00', timeZone, currentMs);
    if (iso) onSnooze(iso);
  }
  const later = () => {
    const currentMs = inboxNowMs(now);
    const { iso, state } = resolveSnoozeTime(
      inboxLocalDate(currentMs, timeZone),
      '18:00',
      timeZone,
      currentMs,
    );
    onSnooze(iso && state !== 'past' ? iso : inboxInstantIso(currentMs + 3 * 3_600_000));
  };
  return (
    <NotificationMenu
      class='ns-notification-menu'
      trigger={<Icon name='calendar' />}
      presets={[
        {
          label: labels?.snoozeOneHour ?? '1 hour',
          select: () => onSnooze(inboxInstantIso(inboxNowMs(now) + 3_600_000)),
        },
        { label: labels?.snoozeLaterToday ?? 'Later today', select: later },
        { label: labels?.snoozeTomorrowMorning ?? 'Tomorrow 09:00', select: () => morning(1) },
        { label: labels?.snoozeNextWeek ?? 'Next week', select: () => morning(7) },
      ]}
      custom={(close) => (
        <NotificationSnoozeTimeField
          timeZone={timeZone}
          now={now}
          labels={labels}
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
