/**
 * Browser-safe Notifications client SDK & structural `NotificationInboxDataSource` adapter.
 *
 * Strictly zero imports of `@netscript/fresh-ui`, `@netscript/kv`, `Deno.*`, or `./server`.
 * Uses fetch-based Durable Streams SSE consumption (persisting control-frame `offset` only),
 * tenant+recipient-scoped ID-only `BroadcastChannel` sync, terminal `401`/`403` teardown,
 * polling fallback, and runtime Standard Schema validation narrowing unknown kinds to
 * `'__unknown__'`.
 *
 * @module
 */

import {
  type AnyNotificationContract,
  findNotificationKind,
  type KindNameOf,
  type PayloadOfKind,
} from '../contract/mod.ts';

/** Wire inbox action DTO mirrored structurally by `@netscript/fresh-ui/interactive`. */
export interface SdkInboxNotificationAction {
  readonly id: string;
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'destructive';
  readonly confirm?: boolean;
  readonly state: 'idle' | 'pending' | 'completed' | 'failed';
  readonly resultSummary?: string;
}

/** Base inbox item DTO mirrored structurally by `@netscript/fresh-ui/interactive`. */
export interface SdkInboxNotificationItemBase {
  readonly id: string;
  readonly version?: number;
  readonly kind: string;
  readonly contractVersion?: number;
  readonly category?: string;
  readonly severity: 'info' | 'success' | 'warning' | 'urgent';
  readonly title: string;
  readonly body?: string;
  readonly href?: string;
  readonly icon?: string;
  readonly avatarUrl?: string;
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly seenAt?: string | null;
  readonly readAt?: string | null;
  readonly archivedAt?: string | null;
  readonly snoozedUntil?: string | null;
  readonly deliveredChannels?: readonly ('in_app' | 'push' | 'email' | 'sms')[];
  readonly actions?: readonly SdkInboxNotificationAction[];
}

/** Forward-compatible fallback member for unrecognized wire kinds or schema versions. */
export interface UnknownInboxNotificationItem extends SdkInboxNotificationItemBase {
  readonly kind: '__unknown__';
  readonly rawKind: string;
  readonly contractVersion: number;
  readonly payload: unknown;
}

/** Discriminated union of contract-validated inbox items plus `'__unknown__'` fallback. */
export type TypedInboxItem<TContract extends AnyNotificationContract> =
  | {
    readonly [K in KindNameOf<TContract>]: SdkInboxNotificationItemBase & {
      readonly kind: K;
      readonly payload: PayloadOfKind<TContract, K>;
    };
  }[KindNameOf<TContract>]
  | UnknownInboxNotificationItem;

/** Per-tab inbox counts DTO. */
export interface SdkInboxCounts {
  readonly all: number;
  readonly unread: number;
  readonly snoozed: number;
  readonly archived: number;
}

/** Paginated inbox response DTO. */
export interface SdkInboxPage<TItem extends SdkInboxNotificationItemBase> {
  readonly items: readonly TItem[];
  readonly nextCursor?: string | null;
  readonly counts?: SdkInboxCounts;
}

/** Realtime event emitted by `dataSource.subscribe()`. */
export type SdkInboxRealtimeEvent<TItem extends SdkInboxNotificationItemBase> =
  | { readonly type: 'item.upserted'; readonly item: TItem }
  | { readonly type: 'item.removed'; readonly id: string }
  | { readonly type: 'counts.updated'; readonly counts: SdkInboxCounts }
  | { readonly type: 'resync.required' };

/** Quiet-hours preferences DTO (browser-safe ISO strings). */
export interface SdkInboxQuietHours {
  readonly enabled: boolean;
  readonly timeZone: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly daysOfWeek: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7)[];
}

/** Preferences document DTO (browser-safe ISO strings). */
export interface SdkInboxPreferencesDocument {
  readonly schemaVersion: 1;
  readonly version: number;
  readonly locale?: string;
  readonly globalMuted: boolean;
  readonly channels: Readonly<Record<'in_app' | 'push', boolean>>;
  readonly categories: Readonly<Record<string, Readonly<Record<'in_app' | 'push', boolean>>>>;
  readonly quietHours?: SdkInboxQuietHours;
  readonly updatedAt: string;
}

/** Preferences patch DTO. */
export type SdkInboxPreferencesPatch =
  & Partial<
    Pick<
      SdkInboxPreferencesDocument,
      'locale' | 'globalMuted' | 'channels' | 'categories' | 'quietHours'
    >
  >
  & { readonly expectedVersion?: number };

/** Push permission states surfaced to `PushPermissionBanner`. */
export type SdkPushPermissionState =
  | 'unsupported'
  | 'in_app_browser'
  | 'install_required'
  | 'prompt'
  | 'denied'
  | 'reactivate_required'
  | 'subscribed';

/** Enrolled push device summary surfaced to `PushDeviceList`. */
export interface SdkPushDeviceSummary {
  readonly bindingId: string;
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly platform: string;
  readonly isCurrentDevice: boolean;
  readonly lastActiveAt?: string | null;
}

/** Browser push subscription controller structurally compatible with Fresh UI. */
export interface SdkPushSubscriptionController {
  readonly state: SdkPushPermissionState;
  readonly devices: readonly SdkPushDeviceSummary[];
  readonly subscribe: () => Promise<SdkPushPermissionState>;
  /** Server-side binding revocation only (never calls browser pushSubscription.unsubscribe()). */
  readonly revokeBinding: (bindingId: string) => Promise<void>;
  /** Explicit user-initiated device-wide browser disconnect (revokes bindings then unsubscribes browser). */
  readonly disconnectThisBrowser: () => Promise<void>;
  readonly sendTest: (
    bindingId: string,
  ) => Promise<{ readonly ok: boolean; readonly message?: string }>;
  readonly refreshDevices: () => Promise<readonly SdkPushDeviceSummary[]>;
}

/** Structural data source compatible with `@netscript/fresh-ui/interactive`. */
export interface PluginInboxDataSource<
  TItem extends SdkInboxNotificationItemBase = SdkInboxNotificationItemBase & {
    readonly payload: unknown;
  },
> {
  readonly list: (query: {
    readonly tab: string;
    readonly cursor?: string | null;
    readonly limit?: number;
    readonly includeCounts?: boolean;
  }) => Promise<SdkInboxPage<TItem>>;
  readonly getCounts: () => Promise<SdkInboxCounts>;
  readonly markSeen: (ids: readonly string[]) => Promise<void>;
  readonly markRead: (ids: readonly string[]) => Promise<void>;
  readonly markUnread: (ids: readonly string[]) => Promise<void>;
  readonly markAllRead: () => Promise<void>;
  readonly archive: (ids: readonly string[]) => Promise<void>;
  readonly unarchive: (ids: readonly string[]) => Promise<void>;
  readonly snooze: (id: string, snoozedUntilIso: string) => Promise<TItem>;
  readonly unsnooze: (id: string) => Promise<TItem>;
  readonly invokeAction: (
    id: string,
    actionId: string,
    input?: unknown,
    actionIdempotencyKey?: string,
  ) => Promise<TItem>;
  readonly getPreferences: () => Promise<SdkInboxPreferencesDocument>;
  readonly updatePreferences: (
    patch: SdkInboxPreferencesPatch,
  ) => Promise<SdkInboxPreferencesDocument>;
  readonly subscribe: (listener: (event: SdkInboxRealtimeEvent<TItem>) => void) => () => void;
  /** Restart the realtime stream for all existing subscribers (e.g. after re-authentication). */
  readonly reconnect: () => void;
  readonly teardown: () => void;
  readonly push?: SdkPushSubscriptionController;
}

/** Options constructing {@linkcode createNotificationsClient}. */
export interface CreateNotificationsClientOptions {
  readonly baseUrl: string;
  readonly streamUrl?: string;
  readonly getAuthHeaders?: () => Promise<Record<string, string>> | Record<string, string>;
  readonly fetch?: typeof globalThis.fetch;
  readonly credentials?: RequestCredentials;
}

/** Low-level HTTP + Durable Streams SSE client for `plugins/notifications`. */
export interface NotificationsClient {
  readonly baseUrl: string;
  readonly streamUrl?: string;
  readonly request: <T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ) => Promise<T>;
  readonly openStream: (
    options: {
      readonly offset?: string;
      readonly onControlOffset: (offset: string) => void;
      readonly onData: (rawJson: string) => void | Promise<void>;
      readonly onUnauthorized: () => void;
      readonly onResyncRequired: () => void;
    },
    signal: AbortSignal,
  ) => Promise<void>;
}

/** Build the canonical leading-slash Durable Streams path for a recipient's inbox. */
export function buildRecipientInboxStreamPath(tenantKey: string, recipientKey: string): string {
  return `/notifications/inbox/${encodeURIComponent(tenantKey)}/${
    encodeURIComponent(recipientKey)
  }`;
}

/** Create a browser/server-portable notifications HTTP + fetch-SSE client. */
export function createNotificationsClient(
  options: CreateNotificationsClientOptions,
): NotificationsClient {
  const fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);
  const baseUrl = options.baseUrl.replace(/\/$/, '');
  const resolvedStreamUrl = options.streamUrl ?? `${baseUrl}/inbox/stream`;
  const credentials = options.credentials ?? 'include';
  const MAX_PENDING_FRAME_BYTES = 4 * 1024 * 1024;

  const getHeaders = async (): Promise<Record<string, string>> => {
    const auth = options.getAuthHeaders ? await options.getAuthHeaders() : {};
    return { 'content-type': 'application/json', ...auth };
  };

  return {
    baseUrl,
    streamUrl: resolvedStreamUrl,
    request: async <T>(
      method: 'GET' | 'POST' | 'PATCH',
      path: string,
      body?: unknown,
      signal?: AbortSignal,
    ): Promise<T> => {
      const headers = await getHeaders();
      const res = await fetchFn(`${baseUrl}${path}`, {
        method,
        headers,
        credentials,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal,
      });
      if (!res.ok) {
        const err = new Error(`Notifications API error (${res.status})`) as Error & {
          status?: number;
        };
        err.status = res.status;
        throw err;
      }
      return (await res.json()) as T;
    },

    openStream: async (streamOpts, signal) => {
      if (!resolvedStreamUrl) return;
      const headers = await getHeaders();
      delete headers['content-type'];
      headers['accept'] = 'text/event-stream';
      const url = new URL(resolvedStreamUrl, globalThis.location?.origin ?? baseUrl);
      // H1: Default fresh connections to `now` so stream history never replays over freshly listed
      // inbox state; resume from the last committed control offset on reconnect.
      url.searchParams.set('offset', streamOpts.offset ?? 'now');
      const res = await fetchFn(url.toString(), {
        method: 'GET',
        headers,
        credentials,
        signal,
      });
      if (res.status === 401 || res.status === 403) {
        streamOpts.onUnauthorized();
        return;
      }
      if (res.status === 410) {
        streamOpts.onResyncRequired();
        return;
      }
      if (!res.ok || !res.body) {
        throw new Error(`Stream connection failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = 'data';
      let dataLines: string[] = [];
      // S-B3: Buffer data frames and commit them ONLY when their committing `control` frame arrives!
      let pendingDataFrames: string[] = [];
      let pendingBytes = 0;

      try {
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > MAX_PENDING_FRAME_BYTES) {
            streamOpts.onResyncRequired();
            break;
          }
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (line === '') {
              if (dataLines.length > 0) {
                const payload = dataLines.join('\n');
                if (currentEvent === 'control') {
                  try {
                    const parsed = JSON.parse(payload) as { readonly streamNextOffset?: string };
                    if (typeof parsed.streamNextOffset === 'string') {
                      const committed = pendingDataFrames;
                      pendingDataFrames = [];
                      pendingBytes = 0;
                      for (const framePayload of committed) {
                        await streamOpts.onData(framePayload);
                      }
                      streamOpts.onControlOffset(parsed.streamNextOffset);
                    }
                  } catch {
                    // Ignore malformed control frame
                  }
                } else if (currentEvent === 'data') {
                  pendingBytes += payload.length;
                  if (pendingBytes > MAX_PENDING_FRAME_BYTES) {
                    pendingDataFrames = [];
                    pendingBytes = 0;
                    streamOpts.onResyncRequired();
                    return;
                  }
                  pendingDataFrames.push(payload);
                }
              }
              currentEvent = 'data';
              dataLines = [];
              continue;
            }
            if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}

/** Runtime-validate a raw wire inbox item against a contract, narrowing unknowns cleanly. */
export async function parseContractInboxItem<TContract extends AnyNotificationContract>(
  contract: TContract,
  raw: SdkInboxNotificationItemBase & { readonly payload: unknown },
): Promise<TypedInboxItem<TContract>> {
  const kindDef = findNotificationKind(contract, raw.kind);
  if (kindDef && (raw.contractVersion === undefined || raw.contractVersion === contract.version)) {
    const res = await kindDef.payload['~standard'].validate(raw.payload);
    if (!('issues' in res) || !res.issues || res.issues.length === 0) {
      return {
        ...raw,
        kind: kindDef.kind,
        payload: (res as { readonly value: unknown }).value,
      } as TypedInboxItem<TContract>;
    }
  }
  return {
    ...raw,
    kind: '__unknown__',
    rawKind: raw.kind,
    contractVersion: raw.contractVersion ?? 0,
    payload: raw.payload,
  } as TypedInboxItem<TContract>;
}

/** Options for {@linkcode createPluginInboxDataSource}. */
export interface CreatePluginInboxDataSourceOptions {
  /** Scope identifier for cross-tab `BroadcastChannel` isolation (tenant + recipient digest). */
  readonly broadcastScopeKey?: string;
  readonly push?: SdkPushSubscriptionController;
  readonly pollFallbackIntervalMs?: number;
  /**
   * Optional auth-refresh callback invoked when the realtime SSE stream receives `401`/`403`.
   * Return `true` after refreshing credentials to seamlessly restart the stream for all existing
   * subscribers; return `false` to pause until `reconnect()` is called.
   */
  readonly onAuthExpired?: () => Promise<boolean> | boolean;
}

/**
 * Create a contract-validated, structurally Fresh-UI-compatible {@linkcode PluginInboxDataSource}
 * backed by `plugins/notifications`.
 */
export function createPluginInboxDataSource<TContract extends AnyNotificationContract>(
  client: NotificationsClient,
  contract: TContract,
  options: CreatePluginInboxDataSourceOptions = {},
): PluginInboxDataSource<TypedInboxItem<TContract>> {
  const listeners = new Set<(event: SdkInboxRealtimeEvent<TypedInboxItem<TContract>>) => void>();
  let streamController: AbortController | null = null;
  let lastCommittedOffset: string | undefined;
  let channel: BroadcastChannel | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const pollIntervalMs = typeof options.pollFallbackIntervalMs === 'number' &&
      Number.isFinite(options.pollFallbackIntervalMs) &&
      options.pollFallbackIntervalMs > 0
    ? Math.trunc(options.pollFallbackIntervalMs)
    : undefined;

  const emit = (event: SdkInboxRealtimeEvent<TypedInboxItem<TContract>>) => {
    for (const listener of listeners) listener(event);
  };

  const stopPolling = () => {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startPolling = () => {
    if (pollIntervalMs === undefined || pollTimer !== null || listeners.size === 0) return;
    pollTimer = setInterval(() => {
      if (listeners.size === 0) {
        stopPolling();
        return;
      }
      emit({ type: 'resync.required' });
    }, pollIntervalMs);
  };

  const broadcastIdHint = (id: string) => {
    try {
      channel?.postMessage({ type: 'hint', id });
    } catch {
      // Ignore closed BroadcastChannel
    }
  };

  const startTransport = () => {
    if (streamController) return;
    streamController = new AbortController();
    const signal = streamController.signal;

    if (options.broadcastScopeKey && typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(`ns:notif:${options.broadcastScopeKey}`);
      channel.onmessage = () => {
        // ID-only invalidation hint triggers authoritative server resync without rebroadcast loops
        emit({ type: 'resync.required' });
      };
    }

    if (client.streamUrl) {
      void (async () => {
        let attempt = 0;
        let decodeQueue: Promise<void> = Promise.resolve();
        while (!signal.aborted) {
          try {
            await client.openStream(
              {
                offset: lastCommittedOffset,
                onControlOffset: (offset) => {
                  lastCommittedOffset = offset;
                  attempt = 0;
                  stopPolling();
                },
                onData: (rawJson) => {
                  stopPolling();
                  // Item 3: Serialize frame decoding in strict FIFO order so multi-frame
                  // control batches (e.g. upsert frame followed by delete+counts frame)
                  // never overtake each other!
                  const next = decodeQueue.then(async () => {
                    if (signal.aborted) return;
                    type RawWireItem = SdkInboxNotificationItemBase & {
                      readonly payload: unknown;
                    };
                    type WireEventEnvelope = {
                      readonly type?: string;
                      readonly notificationId?: string;
                      readonly item?: RawWireItem;
                      readonly counts?: SdkInboxCounts;
                    };
                    const dispatchEnvelope = async (
                      env: WireEventEnvelope,
                      operation?: string,
                      changeKey?: string,
                    ) => {
                      if (operation === 'delete') {
                        const removedId = env.notificationId ?? changeKey;
                        if (removedId) emit({ type: 'item.removed', id: removedId });
                        else emit({ type: 'resync.required' });
                        return;
                      }
                      if (env.item) {
                        const typed = await parseContractInboxItem(contract, env.item);
                        emit({ type: 'item.upserted', item: typed });
                      } else if (env.counts) {
                        emit({ type: 'counts.updated', counts: env.counts });
                      } else if (env.type === 'item.removed' && env.notificationId) {
                        emit({ type: 'item.removed', id: env.notificationId });
                      } else {
                        emit({ type: 'resync.required' });
                      }
                    };
                    try {
                      const parsed: unknown = JSON.parse(rawJson);
                      // Item 3: Decode canonical Durable Streams v1 batch arrays
                      // `[{ type, key, headers: { operation, ... }, value: { ... } }]`
                      if (Array.isArray(parsed)) {
                        if (parsed.length === 0) {
                          emit({ type: 'resync.required' });
                          return;
                        }
                        for (const entry of parsed) {
                          if (typeof entry !== 'object' || entry === null) {
                            emit({ type: 'resync.required' });
                            continue;
                          }
                          const change = entry as {
                            readonly key?: string;
                            readonly headers?: { readonly operation?: string };
                            readonly value?: WireEventEnvelope;
                          };
                          const op = change.headers?.operation;
                          if (op === 'delete') {
                            await dispatchEnvelope(change.value ?? {}, 'delete', change.key);
                          } else if (change.value && typeof change.value === 'object') {
                            await dispatchEnvelope(change.value, op, change.key);
                          } else {
                            emit({ type: 'resync.required' });
                          }
                        }
                        return;
                      }
                      if (typeof parsed === 'object' && parsed !== null) {
                        await dispatchEnvelope(parsed as WireEventEnvelope);
                        return;
                      }
                      emit({ type: 'resync.required' });
                    } catch {
                      emit({ type: 'resync.required' });
                    }
                  });
                  decodeQueue = next.catch(() => {});
                  return next;
                },
                onUnauthorized: () => {
                  // S-B3: Allow refreshing credentials and restarting the stream for existing
                  // subscribers without forcing them to re-subscribe, and close the channel to
                  // prevent duplicate BroadcastChannel handlers on restart.
                  stopPolling();
                  channel?.close();
                  channel = null;
                  streamController?.abort();
                  streamController = null;
                  if (options.onAuthExpired && listeners.size > 0) {
                    void Promise.resolve(options.onAuthExpired()).then((refreshed) => {
                      if (refreshed && listeners.size > 0 && !streamController) {
                        startTransport();
                      }
                    }).catch(() => {
                      // Stay paused until caller invokes reconnect()
                    });
                  }
                },
                onResyncRequired: () => {
                  lastCommittedOffset = undefined;
                  emit({ type: 'resync.required' });
                },
              },
              signal,
            );
            // Clean EOF/disconnect without throw still backs off to prevent hot reconnect spin
            if (!signal.aborted) {
              startPolling();
              attempt++;
              const delay = Math.min(30_000, 1_000 * Math.pow(2, Math.min(attempt, 5)));
              await new Promise<void>((resolve) => {
                const onAbort = () => {
                  clearTimeout(timer);
                  resolve();
                };
                const timer = setTimeout(() => {
                  signal.removeEventListener('abort', onAbort);
                  resolve();
                }, delay);
                signal.addEventListener('abort', onAbort, { once: true });
              });
            }
          } catch {
            if (signal.aborted) break;
            startPolling();
            attempt++;
            const delay = Math.min(30_000, 1_000 * Math.pow(2, Math.min(attempt, 5)));
            await new Promise<void>((resolve) => {
              const onAbort = () => {
                clearTimeout(timer);
                resolve();
              };
              const timer = setTimeout(() => {
                signal.removeEventListener('abort', onAbort);
                resolve();
              }, delay);
              signal.addEventListener('abort', onAbort, { once: true });
            });
          }
        }
      })();
    } else {
      startPolling();
    }
  };

  const teardown = () => {
    stopPolling();
    streamController?.abort();
    streamController = null;
    channel?.close();
    channel = null;
    lastCommittedOffset = undefined;
    listeners.clear();
  };

  return {
    list: async (query) => {
      const qs = new URLSearchParams();
      qs.set('tab', query.tab);
      if (query.cursor) qs.set('cursor', query.cursor);
      if (query.limit) qs.set('limit', String(query.limit));
      if (query.includeCounts) qs.set('includeCounts', 'true');
      const page = await client.request<
        SdkInboxPage<SdkInboxNotificationItemBase & { readonly payload: unknown }>
      >('GET', `/inbox?${qs.toString()}`);
      const items = await Promise.all(
        page.items.map((item) => parseContractInboxItem(contract, item)),
      );
      return {
        items,
        nextCursor: page.nextCursor ?? null,
        ...(page.counts ? { counts: page.counts } : {}),
      };
    },

    getCounts: () => client.request<SdkInboxCounts>('GET', '/inbox/counts'),

    markSeen: async (ids) => {
      await client.request('POST', '/inbox/seen', { ids });
      if (ids[0]) broadcastIdHint(ids[0]);
    },

    markRead: async (ids) => {
      await client.request('POST', '/inbox/read', { ids });
      if (ids[0]) broadcastIdHint(ids[0]);
    },

    markUnread: async (ids) => {
      await client.request('POST', '/inbox/unread', { ids });
      if (ids[0]) broadcastIdHint(ids[0]);
    },

    markAllRead: async () => {
      await client.request('POST', '/inbox/read-all', {});
      broadcastIdHint('*');
    },

    archive: async (ids) => {
      await client.request('POST', '/inbox/archive', { ids });
      if (ids[0]) broadcastIdHint(ids[0]);
    },

    unarchive: async (ids) => {
      await client.request('POST', '/inbox/unarchive', { ids });
      if (ids[0]) broadcastIdHint(ids[0]);
    },

    snooze: async (id, snoozedUntilIso) => {
      const res = await client.request<{
        readonly item: SdkInboxNotificationItemBase & { readonly payload: unknown };
      }>('POST', '/inbox/snooze', { id, snoozedUntil: snoozedUntilIso });
      broadcastIdHint(id);
      return await parseContractInboxItem(contract, res.item);
    },

    unsnooze: async (id) => {
      const res = await client.request<{
        readonly item: SdkInboxNotificationItemBase & { readonly payload: unknown };
      }>('POST', '/inbox/unsnooze', { id });
      broadcastIdHint(id);
      return await parseContractInboxItem(contract, res.item);
    },

    invokeAction: async (id, actionId, input, actionIdempotencyKey) => {
      const res = await client.request<{
        readonly item: SdkInboxNotificationItemBase & { readonly payload: unknown };
      }>('POST', '/inbox/actions', {
        notificationId: id,
        actionId,
        actionIdempotencyKey: actionIdempotencyKey ?? `${id}:${actionId}:${crypto.randomUUID()}`,
        input,
      });
      broadcastIdHint(id);
      return await parseContractInboxItem(contract, res.item);
    },

    getPreferences: () => client.request<SdkInboxPreferencesDocument>('GET', '/preferences'),

    updatePreferences: (patch) =>
      client.request<SdkInboxPreferencesDocument>('PATCH', '/preferences', patch),

    subscribe: (listener) => {
      listeners.add(listener);
      startTransport();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          streamController?.abort();
          streamController = null;
          channel?.close();
          channel = null;
        }
      };
    },

    reconnect: () => {
      if (listeners.size === 0) return;
      channel?.close();
      channel = null;
      streamController?.abort();
      streamController = null;
      startTransport();
    },

    teardown,
    ...(options.push ? { push: options.push } : {}),
  };
}

/** SDK client descriptor contributed by `@netscript/plugin-notifications`. */
export interface NotificationsSdkClientContribution {
  readonly id: string;
  readonly createClient: (options: CreateNotificationsClientOptions) => NotificationsClient;
}

/** Factory referenced by `@netscript/plugin-notifications`'s `.withSdkClients(...)` manifest contribution. */
export function createNotificationsSdkClientContribution(): NotificationsSdkClientContribution {
  return {
    id: '@netscript/plugin-notifications:client',
    createClient: createNotificationsClient,
  };
}
