import type { VNode } from 'preact';
import { useId, useState } from 'preact/hooks';
import {
  inboxLocalMinute,
  notificationParts,
  resolveSnoozeTime,
} from '@netscript/fresh-ui/interactive';
import { Calendar } from './calendar.tsx';
import { Button } from './button.tsx';

export interface NotificationSnoozeTimeFieldProps {
  date?: string;
  time?: string;
  timeZone?: string;
  now?: number;
  onSnooze: (iso: string) => void;
  onCancel?: () => void;
}
export function NotificationSnoozeTimeField(props: NotificationSnoozeTimeFieldProps): VNode {
  const part = notificationParts('notification-snooze-time-field');
  const id = useId();
  const [zone, setZone] = useState(
    props.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const now = props.now ?? Date.now();
  const [date, setDate] = useState(() =>
    props.date ?? inboxLocalMinute(now + 86400000, zone).slice(0, 10)
  );
  const [time, setTime] = useState(props.time ?? '09:00');
  const [calendar, showCalendar] = useState(false);
  const result = resolveSnoozeTime(date, time, zone, now);
  const disabled = result.state === 'past' || result.state === 'invalid';
  const notice = {
    future: '',
    past: 'Choose a time in the future.',
    invalid: 'Choose a valid date, time and time zone.',
    'dst-gap': 'Clocks move forward. We’ll use the later valid time, ' +
      result.localTime?.slice(11) + '.',
    'dst-overlap': 'Clocks move back. We’ll use the first occurrence of this time.',
  }[result.state];
  return (
    <div {...part('root')} class='ns-notification-form' data-state={result.state}>
      <strong>Snooze until</strong>
      <div class='ns-notification-pair'>
        <button
          {...part('date')}
          type='button'
          aria-label={'Choose date, ' + date}
          aria-expanded={calendar ? 'true' : 'false'}
          onClick={() => showCalendar(!calendar)}
        >
          {date}
        </button>
        <input
          {...part('time')}
          type='time'
          aria-label='Time'
          value={time}
          onInput={(e) => setTime(e.currentTarget.value)}
        />
      </div>
      {calendar && (
        <Calendar
          value={[date]}
          today={inboxLocalMinute(now, zone).slice(0, 10)}
          onValueChange={([next]) => {
            if (next) setDate(next);
            showCalendar(false);
          }}
        />
      )}
      <select
        {...part('timezone')}
        aria-label='Time zone'
        value={zone}
        onChange={(e) => setZone(e.currentTarget.value)}
      >
        {[...new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')])].map((z) => (
          <option key={z} value={z}>{z}</option>
        ))}
      </select>
      <span id={id} {...part('error')} role='status'>{notice}</span>
      <div>
        {props.onCancel && <Button variant='ghost' onClick={props.onCancel}>Cancel</Button>}
        <Button
          data-part='submit'
          aria-describedby={id}
          disabled={disabled}
          aria-disabled={disabled}
          onClick={() => {
            const current = resolveSnoozeTime(date, time, zone, props.now ?? Date.now());
            if (current.iso && current.state !== 'past') props.onSnooze(current.iso);
          }}
        >
          Snooze
        </Button>
      </div>
    </div>
  );
}
