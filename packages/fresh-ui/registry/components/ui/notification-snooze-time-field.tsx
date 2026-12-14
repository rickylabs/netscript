import type { VNode } from 'preact';
import { useId, useState } from 'preact/hooks';
import {
  inboxAddDays,
  type InboxInstantLike,
  inboxLocalDate,
  inboxNowMs,
  type NotificationLabels,
  notificationParts,
  resolveSnoozeTime,
} from '@netscript/fresh-ui/interactive';
import { Calendar } from './calendar.tsx';
import { Button } from './button.tsx';

export interface NotificationSnoozeTimeFieldProps {
  date?: string;
  time?: string;
  timeZone?: string;
  now?: InboxInstantLike;
  labels?: NotificationLabels;
  onSnooze: (iso: string) => void;
  onCancel?: () => void;
}
export function NotificationSnoozeTimeField(props: NotificationSnoozeTimeFieldProps): VNode {
  const part = notificationParts('notification-snooze-time-field');
  const id = useId();
  const labels = props.labels;
  const [zone, setZone] = useState(
    props.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const nowMs = inboxNowMs(props.now);
  const [date, setDate] = useState(() =>
    props.date ?? inboxAddDays(inboxLocalDate(nowMs, zone), 1)
  );
  const [time, setTime] = useState(props.time ?? '09:00');
  const [calendar, showCalendar] = useState(false);
  const result = resolveSnoozeTime(date, time, zone, nowMs);
  const disabled = result.state === 'past' || result.state === 'invalid';
  const localClock = result.localTime?.slice(11) ?? '';
  const notice = {
    future: '',
    past: labels?.snoozePastNotice ?? 'Choose a time in the future.',
    invalid: labels?.snoozeInvalidNotice ?? 'Choose a valid date, time and time zone.',
    'dst-gap': labels?.snoozeDstGapNotice
      ? labels.snoozeDstGapNotice(localClock)
      : 'Clocks move forward. We’ll use the later valid time, ' + localClock + '.',
    'dst-overlap': labels?.snoozeDstOverlapNotice ??
      'Clocks move back. We’ll use the first occurrence of this time.',
  }[result.state];
  return (
    <div {...part('root')} class='ns-notification-form' data-state={result.state}>
      <strong>{labels?.snoozeTitle ?? 'Snooze until'}</strong>
      <div class='ns-notification-pair'>
        <button
          {...part('date')}
          type='button'
          aria-label={labels?.snoozeChooseDate
            ? labels.snoozeChooseDate(date)
            : 'Choose date, ' + date}
          aria-expanded={calendar ? 'true' : 'false'}
          onClick={() => showCalendar(!calendar)}
        >
          {date}
        </button>
        <input
          {...part('time')}
          type='time'
          aria-label={labels?.snoozeTimeLabel ?? 'Time'}
          value={time}
          onInput={(e) => setTime(e.currentTarget.value)}
        />
      </div>
      {calendar && (
        <Calendar
          value={[date]}
          today={inboxLocalDate(nowMs, zone)}
          onValueChange={([next]) => {
            if (next) setDate(next);
            showCalendar(false);
          }}
        />
      )}
      <select
        {...part('timezone')}
        aria-label={labels?.snoozeTimeZoneLabel ?? 'Time zone'}
        value={zone}
        onChange={(e) => setZone(e.currentTarget.value)}
      >
        {[...new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')])].map((z) => (
          <option key={z} value={z}>{z}</option>
        ))}
      </select>
      <span id={id} {...part('error')} role='status'>{notice}</span>
      <div>
        {props.onCancel && (
          <Button variant='ghost' onClick={props.onCancel}>
            {labels?.snoozeCancel ?? 'Cancel'}
          </Button>
        )}
        <Button
          data-part='submit'
          aria-describedby={id}
          disabled={disabled}
          aria-disabled={disabled}
          onClick={() => {
            const current = resolveSnoozeTime(date, time, zone, inboxNowMs(props.now));
            if (current.iso && current.state !== 'past') props.onSnooze(current.iso);
          }}
        >
          {labels?.snoozeSubmit ?? 'Snooze'}
        </Button>
      </div>
    </div>
  );
}
