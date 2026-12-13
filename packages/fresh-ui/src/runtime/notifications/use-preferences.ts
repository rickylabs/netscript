import { type ReadonlySignal, signal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import type {
  InboxMode,
  InboxPreferencesDocument as Document,
  InboxPreferencesPatch as Patch,
  InboxQuietHoursConfig,
  NotificationInboxDataSource,
} from './types.ts';
import { isInboxTimeZone } from './time.ts';

/** Validate the wall-clock schedule, including overnight windows. */
export function quietHoursError(hours?: InboxQuietHoursConfig): string | undefined {
  if (!hours?.enabled) return;
  if (!isInboxTimeZone(hours.timeZone)) return 'Choose a valid time zone.';
  if (
    ![hours.startTime, hours.endTime].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) ||
    hours.startTime === hours.endTime
  ) return 'Choose distinct start and end times.';
  if (
    !hours.daysOfWeek.length || hours.daysOfWeek.some((d) => !Number.isInteger(d) || d < 1 || d > 7)
  ) return 'Choose at least one day.';
  return undefined;
}

/** Preferences can be used independently of the feed. */
export interface NotificationPreferencesOptions {
  readonly dataSource: Pick<NotificationInboxDataSource, 'getPreferences' | 'updatePreferences'>;
  readonly initialPreferences?: Document;
  readonly mode?: InboxMode;
  readonly channelUnavailable?: boolean;
}
export interface PreferencesSnapshot {
  readonly document?: Document;
  readonly status: 'loading' | 'ready' | 'saving' | 'conflict-rebase' | 'error' | 'saved';
  readonly error?: string;
}
export interface NotificationPreferencesModel {
  readonly snapshot: ReadonlySignal<PreferencesSnapshot>;
  readonly mode: InboxMode;
  readonly channelUnavailable: boolean;
  readonly patch: (patch: Patch) => void;
  readonly toggleDay: (day: InboxQuietHoursConfig['daysOfWeek'][number]) => void;
  readonly save: () => Promise<void>;
  readonly reload: () => Promise<void>;
}

// Reapply only fields edited locally, including individual category channels.
function rebase(base: Document, draft: Document, current: Document): Patch {
  function merge<T extends object>(before: T, after: T, latest: T): T {
    const result = { ...latest };
    for (const key of Object.keys(after) as (keyof T)[]) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) result[key] = after[key];
    }
    return result;
  }
  const categories = { ...current.categories };
  for (const [name, row] of Object.entries(draft.categories)) {
    const before = base.categories[name] ?? base.channels;
    if (before !== row) categories[name] = merge(before, row, categories[name] ?? current.channels);
  }
  const hours = draft.quietHours;
  return {
    ...(draft.locale !== base.locale ? { locale: draft.locale } : {}),
    ...(draft.globalMuted !== base.globalMuted ? { globalMuted: draft.globalMuted } : {}),
    ...(draft.channels !== base.channels
      ? { channels: merge(base.channels, draft.channels, current.channels) }
      : {}),
    ...(draft.categories !== base.categories ? { categories } : {}),
    ...(hours && hours !== base.quietHours
      ? {
        quietHours: base.quietHours && current.quietHours
          ? merge(base.quietHours, hours, current.quietHours)
          : hours,
      }
      : {}),
  };
}

export function preferencesMachine(
  { dataSource, initialPreferences, mode = 'standalone', channelUnavailable = false }:
    NotificationPreferencesOptions,
  isUnavailable: () => boolean = () => channelUnavailable,
): NotificationPreferencesModel {
  let base = initialPreferences;
  const snapshot = signal<PreferencesSnapshot>({
    document: base,
    status: base ? 'ready' : 'loading',
  });
  function patch(changes: Patch) {
    const { document, status } = snapshot.peek();
    if (!document || status === 'saving' || status === 'loading') return;
    const next = { ...document, ...changes, version: document.version };
    if (mode === 'standalone' || isUnavailable()) {
      if (changes.channels) next.channels = { ...changes.channels, push: document.channels.push };
      if (changes.categories) {
        next.categories = Object.fromEntries(
          Object.entries(changes.categories).map((
            [key, value],
          ) => [key, { ...value, push: (document.categories[key] ?? document.channels).push }]),
        );
      }
    }
    snapshot.value = { document: next, status: status === 'conflict-rebase' ? status : 'ready' };
  }
  return {
    snapshot,
    mode,
    channelUnavailable,
    patch,
    toggleDay(day) {
      const hours = snapshot.peek().document?.quietHours;
      if (!hours) return;
      const days = hours.daysOfWeek;
      patch({
        quietHours: {
          ...hours,
          daysOfWeek: days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort(),
        },
      });
    },
    async reload() {
      snapshot.value = { status: 'loading' };
      try {
        base = await dataSource.getPreferences();
        snapshot.value = { document: base, status: 'ready' };
      } catch {
        snapshot.value = { status: 'error', error: 'Could not load preferences.' };
      }
    },
    async save() {
      const { document, status } = snapshot.peek();
      if (!base || !document || status === 'saving') return;
      const error = quietHoursError(document.quietHours);
      if (error) {
        snapshot.value = { document, status: 'error', error };
        return;
      }
      snapshot.value = { document, status: 'saving' };
      try {
        base = await dataSource.updatePreferences({
          ...rebase(base, document, base),
          expectedVersion: base.version,
        });
        snapshot.value = { document: base, status: 'saved' };
      } catch (cause) {
        const conflict = cause as {
          code?: string;
          status?: number;
          current?: Document;
          data?: { current?: Document };
        };
        if (conflict?.code === 'PREFERENCES_VERSION_CONFLICT' || conflict?.status === 409) {
          try {
            const latest = conflict.current ?? conflict.data?.current ??
              await dataSource.getPreferences();
            const changes = rebase(base, document, latest);
            base = latest;
            snapshot.value = { status: 'conflict-rebase', document: { ...latest, ...changes } };
            return;
          } catch { /* Keep the draft available for retry. */ }
        }
        snapshot.value = {
          document,
          status: 'error',
          error: 'Could not save preferences. Try again.',
        };
      }
    },
  };
}

/** Keep a local draft and require review before retrying a rebased save. */
export function useNotificationPreferences(
  options: NotificationPreferencesOptions,
): NotificationPreferencesModel {
  // A permission change must not discard the draft or leave a stale push toggle enabled.
  const unavailable = useRef(options.channelUnavailable);
  unavailable.current = options.channelUnavailable;
  const model = useMemo(() => preferencesMachine(options, () => !!unavailable.current), [
    options.dataSource,
    options.mode,
  ]);
  useEffect(() => {
    if (!options.initialPreferences) void model.reload();
  }, [model]);
  return { ...model, channelUnavailable: options.channelUnavailable ?? false };
}
