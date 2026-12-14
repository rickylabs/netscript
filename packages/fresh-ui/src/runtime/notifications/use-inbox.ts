import { batch, computed, type ReadonlySignal, signal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import type {
  InboxCounts,
  InboxNotificationItem,
  InboxPage,
  InboxRealtimeEvent,
  InboxTab,
  NotificationInboxDataSource,
} from './types.ts';
import { countItems, isNotificationExpired, matches, tabs } from './memory.ts';
import { type InboxClockFn, inboxEpochMs, inboxInstantIso, inboxNowMs } from './time.ts';

/** Initial data is an SSR snapshot. The first client refresh subscribes before reading. */
export interface NotificationInboxOptions<T extends InboxNotificationItem> {
  readonly dataSource: NotificationInboxDataSource<T>;
  readonly initialPage?: InboxPage<T>;
  readonly initialTab?: InboxTab;
  readonly pageSize?: number;
  readonly now?: InboxClockFn;
}

/** The cursor stays attached to the last successful page on failure. */
export interface NotificationInboxSnapshot<T extends InboxNotificationItem> extends InboxPage<T> {
  readonly tab: InboxTab;
  readonly counts: InboxCounts;
  readonly loading: boolean;
  readonly error?: 'load' | 'page' | 'rollback';
}

/** Headless inbox operations. Failures are reflected in the snapshot. */
export interface NotificationInboxModel<T extends InboxNotificationItem = InboxNotificationItem> {
  readonly snapshot: ReadonlySignal<NotificationInboxSnapshot<T>>;
  readonly selectTab: (tab: InboxTab) => Promise<void>;
  readonly refresh: () => Promise<void>;
  readonly loadMore: () => Promise<void>;
  readonly markSeen: (ids: readonly string[]) => Promise<void>;
  readonly markRead: (ids: readonly string[]) => Promise<void>;
  readonly markUnread: (ids: readonly string[]) => Promise<void>;
  readonly markAllRead: () => Promise<void>;
  readonly archive: (ids: readonly string[]) => Promise<void>;
  readonly unarchive: (ids: readonly string[]) => Promise<void>;
  readonly snooze: (id: string, iso: string) => Promise<void>;
  readonly unsnooze: (id: string) => Promise<void>;
  readonly invokeAction: (id: string, actionId: string, input?: unknown) => Promise<void>;
}

type Change<T extends InboxNotificationItem> = (
  page: NotificationInboxSnapshot<T>,
) => NotificationInboxSnapshot<T>;

function revise<T extends InboxNotificationItem>(
  page: NotificationInboxSnapshot<T>,
  items: readonly T[],
): NotificationInboxSnapshot<T> {
  const before = countItems(page.items), after = countItems(items);
  const counts = { ...page.counts };
  for (const tab of tabs) counts[tab] = Math.max(0, counts[tab] + after[tab] - before[tab]);
  return { ...page, counts, items: items.filter((item) => matches(item, page.tab)) };
}

/** Authoritative snapshot plus ordered optimistic edits. A failed edit drops only its own overlay. */
export function inboxMachine<T extends InboxNotificationItem>(
  { dataSource: source, initialTab = 'all', initialPage, pageSize = 30, now }:
    NotificationInboxOptions<T>,
): NotificationInboxModel<T> & { connect: () => () => void } {
  type Page = NotificationInboxSnapshot<T>;
  const base = signal<Page>({
    items: [],
    ...initialPage,
    tab: initialTab,
    loading: !initialPage,
    counts: initialPage?.counts ?? countItems(initialPage?.items ?? []),
  });
  const pending = signal<Change<T>[]>([]);
  const snapshot = computed(() => pending.value.reduce((page, change) => change(page), base.value));
  let request = 0;
  let duringLoad: Change<T>[] = [];
  function commit(change: Change<T>) {
    if (base.peek().loading) duringLoad.push(change);
    base.value = change(base.peek());
  }
  async function load(tab: InboxTab, more = false) {
    const previous = base.peek();
    if (more && (previous.loading || !previous.nextCursor)) return;
    const ticket = ++request;
    duringLoad = [];
    base.value = {
      ...previous,
      ...(tab === previous.tab ? {} : { items: [], nextCursor: null }),
      tab,
      loading: true,
      error: undefined,
    };
    try {
      const page = await source.list({
        tab,
        limit: pageSize,
        includeCounts: true,
        cursor: more ? previous.nextCursor : null,
      });
      const counts = page.counts ?? await source.getCounts();
      if (ticket !== request) return;
      const items = new Map((more ? previous.items : []).map((item) => [item.id, item]));
      for (const item of page.items) items.set(item.id, item);
      base.value = duringLoad.reduce<Page>((p, change) => change(p), {
        ...page,
        items: [...items.values()],
        counts,
        tab,
        loading: false,
      });
    } catch {
      if (ticket === request) {
        base.value = { ...base.peek(), error: more ? 'page' : 'load', loading: false };
      }
    }
  }
  const refresh = () => load(base.peek().tab);
  function receive(event: InboxRealtimeEvent<T>) {
    switch (event.type) {
      case 'resync.required':
        void refresh();
        break;
      case 'counts.updated':
        commit((p) => ({ ...p, counts: event.counts }));
        break;
      case 'item.removed':
        commit((p) => revise(p, p.items.filter((i) => i.id !== event.id)));
        break;
      case 'item.upserted':
        commit((p) => {
          const { item } = event;
          const existing = p.items.find((i) => i.id === item.id);
          if (existing) {
            if (
              typeof existing.version === 'number' &&
              typeof item.version === 'number' &&
              item.version < existing.version
            ) {
              return p;
            }
            if (
              existing.updatedAt !== undefined &&
              item.updatedAt !== undefined &&
              inboxEpochMs(item.updatedAt) < inboxEpochMs(existing.updatedAt)
            ) {
              return p;
            }
          }
          if (!existing && !matches(item, p.tab)) return p;
          const items = existing
            ? p.items.map((i) => i.id === item.id ? item : i)
            : [item, ...p.items];
          return revise(
            p,
            items.sort((a, b) => inboxEpochMs(b.createdAt) - inboxEpochMs(a.createdAt)),
          );
        });
        break;
    }
  }
  const edit = (ids: readonly string[] | null, patch: (i: T) => T): Change<T> => (p) => {
    const updated = revise(
      p,
      p.items.map((i) => (ids ? ids.includes(i.id) : matches(i, 'unread')) ? patch(i) : i),
    );
    return ids ? updated : { ...updated, counts: { ...updated.counts, unread: 0 } };
  };
  // Serialize writes, while all pending changes remain visible immediately.
  let tail = Promise.resolve();
  function write(
    change: Change<T>,
    send: () => Promise<T | void>,
    onFailed?: (err: unknown) => Change<T>,
  ) {
    if (base.peek().error === 'rollback') base.value = { ...base.peek(), error: undefined };
    pending.value = [...pending.peek(), change];
    tail = tail.then(async () => {
      const remove = () => {
        pending.value = pending.peek().filter((c) => c !== change);
      };
      try {
        const result = await send();
        batch(() => {
          remove();
          if (result) receive({ type: 'item.upserted', item: result });
          else commit(change);
        });
      } catch (err) {
        batch(() => {
          remove();
          if (onFailed) commit(onFailed(err));
          base.value = { ...base.peek(), error: 'rollback' };
        });
      }
    });
    return tail;
  }
  const stamp = () => inboxInstantIso(inboxNowMs(now));
  const keys = new Map<string, string>();
  return {
    snapshot,
    refresh,
    selectTab: (tab) => load(tab),
    loadMore: () => load(base.peek().tab, true),
    connect() {
      const unsubscribe = source.subscribe(receive);
      void refresh();
      return () => {
        request++;
        unsubscribe();
      };
    },
    markSeen: (ids) =>
      write(edit(ids, (i) => ({ ...i, seenAt: i.seenAt ?? stamp() })), () => source.markSeen(ids)),
    markRead: (ids) =>
      write(edit(ids, (i) => ({ ...i, readAt: stamp() })), () => source.markRead(ids)),
    markUnread: (ids) =>
      write(edit(ids, (i) => ({ ...i, readAt: null })), () => source.markUnread(ids)),
    markAllRead: () =>
      write(edit(null, (i) => ({ ...i, readAt: stamp() })), () => source.markAllRead()),
    archive: (ids) =>
      write(
        edit(ids, (i) => ({ ...i, archivedAt: stamp(), snoozedUntil: null })),
        () => source.archive(ids),
      ),
    unarchive: (ids) =>
      write(edit(ids, (i) => ({ ...i, archivedAt: null })), () => source.unarchive(ids)),
    snooze: (id, iso) =>
      write(edit([id], (i) => ({ ...i, snoozedUntil: iso })), () => source.snooze(id, iso)),
    unsnooze: (id) =>
      write(edit([id], (i) => ({ ...i, snoozedUntil: null })), () => source.unsnooze(id)),
    invokeAction(id, actionId, input) {
      const item = snapshot.peek().items.find((i) => i.id === id);
      const action = item?.actions?.find((a) => a.id === actionId);
      if (
        !item || item.kind === '__unknown__' || isNotificationExpired(item, inboxNowMs(now)) ||
        !action ||
        action.state === 'pending' || action.state === 'completed'
      ) return Promise.resolve();
      const identity = JSON.stringify([id, actionId]);
      const key = keys.get(identity) ?? crypto.randomUUID();
      keys.set(identity, key);
      const change = (state: 'pending' | 'failed' | 'conflict') =>
        edit(
          [id],
          (i) => ({
            ...i,
            actions: i.actions?.map((a) => a.id === actionId ? { ...a, state } : a),
          }),
        );
      const isConflictError = (err: unknown): boolean => {
        if (!err || typeof err !== 'object') return false;
        const record = err as { readonly status?: unknown; readonly code?: unknown };
        return record.status === 409 ||
          record.code === 'CONFLICT' ||
          record.code === 'ACTION_CONFLICT' ||
          record.code === 'IDEMPOTENCY_CONFLICT';
      };
      return write(change('pending'), async () => {
        const result = await source.invokeAction(id, actionId, input, key);
        keys.delete(identity);
        return result;
      }, (err: unknown) => {
        if (isConflictError(err)) {
          keys.delete(identity);
          return change('conflict');
        }
        return change('failed');
      });
    },
  };
}

/** Bind an inbox to its source for the lifetime of this Preact island. */
export function useNotificationInbox<T extends InboxNotificationItem>(
  options: NotificationInboxOptions<T>,
): NotificationInboxModel<T> {
  const model = useMemo(() => inboxMachine(options), [options.dataSource, options.pageSize]);
  useEffect(model.connect, [model]);
  return model;
}
