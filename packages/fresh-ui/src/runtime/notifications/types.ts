/** Wire inbox action DTO. */
export interface InboxNotificationAction {
  readonly id: string;
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'destructive';
  readonly confirm?: boolean;
  readonly state: 'idle' | 'pending' | 'completed' | 'failed' | 'conflict';
  readonly resultSummary?: string;
}

/** Base inbox item DTO. */
export interface InboxNotificationItem {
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
  readonly expiresAt?: string | null;
  readonly payload?: unknown;
  readonly seenAt?: string | null;
  readonly readAt?: string | null;
  readonly archivedAt?: string | null;
  readonly snoozedUntil?: string | null;
  readonly deliveredChannels?: readonly ('in_app' | 'push' | 'email' | 'sms')[];
  readonly actions?: readonly InboxNotificationAction[];
}

/** Per-tab inbox counts DTO. */
export interface InboxCounts {
  readonly all: number;
  readonly unread: number;
  readonly snoozed: number;
  readonly archived: number;
}

/** Paginated inbox response DTO. */
export interface InboxPage<TItem extends InboxNotificationItem = InboxNotificationItem> {
  readonly items: readonly TItem[];
  readonly nextCursor?: string | null;
  readonly counts?: InboxCounts;
}

/** Realtime event emitted by `dataSource.subscribe()`. */
export type InboxRealtimeEvent<TItem extends InboxNotificationItem = InboxNotificationItem> =
  | { readonly type: 'item.upserted'; readonly item: TItem }
  | { readonly type: 'item.removed'; readonly id: string }
  | { readonly type: 'counts.updated'; readonly counts: InboxCounts }
  | { readonly type: 'resync.required' };

/** Quiet-hours preferences DTO (browser-safe ISO strings). */
export interface InboxQuietHoursConfig {
  readonly enabled: boolean;
  readonly timeZone: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly daysOfWeek: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7)[];
}

/** Preferences document DTO (browser-safe ISO strings). */
export interface InboxPreferencesDocument {
  readonly schemaVersion: 1;
  readonly version: number;
  readonly locale?: string;
  readonly globalMuted: boolean;
  readonly channels: Readonly<Record<'in_app' | 'push', boolean>>;
  readonly categories: Readonly<Record<string, Readonly<Record<'in_app' | 'push', boolean>>>>;
  readonly quietHours?: InboxQuietHoursConfig;
  readonly updatedAt: string;
}

/** Preferences patch DTO. */
export type InboxPreferencesPatch =
  & Partial<
    Pick<
      InboxPreferencesDocument,
      'locale' | 'globalMuted' | 'channels' | 'categories' | 'quietHours'
    >
  >
  & { readonly expectedVersion?: number };

/** Push permission states surfaced to `PushPermissionBanner`. */
export type PushPermissionState =
  | 'unsupported'
  | 'in_app_browser'
  | 'install_required'
  | 'prompt'
  | 'denied'
  | 'reactivate_required'
  | 'subscribed';

/** Enrolled push device summary surfaced to `PushDeviceList`. */
export interface PushDeviceSummary {
  readonly bindingId: string;
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly platform: string;
  readonly isCurrentDevice: boolean;
  readonly status?: 'active' | 'revoked' | 'stale';
  readonly lastActiveAt?: string | null;
}

/** Browser push subscription controller structurally compatible with Fresh UI. */
export interface PushSubscriptionController {
  readonly state: PushPermissionState;
  readonly devices: readonly PushDeviceSummary[];
  readonly subscribe: () => Promise<PushPermissionState>;
  /** Server-side binding revocation only (never calls browser pushSubscription.unsubscribe()). */
  readonly revokeBinding: (bindingId: string) => Promise<void>;
  /** Explicit user-initiated device-wide browser disconnect (revokes bindings then unsubscribes browser). */
  readonly disconnectThisBrowser: () => Promise<void>;
  readonly sendTest: (
    bindingId: string,
  ) => Promise<{ readonly ok: boolean; readonly message?: string }>;
  readonly refreshDevices: () => Promise<readonly PushDeviceSummary[]>;
}

/** Structural data source compatible with `@netscript/fresh-ui/interactive`. */
export interface NotificationInboxDataSource<
  TItem extends InboxNotificationItem = InboxNotificationItem,
> {
  readonly list: (query: {
    readonly tab: string;
    readonly cursor?: string | null;
    readonly limit?: number;
    readonly includeCounts?: boolean;
  }) => Promise<InboxPage<TItem>>;
  readonly getCounts: () => Promise<InboxCounts>;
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
  readonly getPreferences: () => Promise<InboxPreferencesDocument>;
  readonly updatePreferences: (
    patch: InboxPreferencesPatch,
  ) => Promise<InboxPreferencesDocument>;
  readonly subscribe: (listener: (event: InboxRealtimeEvent<TItem>) => void) => () => void;
  /** Restart the realtime stream for all existing subscribers (e.g. after re-authentication). */
  readonly reconnect: () => void;
  readonly teardown: () => void;
  readonly push?: PushSubscriptionController;
}

/** Built-in server filters. */
export type InboxTab = keyof InboxCounts;
/** The standalone surface never reads a push controller. */
export type InboxMode = 'standalone' | 'connected';
/** Enrollment presentation distinguishes pre-permission and recoverable failures. */
export type PushEnrollmentState =
  | 'default'
  | 'prompt-pre-permission'
  | 'granted-unsubscribed'
  | 'subscribed'
  | 'denied'
  | 'unsupported'
  | 'ios-a2hs-required'
  | 'in-app-browser'
  | 'cap-reached'
  | 'subscription-error';
