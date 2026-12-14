import type {
  InboxCounts,
  InboxNotificationItem,
  InboxPreferencesDocument,
  InboxRealtimeEvent,
  InboxTab,
  NotificationInboxDataSource,
} from './types.ts';
import {
  type InboxClockFn,
  inboxEpochMs,
  inboxInstantIso,
  type InboxInstantLike,
  inboxNowMs,
} from './time.ts';

export const tabs: readonly InboxTab[] = ['all', 'unread', 'snoozed', 'archived'];

export function matches(item: InboxNotificationItem, tab: InboxTab): boolean {
  if (item.archivedAt) return tab === 'archived';
  if (item.snoozedUntil) return tab === 'snoozed';
  return tab === 'all' || (tab === 'unread' && !item.readAt);
}

export function countItems(items: readonly InboxNotificationItem[]): InboxCounts {
  const counts = { all: 0, unread: 0, snoozed: 0, archived: 0 };
  for (const item of items) for (const tab of tabs) if (matches(item, tab)) counts[tab]++;
  return counts;
}

/** Check again at activation so a stale control cannot invoke an expired action. */
export function isNotificationExpired(
  item: InboxNotificationItem,
  now?: InboxInstantLike,
): boolean {
  return !!item.expiresAt && inboxEpochMs(item.expiresAt) <= inboxNowMs(now);
}

/** In-memory store seeds. No persistence, background worker or permission prompt. */
export interface InMemoryInboxOptions<T extends InboxNotificationItem> {
  readonly items?: readonly T[];
  readonly preferences?: InboxPreferencesDocument;
  readonly now?: InboxClockFn;
}

/** Session-scoped standalone adapter. New items can be published by the owning app. */
export interface InMemoryInbox<T extends InboxNotificationItem>
  extends NotificationInboxDataSource<T> {
  readonly upsert: (item: T) => void;
  readonly remove: (id: string) => void;
}

/** Create an isolated in-app inbox with cursor pagination and live local updates. */
export function createInMemoryInboxDataSource<
  T extends InboxNotificationItem = InboxNotificationItem,
>({ items = [], preferences, now }: InMemoryInboxOptions<T> = {}): InMemoryInbox<T> {
  const data = new Map(items.map((item) => [item.id, item]));
  const listeners = new Set<(event: InboxRealtimeEvent<T>) => void>();
  const currentMs = () => inboxNowMs(now);
  const stamp = () => inboxInstantIso(currentMs());
  let prefs: InboxPreferencesDocument = preferences ??
    {
      schemaVersion: 1,
      version: 0,
      globalMuted: false,
      channels: { in_app: true, push: false },
      categories: {},
      updatedAt: stamp(),
    };
  const emit = (event: InboxRealtimeEvent<T>) => listeners.forEach((fn) => fn(event));
  const counts = () => countItems([...data.values()]);
  let wake: ReturnType<typeof setTimeout> | undefined;
  function scheduleWake() {
    clearTimeout(wake);
    if (!listeners.size) return;
    let next = Infinity;
    for (const item of data.values()) {
      if (item.snoozedUntil) next = Math.min(next, inboxEpochMs(item.snoozedUntil));
    }
    if (Number.isFinite(next)) {
      wake = setTimeout(wakeDue, Math.min(2147483647, Math.max(0, next - currentMs())));
    }
  }
  function wakeDue() {
    const due = [...data.values()].filter((i) =>
      i.snoozedUntil && inboxEpochMs(i.snoozedUntil) <= currentMs()
    );
    if (due.length) void many(due.map((i) => i.id), { snoozedUntil: null });
    else scheduleWake();
  }
  function notify() {
    emit({ type: 'counts.updated', counts: counts() });
    scheduleWake();
  }
  function upsert(item: T) {
    data.set(item.id, item);
    emit({ type: 'item.upserted', item });
    notify();
  }
  function update(id: string, patch: Partial<InboxNotificationItem>) {
    const item = data.get(id);
    if (!item) throw new Error('Notification no longer available');
    const next = { ...item, ...patch };
    upsert(next);
    return next;
  }
  function many(ids: readonly string[], patch: Partial<InboxNotificationItem>) {
    for (const id of ids) {
      const current = data.get(id);
      if (current && !(patch.seenAt && current.seenAt)) {
        const item = { ...current, ...patch };
        data.set(id, item);
        emit({ type: 'item.upserted', item });
      }
    }
    notify();
    return Promise.resolve();
  }
  function page(tab: string) {
    return [...data.values()].filter((item) => matches(item, tab as InboxTab)).sort((a, b) =>
      inboxEpochMs(b.createdAt) - inboxEpochMs(a.createdAt) || a.id.localeCompare(b.id)
    );
  }
  return {
    upsert,
    remove(id) {
      data.delete(id);
      emit({ type: 'item.removed', id });
      notify();
    },
    list({ tab, cursor, limit = 30 }) {
      wakeDue();
      const rows = page(tab);
      const start = cursor ? rows.findIndex((item) => item.id === cursor) + 1 : 0;
      const items = rows.slice(start, start + Math.max(1, limit));
      return Promise.resolve({
        items,
        counts: counts(),
        nextCursor: start + items.length < rows.length ? items.at(-1)?.id : null,
      });
    },
    getCounts: () => {
      wakeDue();
      return Promise.resolve(counts());
    },
    markSeen: (ids) => many(ids, { seenAt: stamp() }),
    markRead: (ids) => many(ids, { readAt: stamp() }),
    markUnread: (ids) => many(ids, { readAt: null }),
    markAllRead: () => many(page('unread').map((i) => i.id), { readAt: stamp() }),
    archive: (ids) => many(ids, { archivedAt: stamp(), snoozedUntil: null }),
    unarchive: (ids) => many(ids, { archivedAt: null }),
    snooze: (id, snoozedUntil) => Promise.resolve(update(id, { snoozedUntil })),
    unsnooze: (id) => Promise.resolve(update(id, { snoozedUntil: null })),
    invokeAction(id, actionId) {
      const item = data.get(id);
      if (
        !item || item.kind === '__unknown__' || isNotificationExpired(item, currentMs()) ||
        !item.actions?.some((a) => a.id === actionId)
      ) return Promise.reject(new Error('Action unavailable'));
      return Promise.resolve(
        update(id, {
          actions: item.actions.map((a) => a.id === actionId ? { ...a, state: 'completed' } : a),
        }),
      );
    },
    getPreferences: () => Promise.resolve(prefs),
    updatePreferences({ expectedVersion, ...patch }) {
      if (expectedVersion !== undefined && expectedVersion !== prefs.version) {
        return Promise.reject({ code: 'PREFERENCES_VERSION_CONFLICT', current: prefs });
      }
      prefs = { ...prefs, ...patch, version: prefs.version + 1, updatedAt: stamp() };
      return Promise.resolve(prefs);
    },
    subscribe(fn) {
      listeners.add(fn);
      scheduleWake();
      return () => {
        listeners.delete(fn);
        scheduleWake();
      };
    },
    reconnect: () => emit({ type: 'resync.required' }),
    teardown: () => {
      listeners.clear();
      clearTimeout(wake);
    },
  };
}
