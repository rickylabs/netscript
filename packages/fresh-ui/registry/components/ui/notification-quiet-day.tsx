import type { VNode } from 'preact';
import { type InboxQuietHoursConfig, notificationAnatomy } from '@netscript/fresh-ui/interactive';

type Day = InboxQuietHoursConfig['daysOfWeek'][number];
export function NotificationQuietDay(
  { day, selected, onToggle }: { day: Day; selected: boolean; onToggle: (day: Day) => void },
): VNode {
  const label =
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][day - 1];
  return (
    <button
      {...notificationAnatomy.quietDay(label, selected, () => onToggle(day))}
      class='ns-notification-day'
      data-state={selected ? 'selected' : 'unselected'}
    >
      {label[0]}
    </button>
  );
}
