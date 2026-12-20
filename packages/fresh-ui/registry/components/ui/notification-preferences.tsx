import type { TargetedEvent, VNode } from 'preact';
import { useId } from 'preact/hooks';
import {
  type InboxQuietHoursConfig,
  notificationAnatomy,
  notificationParts,
  type NotificationPreferencesModel,
  quietHoursError,
} from '@netscript/fresh-ui/interactive';
import { NotificationQuietDay } from './notification-quiet-day.tsx';
import { Switch } from './switch.tsx';
import { Button } from './button.tsx';

const days = [1, 2, 3, 4, 5, 6, 7] as const;
export function NotificationPreferences(
  { model, categories = [] }: {
    model: NotificationPreferencesModel;
    categories?: readonly string[];
  },
): VNode {
  const part = notificationParts('notification-preferences');
  const id = useId();
  const { document: doc, status, error } = model.snapshot.value;
  const connected = model.mode === 'connected';
  const unavailable = connected && model.channelUnavailable;
  const saving = status === 'saving';
  const hours: InboxQuietHoursConfig = doc?.quietHours ??
    {
      enabled: false,
      startTime: '22:00',
      endTime: '07:00',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      daysOfWeek: days,
    };
  const schedule = (change: Partial<InboxQuietHoursConfig>) =>
    model.patch({ quietHours: { ...hours, ...change } });
  const validation = quietHoursError(hours);
  function row(name?: string) {
    if (!doc) return null;
    const label = name ?? 'All categories';
    const value = name ? doc.categories[name] ?? doc.channels : doc.channels;
    return (
      <div key={label} {...part('category-row')}>
        <div>
          {label}
          {name && (
            <small>
              {!doc.categories[name]
                ? 'Workspace default'
                : !value.in_app && (!connected || !value.push)
                ? 'Muted'
                : 'Custom'}
            </small>
          )}
        </div>
        {(['in_app', 'push'] as const).filter((channel) => connected || channel === 'in_app').map(
          (channel) => (
            <span key={channel} {...part('channel-toggle')}>
              <Switch
                aria-label={label + ' · ' + (channel === 'push' ? 'Push' : 'In-app')}
                aria-describedby={channel === 'push' && unavailable ? id : undefined}
                disabled={channel === 'push' && unavailable}
                checked={value[channel]}
                onChange={(e: TargetedEvent<HTMLInputElement>) => {
                  const updated = { ...value, [channel]: e.currentTarget.checked };
                  model.patch(
                    name
                      ? { categories: { ...doc.categories, [name]: updated } }
                      : { channels: updated },
                  );
                }}
              >
                {null}
              </Switch>
            </span>
          ),
        )}
      </div>
    );
  }
  return (
    <div {...part('root')} class='ns-notification-form' data-state={status} data-mode={model.mode}>
      {!doc
        ? (
          <div role='status'>
            {error ?? 'Loading preferences…'}
            {error && <Button onClick={model.reload}>Retry</Button>}
          </div>
        )
        : (
          <>
            <fieldset {...notificationAnatomy.preferences(saving)}>
              <div {...part('global-mute')}>
                Mute all notifications{' '}
                <Switch
                  aria-label='Mute all notifications'
                  checked={doc.globalMuted}
                  onChange={(e: TargetedEvent<HTMLInputElement>) =>
                    model.patch({ globalMuted: e.currentTarget.checked })}
                >
                  {null}
                </Switch>
              </div>
              {doc.globalMuted && (
                <p role='status'>
                  All notifications are muted. Your settings will apply when you unmute.
                </p>
              )}
              {unavailable && <p id={id}>Push isn't available in this browser</p>}
              <div {...part('category-row')}>
                <span>Category</span>
                <span>In-app</span>
                {connected && <span>Push</span>}
              </div>
              {row()}
              {Array.from(new Set([...categories, ...Object.keys(doc.categories)]), row)}
              <fieldset {...part('quiet-hours')}>
                <div class='ns-notification-between'>
                  Quiet hours{' '}
                  <Switch
                    aria-label='Quiet hours'
                    checked={hours.enabled}
                    onChange={(e: TargetedEvent<HTMLInputElement>) =>
                      schedule({ enabled: e.currentTarget.checked })}
                  >
                    {null}
                  </Switch>
                </div>
                {hours.enabled && (
                  <>
                    <div class='ns-notification-pair'>
                      <input
                        type='time'
                        aria-label='Start time'
                        value={hours.startTime}
                        onInput={(e) => schedule({ startTime: e.currentTarget.value })}
                      />
                      <input
                        type='time'
                        aria-label='End time'
                        value={hours.endTime}
                        onInput={(e) =>
                          schedule({ endTime: e.currentTarget.value })}
                      />
                    </div>
                    <div class='ns-notification-week' role='group' aria-label='Quiet days'>
                      {days.map((day) => (
                        <NotificationQuietDay
                          key={day}
                          day={day}
                          selected={hours.daysOfWeek.includes(day)}
                          onToggle={model.toggleDay}
                        />
                      ))}
                    </div>
                    <small>
                      {connected
                        ? 'No push alerts during quiet hours.'
                        : 'Pause notifications during quiet hours'}
                    </small>
                    <select
                      aria-label='Time zone'
                      value={hours.timeZone}
                      onChange={(e) =>
                        schedule({ timeZone: e.currentTarget.value })}
                    >
                      {[...new Set([hours.timeZone, 'UTC', ...Intl.supportedValuesOf('timeZone')])]
                        .map((z) => <option value={z} key={z}>{z}</option>)}
                    </select>
                  </>
                )}
              </fieldset>
            </fieldset>
            {status === 'conflict-rebase' && (
              <div {...part('conflict-banner')} role='alert'>
                Preferences changed elsewhere. Review your edits against the latest settings and
                save again.
              </div>
            )}
            <span {...part('save-status')} role='status'>
              {validation ?? error ??
                (saving ? 'Saving…' : status === 'saved' ? 'Changes saved' : '')}
            </span>
            <div>
              <Button loading={saving} disabled={!!validation} onClick={model.save}>
                Save changes
              </Button>
            </div>
          </>
        )}
    </div>
  );
}
