---
rfc: 0000
title: First-Class Notifications, Full-Spectrum Push Delivery & Composable In-App Inbox
status: Draft (v3 — Pass-1 & Pass-2 Reviews Addressed)
authors: ["@rickylabs", "Neon (Draft Author)", "Fable 5.2 (Pass-1 Review)", "Astra 6.3 (Pass-2 Review)"]
created: 2026-12-13
tracking-issue: https://github.com/rickylabs/netscript/issues/2890
target-milestone: Durable Background Work
supersedes: "Issue #2398 (Push delivery primitive (FCM HTTP v1) for worker jobs)"
---

# First-Class Notifications, Full-Spectrum Push Delivery & Composable In-App Inbox

## Summary

This RFC introduces a first-class, provider-neutral **Notifications, Push Delivery, and Composable In-App Inbox** capability for NetScript, following Architecture Doctrine Law 1 (`R-PLUGIN-THIN`), Law 2 (`R-PLUGIN-SEAM`), and Corollary `R-PLUGIN-PARITY` (`docs/architecture/doctrine/11-plugin-thinness-and-base-seams.md`). It unifies four interlocking layers under one end-to-end type-safe contract:

1. **`@netscript/plugin-notifications-core`** *(Archetype 2 — Integration Core)*: browser-only notification kind/contract definitions (`./contract` — zero server imports) paired with server-only channel projections, typed action handlers, and gateway composition (`./server`), dual recipient authorization (**authenticated principals** and **account-free capability-bound grants**) plus **topics**, normalized push endpoints vs generation-bound owner bindings, immutable-deadline `Temporal` quiet/staffed-hours clamping, lease-fenced transactional outbox & delivery intent state machines, backend-agnostic Store Ports (shipping `InMemory` and `@netscript/kv` adapters with portable versioned DTOs in Phase 1, and multi-dialect Drizzle v1 `RFC 0019` spaces wave-gated on `defineDbSpace`), per-recipient `@netscript/plugin-streams-core` (`RFC 0009`) SSE fan-out using canonical Durable Streams offsets, `@netscript/config` secret references, redacted `@netscript/telemetry` instrumentation, and a `./testing` conformance kit including the RFC 8291 Appendix A exact-byte vector suite.
2. **Thin, pure-Deno Push Provider Adapters** *(Archetype 2 — pure WebCrypto `crypto.subtle` + hardened `fetch`, zero third-party cloud lock-in, zero Node-only runtime bloat)*: Phase 1 ships **`@netscript/push-webpush`** (sovereign W3C Web Push RFC 8030/8291/8292 + Declarative Web Push `web_push: 8030`, zero production npm deps) and **`@netscript/push-fcm`** (FCM HTTP v1 RS256 service-account JWT → cached OAuth2 token supporting both `token` and `fid` targets, superseding `#2398`). A non-bivariant existential `registerPushProvider` registry accommodates Phase 2 adapters (**`@netscript/push-apns`**, **`@netscript/push-unifiedpush`**, and optional **`@netscript/push-mqtt`** / **`@netscript/push-appwrite`** bridges) and third-party adapters with zero breaking changes.
3. **`plugins/notifications`** *(Archetype 5 — Thin Delivery Plugin)*: `netscript plugin install notifications`, adapter selection & composition root over `@netscript/plugin/service` + `withBackgroundProcessor`, closed oRPC v1 contract & SDK client contribution (`RFC 0001`, `0012`, `0013`), `netscript plugin doctor` diagnostics, read-only DevTools panels (`RFC 0005`), and an authorized interactive MCP App inspector (`RFC 0010`, `0014`).
4. **Full-Spectrum Fresh UI (`L0`–`L4`) Composable In-App Inbox**: transport-independent, composable Inbox primitives and drop-in `<NotificationInbox />` block inspired by **Novu `<Inbox>`** and **shadcn/ui inbox templates (MIT)**, styled across all 24 `@netscript/fresh-ui-themes` presets (Light + Dark, Desktop + Mobile) via existing DTCG 2025.10 `--ns-*` semantic roles (plus minimal measured component tokens only where reusable) with visual/pattern cues from **AlignUI (MIT code/patterns only)**. The Inbox works standalone with zero push configured **and** binds with runtime-validated compile-time type safety to push-delivered notifications and device opt-in/revocation when paired with `plugins/notifications`.

---

## Motivation

Under NetScript Doctrine Law 1 (`R-PLUGIN-THIN`), a capability earns a core `@netscript/*` package once its consumers exceed one plugin — and three active NetScript adopters on `0.0.11` (spanning worker, auth, stream, and Fresh UI plugins) converge on the same missing foundation:

1. **Mobile Worker Push (`#2398` / Atelier Cockpit `#828`):** Requires durable worker-driven **FCM HTTP v1** delivery (RS256 service-account JWT exchanged for a cached OAuth2 access token, data-only and notification messages, Android `ttl` / `collapse_key` / `channel_id`, APNs expiration parity, and `UNREGISTERED` dead-token retirement). Adopters currently maintain temporary local FCM adapters waiting for an upstream NetScript seam.
2. **Sovereign Operational & Account-Free Web Push (Garage Booking staff & customer push):** Requires zero-Firebase W3C Web Push across Chrome, Firefox, Edge, and Safari/iOS Home Screen PWAs under two distinct authorization models:
   - **Authenticated staff targets:** principal/tenant/session-bound, zero-PII lock-screen envelopes, strict **staffed-hours `TTL` cutoff** (so offline devices do not wake after closing time), actor exclusion, visible-surface suppression, and single-device revocation.
   - **Account-free capability-bound customer targets:** bound to a revocable signed booking capability grant with no user account, requiring per-grant revocation without disrupting sibling grants or other tenants sharing the same browser endpoint.
3. **Multi-Tenant SaaS In-App Notification Inbox (Ledgerline & general NetScript web apps):** Requires a production-grade In-App Notification Inbox (bell + unread badge, *All / Unread / Snoozed / Archived* + custom typed tabs, snooze presets & custom date/time picker, typed primary/secondary actions, bulk mark-all-read, per-topic × per-channel preferences, quiet hours, and live SSE sync) that works immediately **without** configuring any push relay, while unifying in-app feed items and push alerts under one typed contract when push is enabled.

### Verified Field Constraints Driving This Design

Controlled field testing on Deno `2.9.8` and NetScript `0.0.11` surfaced five hard technical constraints solved by construction:

1. **`npm:web-push@4.0.0` breaks Deno least-privilege sandboxing and `Temporal` clock injection:**
   - Transitive `https-proxy-agent@9.1.0` → `debug@4.4.3` enumerates `Object.keys(process.env)` and throws `NotCapable` under any scoped `--allow-env=<allowlist>` flag; `vapid-helper.js` enforces ambient `new Date()` checks (failing future `Temporal.Instant` DST fixtures) and treats `expiration === 0` as falsy; transitive `http_ece@1.2.1` logs secrets when `ECE_KEYLOG` is set; raw `web-push` accepts malformed 17-byte `auth` secrets.
   - `jsr:@negrel/webpush@0.5.0` reuses its ephemeral ECDH key pair across messages on a shared `ApplicationServer` instance (violating RFC 8291 §3.1) and uses ambient clocks and global `fetch` following redirects.
   - **Solution:** Pure Deno WebCrypto (`crypto.subtle`) + hardened `fetch` with **zero production npm dependencies**, strict input & trial-ECDH curve validation, injected `Temporal.Instant` clocks, and byte-for-byte verification against RFC 8291 Appendix A (exact 144-byte wire body, SHA-256 `f976e174457c5111a0b05234e648bc012cb1e2b37949afce4d7b1e84752953c7`).
2. **Background WebSockets/MQTT cannot wake closed Web tabs or iOS PWAs, and silent SW discard is prohibited:**
   - Browsers suspend/terminate background sockets on closed tabs and locked iOS Home Screen PWAs; W3C Web Push is the sole standards-based background web wake channel, and direct VAPID requires zero Firebase/GCP or Apple Developer accounts.
   - Apple/WebKit requires every Service Worker `push` event to promptly call `showNotification()` or use **Declarative Web Push** (`web_push: 8030`); silently discarding late pushes risks subscription revocation. Enforcement MUST occur server-side by clamping RFC 8030 `TTL` from the immutable deadline and active window immediately before every attempt and suppressing when `ttlSeconds <= 0`.
3. **BaaS messaging layers (e.g. Appwrite `2.8.0`) are account-only and omit Web Push `TTL`:**
   - Appwrite `2.8.0` requires existing users for push targets (`404 user_not_found`), enforces project-wide unique identifiers (`409`), omits `message.webpush.headers.TTL` (4-week FCM default), serves stale `Users.getTarget` cache reads after async session deletion, and keeps expired sessions in `Users.listSessions`. NetScript's core store and push ports remain BaaS-independent; Appwrite Messaging is an optional Phase 2 bridge (`@netscript/push-appwrite`).
4. **Polyglot subprocess workers are the wrong boundary for push cryptography:**
   - Subprocess spawning bypasses Deno's fine-grained `--allow-net` / `--allow-env` sandbox for primitives Deno's Rust WebCrypto executes natively in-process.
5. **Push without a transport-independent In-App Inbox leaves half the problem unsolved:**
   - Decoupling Fresh UI L0–L4 state and primitives from push delivery — while sharing browser-safe `defineNotificationContract` schemas — gives every app a day-one Inbox that seamlessly upgrades to push-connected end-to-end typing.

---

## Guide-Level Explanation

### 1. Define a Browser-Safe Contract (`./contract`) & Server-Only Projections (`./server`)

Browser-safe schemas live under `@netscript/plugin-notifications-core/contract` (zero server imports, enforced by browser dependency-graph tests). Server projections, action handlers, and the gateway live under `@netscript/plugin-notifications-core/server`.

```ts
// contracts/notifications.ts (browser-safe; safe for Fresh islands)
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core/contract';
import { z } from 'zod';

const bookingReadyKind = defineNotificationKind({
  kind: 'booking.ready_for_pickup',
  category: 'bookings',
  severity: 'info',
  payload: z.object({
    bookingId: z.string(),
    vehicleLabel: z.string(),
    bayNumber: z.string().optional(),
  }),
  actions: {
    confirm_pickup: {
      label: 'Confirm pickup',
      style: 'primary',
      input: z.object({ etaMinutes: z.number().int().min(5).max(240).optional() }),
    },
    reschedule: {
      label: 'Reschedule',
      style: 'secondary',
    },
  },
});

export const appNotifications = defineNotificationContract({
  version: 1,
  categories: {
    bookings: { label: 'Bookings', defaultChannels: ['in_app', 'push'] },
  },
  kinds: [bookingReadyKind] as const,
});
```

```ts
// server/notifications.ts (server-only)
import {
  createNotificationGateway,
  defineNotificationActionHandlers,
  defineNotificationProjections,
} from '@netscript/plugin-notifications-core/server';
import { appNotifications } from '../contracts/notifications.ts';

export const appProjections = defineNotificationProjections(appNotifications, {
  'booking.ready_for_pickup': {
    inApp: (payload) => ({
      title: 'Vehicle ready for pickup',
      body: `${payload.vehicleLabel} is ready${payload.bayNumber ? ` in bay ${payload.bayNumber}` : ''}.`,
      href: `/bookings/${payload.bookingId}`,
    }),
    push: (_payload, ctx) => ({
      mode: 'declarative',
      title: 'Update available',
      body: 'Open the app to view your latest update.',
      navigate: `/app/inbox?lang=${encodeURIComponent(ctx.locale)}`,
      tag: 'booking-update',
      lang: ctx.locale,
    }),
  },
});

export const appActionHandlers = defineNotificationActionHandlers(appNotifications, {
  'booking.ready_for_pickup': {
    confirm_pickup: async (ctx) => {
      // Both ctx.payload.bookingId (string) and ctx.input.etaMinutes (number | undefined) are strictly typed
      await recordPickupConfirmation(ctx.payload.bookingId, ctx.input.etaMinutes, ctx.actionIdempotencyKey);
      return { summary: 'Pickup confirmed' };
    },
    reschedule: async (ctx) => {
      // Actions without input resolve ctx.input to `undefined`
      return { summary: `Reschedule opened for ${ctx.payload.bookingId}` };
    },
  },
});

export const gateway = createNotificationGateway({
  contract: appNotifications,
  projections: appProjections,
  actionHandlers: appActionHandlers,
  stores,
  providers,
  clock,
  appOrigin: 'https://app.example.com',
});
```

### 2. Send Notifications (Recipient-Scoped Idempotency & Immutable Deadlines)

```ts
await gateway.send({
  kind: 'booking.ready_for_pickup',
  idempotencyKey: `ready:${bookingId}:${staffUserId}:v1`,
  locale: 'en-CH',
  recipient: {
    type: 'principal',
    tenantKey: garageId,
    principalId: staffUserId,
    excludeActorId: actingUserId,
  },
  channels: ['in_app', 'push'],
  payload: { bookingId, vehicleLabel: 'VW Golf', bayNumber: 'B3' },
  delivery: {
    // Converted to immutable `expiresAt` at acceptance; never renewed on retry
    ttl: Temporal.Duration.from({ hours: 2 }),
    urgency: 'high',
    respectQuietHours: true,
    respectTenantSchedule: true,
  },
});
```

### 3. Install & Verify the Plugin

```bash
netscript plugin install notifications --adapters webpush,fcm
netscript plugin doctor
netscript ui:add notification-inbox
```

*(Note: `netscript plugin install` is the canonical CLI command in `packages/cli/src/public/features/plugins/plugins-group.ts`.)*

### 4. Composable In-App Inbox — Standalone OR Push-Connected (Fresh Island-Safe)

Props crossing Fresh's server → island boundary are strictly JSON-serializable; contract-bound typing uses `useTypedNotificationInbox(contract, dataSource)` (no JSX ancestor type inference magic):

```tsx
// islands/StaffNotificationsIsland.tsx
import { useMemo } from 'preact/hooks';
import {
  NotificationBell,
  NotificationFeed,
  NotificationPopover,
  NotificationPreferences,
  NotificationTabs,
  PushPermissionBanner,
} from '@/components/ui/notification-inbox.tsx';
import {
  createNotificationsClient,
  createPluginInboxDataSource,
  useTypedNotificationInbox,
} from '@netscript/plugin-notifications-core/sdk';
import { appNotifications } from '@/contracts/notifications.ts';

export interface StaffNotificationsIslandProps {
  readonly apiBaseUrl: string;
  readonly streamUrl: string;
  readonly vapidPublicKey: string;
  readonly swUrl: string;
  readonly swScope: string;
}

export default function StaffNotificationsIsland(props: StaffNotificationsIslandProps) {
  const dataSource = useMemo(() => {
    const client = createNotificationsClient({
      baseUrl: props.apiBaseUrl,
      streamUrl: props.streamUrl,
    });
    return createPluginInboxDataSource(client, appNotifications, {
      push: {
        vapidPublicKey: props.vapidPublicKey,
        serviceWorkerUrl: props.swUrl,
        serviceWorkerScope: props.swScope,
      },
    });
  }, [props.apiBaseUrl, props.streamUrl, props.vapidPublicKey, props.swUrl, props.swScope]);

  const inbox = useTypedNotificationInbox(appNotifications, dataSource);

  return (
    <NotificationPopover trigger={<NotificationBell count={inbox.counts.value.unread} />}>
      <PushPermissionBanner controller={inbox.push} />
      <NotificationTabs controller={inbox} />
      <NotificationFeed
        controller={inbox}
        renderItem={(item) => {
          // Strictly narrowed: 'booking.ready_for_pickup' | '__unknown__'
          if (item.kind === 'booking.ready_for_pickup') {
            return (
              <BookingPickupCard
                item={item}
                onConfirm={(etaMinutes) =>
                  inbox.invokeTypedAction(item.id, 'booking.ready_for_pickup', 'confirm_pickup', {
                    etaMinutes,
                  })}
              />
            );
          }
          return undefined;
        }}
      />
      <NotificationPreferences controller={inbox.preferences} />
    </NotificationPopover>
  );
}
```

---

## Reference-Level Explanation

### 4.1 Package & Plugin Topology, Archetypes & Doctrine Compliance

Single-direction dependency law: `@netscript/plugin` → `@netscript/plugin-notifications-core` → `@netscript/push-*` → `plugins/notifications`. All new packages satisfy `isolatedDeclarations: true` (zero `--allow-slow-types` carve-outs), `F-5` (`<= 20` exports per `mod.ts`), `10-codebase-verdict-and-handoff.md` 1:1 disk-to-table parity, and `R-PLUGIN-PARITY`:

| Path | Package | Archetype | Phase | Responsibility |
| --- | --- | :---: | :---: | --- |
| `packages/plugin-notifications-core` | `@netscript/plugin-notifications-core` | **2** | **1** | Browser-only `./contract`, server-only `./server`, domain/ports subpaths, `@netscript/kv` store (`./kv`), closed oRPC v1 contract (`./contracts/v1`), browser SDK (`./sdk`), DevTools builders (`./devtools`), telemetry, `./testing` conformance kit. Zero provider SDK deps; zero `@netscript/fresh-ui` imports. |
| `packages/push-webpush` | `@netscript/push-webpush` | **2** | **1** | Pure-Deno WebCrypto W3C Web Push adapter (`RFC 8030` / `8291` / `8292` + Declarative `web_push: 8030`). Zero production npm deps. |
| `packages/push-fcm` | `@netscript/push-fcm` | **2** | **1** | Pure-Deno WebCrypto FCM HTTP v1 adapter (`token` + `fid`, RS256 OAuth2, Android/WebPush/APNs expiry parity, `errorCode`-first classification). Supersedes `#2398`. |
| `plugins/notifications` | `@netscript/plugin-notifications` | **5** | **1** | Thin delivery shell: `definePlugin` (`withService`, `withBackgroundProcessor`, `withContractVersions`, `withSdkClients`, `withStreamTopics`, `withRuntimeConfigTopics`, `withFrontend`), `createPluginService`, scaffolder + scoped SW starter, `plugin doctor`, `verify-plugin.ts`, `scaffold.runtime` E2E case. |
| `packages/fresh-ui` | `@netscript/fresh-ui` | **4** | **1** | L0 signal state machines (`./interactive`, transport-agnostic), L1 strictly headless primitives & `contracts.json`, L2 DTCG `tokens/v2/`, L3 open-code `registry:component` & island compositions, L4 `<NotificationInbox />` `registry:block` & A2UI/MCP catalog entries. |
| `packages/fresh-ui-themes` | `@netscript/fresh-ui-themes` | **1** | **1** | Rebuilt DTCG preset CSS & token catalog across all **24** presets (Light + Dark). |
| `packages/devtools-core` | `@netscript/devtools-core` | **1** | **1** | Host-coordinated addition of `notifications.console/v1` zone & bounded `NotificationsConsoleData` (with coordinated updates to exhaustive host renderers + old-host negotiation tests). |
| `packages/plugin-notifications-core/database/*` | Drizzle v1 SQL Spaces | **2** | **Wave-gated (RFC 0019)** | Per-dialect `{postgres,mysql,mssql,sqlite}` spaces (`pgSchema('ns_notifications')`, portable indexes, engine-specific `claimDueSnoozes`, `SystemDbCapability`). |
| `packages/push-apns`, `push-unifiedpush`, `push-mqtt`, `push-appwrite` | Phase 2 Adapters | **2** | **2** | Plug into the open `registerPushProvider` registry with zero breaking changes. |

#### Locked Phase 1 Policy Decisions

- **Cross-tab SSE (Q1):** Per-tab SSE inside `dataSource.subscribe()` in Phase 1 (deferred Web Locks leader election to Phase 2 without API change), enforcing:
  1. One shared subscription per authenticated data-source instance within a tab.
  2. `BroadcastChannel` named `ns:notif:${installId}:${encodedTenantKey}:${recipientKey}` sending **notification IDs only** (deduplicated, zero rebroadcast loops, closed immediately on sign-out/principal change alongside stream, timers, pending requests, and cached private items).
  3. Authoritative server reconciliation after reconnects, visibility changes, or expired offsets.
  4. HTTP/2 multiplexing requirement documented + automatic jittered polling fallback on HTTP/1.1 or `429`/`503` reader capacity limits + deployment sizing note for `RFC 0009` proxy `maxActiveReaders` (default 1,000 across `tabs × devices`).
- **Default Binding Caps (Q2 — configurable canary defaults):**
  - **Capability grant:** max `5` active bindings per `(tenantKey, capabilityScope, grantId)`.
  - **Principal:** max `20` active bindings per `(tenantKey, principalId)`.
  - **Semantics:** Identical re-registration is an idempotent refresh (0 additional slots); expired/revoked/retired bindings do not consume slots after authoritative validation; replacement subscriptions swap atomically without double-charging; session renewal on the same `deviceId` updates the existing binding rather than consuming a second slot; cap enforcement is transactional inside `registerEndpointAndBinding`; exceeding the cap returns structured `TARGET_CAP_EXCEEDED` with device-management recovery (silent eviction is disabled); independent per-tenant registration & delivery quotas apply.
- **Capability Inbox Scope:** Push-only in Phase 1 (principals get full In-App Inbox + SSE stream).
- **Preferences Versioning:** `schemaVersion: 1`; no premature `digestFrequency` no-op field (tracked in `#2894`).

---

### 4.2 Core Package: `@netscript/plugin-notifications-core`

#### 4.2.1 Subpath Export Map (Browser vs Server Split & `F-5 <= 20` Per Entrypoint)

```json
{
  "exports": {
    ".": "./mod.ts",
    "./contract": "./src/contract/mod.ts",
    "./server": "./src/server/mod.ts",
    "./domain/delivery": "./src/domain/delivery/mod.ts",
    "./domain/target": "./src/domain/target/mod.ts",
    "./ports/stores": "./src/ports/stores/mod.ts",
    "./ports/providers": "./src/ports/providers/mod.ts",
    "./ports/security": "./src/ports/security/mod.ts",
    "./contracts/v1": "./src/contracts/v1/mod.ts",
    "./kv": "./src/adapters/kv/mod.ts",
    "./sdk": "./src/sdk/mod.ts",
    "./devtools": "./src/devtools/mod.ts",
    "./testing": "./src/testing/mod.ts"
  }
}
```

- **`./contract` and `./sdk` are strictly browser-safe:** zero imports of `Deno.*`, `@netscript/kv`, `@netscript/telemetry`, `@orpc/server`, or `./server` (verified by a workspace browser-graph & import-side-effect test).

#### 4.2.2 Locked Contract, Projection, Action-Handler & Gateway Generics (Deno 2.9.8 / TS 6.0.3 Verified)

Uses canonical `StandardSchemaV1` from `jsr:@standard-schema/spec@1.1.0`. All payload and action input schemas are constrained at compile time to JSON-round-trippable values with identical input/output types (rejecting `z.date()`, transforming schemas, duplicate kind names, reserved `'__unknown__'`, non-positive/non-integer `version`, and invalid category keys at both compile time and runtime):

```ts
import type { StandardSchemaV1 } from '@standard-schema/spec';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue | undefined };
export type JsonObject = { readonly [key: string]: JsonValue | undefined };

export type NotificationChannel = 'in_app' | 'push';
export type NotificationSeverity = 'info' | 'success' | 'warning' | 'urgent';
export type ReservedKindName = '__unknown__';

export type JsonRoundTripSchema<T extends JsonValue = JsonValue> = StandardSchemaV1<T, T>;

export type AnyNotificationActionDef = {
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'destructive';
  readonly confirm?: boolean;
  readonly input?: StandardSchemaV1<unknown, unknown>;
};

export type NotificationActionsMap = Readonly<Record<string, AnyNotificationActionDef>>;

/** Rejects non-JSON and transforming action input schemas at compile time. */
export type ValidateActionsMap<TActions extends NotificationActionsMap> = {
  readonly [K in keyof TActions]: TActions[K] extends {
    readonly input: StandardSchemaV1<infer TI, infer TO>;
  }
    ? [TI] extends [JsonValue]
      ? [TO] extends [TI]
        ? [TI] extends [TO]
          ? TActions[K]
          : never
        : never
      : never
    : TActions[K];
};

export interface NotificationKindDef<
  TKind extends string = string,
  TCategory extends string = string,
  TPayload extends JsonObject = JsonObject,
  TActions extends NotificationActionsMap = Readonly<Record<never, never>>,
> {
  readonly kind: TKind;
  readonly category: TCategory;
  readonly severity: NotificationSeverity;
  readonly payload: JsonRoundTripSchema<TPayload>;
  readonly actions?: TActions;
}

export function defineNotificationKind<
  const TKind extends string,
  const TCategory extends string,
  TPayload extends JsonObject,
  const TActions extends NotificationActionsMap = Readonly<Record<never, never>>,
>(def: {
  readonly kind: TKind extends ReservedKindName ? never : TKind;
  readonly category: TCategory;
  readonly severity: NotificationSeverity;
  readonly payload: JsonRoundTripSchema<TPayload>;
  readonly actions?: ValidateActionsMap<TActions>;
}): NotificationKindDef<TKind, TCategory, TPayload, TActions>;

export interface NotificationCategoryDef {
  readonly label: string;
  readonly description?: string;
  readonly defaultChannels: readonly NotificationChannel[];
}

export interface NotificationContract<
  TCategories extends Readonly<Record<string, NotificationCategoryDef>> = Readonly<
    Record<string, NotificationCategoryDef>
  >,
  TKinds extends readonly NotificationKindDef<string, keyof TCategories & string, JsonObject, NotificationActionsMap>[] =
    readonly NotificationKindDef<string, keyof TCategories & string, JsonObject, NotificationActionsMap>[],
> {
  /** Positive integer version stamped onto persisted items & validated at runtime. */
  readonly version: number;
  readonly categories: TCategories;
  readonly kinds: TKinds;
}

export function defineNotificationContract<
  const TCategories extends Readonly<Record<string, NotificationCategoryDef>>,
  const TKinds extends readonly NotificationKindDef<
    string,
    keyof TCategories & string,
    JsonObject,
    NotificationActionsMap
  >[],
>(def: NotificationContract<TCategories, TKinds>): NotificationContract<TCategories, TKinds>;
// Runtime validation inside defineNotificationContract:
// 1. Number.isSafeInteger(def.version) && def.version >= 1
// 2. Rejects duplicate kind names and reserved '__unknown__'
// 3. Rejects any kind whose category is not a key of def.categories

// Mapped helper types driving projections, action handlers, gateway.send, and typed UI hooks:
export type KindNameOf<TContract extends NotificationContract> =
  TContract['kinds'][number]['kind'];

export type KindDefByName<
  TContract extends NotificationContract,
  TKind extends KindNameOf<TContract>,
> = Extract<TContract['kinds'][number], { readonly kind: TKind }>;

export type PayloadOfKind<
  TContract extends NotificationContract,
  TKind extends KindNameOf<TContract>,
> = KindDefByName<TContract, TKind> extends NotificationKindDef<string, string, infer TPayload, NotificationActionsMap>
  ? TPayload
  : never;

export type ActionsOfKind<
  TContract extends NotificationContract,
  TKind extends KindNameOf<TContract>,
> = KindDefByName<TContract, TKind> extends NotificationKindDef<string, string, JsonObject, infer TActions>
  ? NonNullable<TActions>
  : Readonly<Record<never, never>>;

export type ActionInputOf<TAction> = TAction extends {
  readonly input: StandardSchemaV1<infer TI, infer TO>;
}
  ? [TI] extends [TO]
    ? [TO] extends [TI]
      ? TO
      : never
    : never
  : undefined;

export type NotificationProjectionsMap<TContract extends NotificationContract> = {
  readonly [K in KindNameOf<TContract>]: {
    readonly inApp?: (
      payload: PayloadOfKind<TContract, K>,
      ctx: NotificationProjectionContext,
    ) => InAppProjection;
    readonly push?: (
      payload: PayloadOfKind<TContract, K>,
      ctx: NotificationProjectionContext,
    ) => PushProjection;
  };
};

export function defineNotificationProjections<TContract extends NotificationContract>(
  contract: TContract,
  projections: NotificationProjectionsMap<TContract>,
): NotificationProjectionsMap<TContract>;

export type NotificationActionHandlersMap<TContract extends NotificationContract> = {
  readonly [K in KindNameOf<TContract>]: {
    readonly [A in keyof ActionsOfKind<TContract, K>]: (
      ctx: NotificationActionContext<
        PayloadOfKind<TContract, K>,
        ActionInputOf<ActionsOfKind<TContract, K>[A]>
      >,
    ) => Promise<NotificationActionResult> | NotificationActionResult;
  };
};

export function defineNotificationActionHandlers<TContract extends NotificationContract>(
  contract: TContract,
  handlers: NotificationActionHandlersMap<TContract>,
): NotificationActionHandlersMap<TContract>;

export type SendNotificationInput<TContract extends NotificationContract> = {
  readonly [K in KindNameOf<TContract>]: {
    readonly kind: K;
    readonly idempotencyKey: string;
    readonly locale?: string;
    readonly recipient: NotificationRecipient;
    /** Capability recipients may only specify ['push'] in Phase 1; enforced at runtime & type level. */
    readonly channels?: readonly NotificationChannel[];
    readonly payload: PayloadOfKind<TContract, K>;
    readonly delivery?: DeliveryOptions;
    readonly correlationId?: string;
  };
}[KindNameOf<TContract>];

export interface NotificationGateway<TContract extends NotificationContract> {
  readonly send: (
    input: SendNotificationInput<TContract>,
    signal?: AbortSignal,
  ) => Promise<SendNotificationReceipt>;
  readonly invokeAction: (
    input: InvokeNotificationActionInput,
    signal?: AbortSignal,
  ) => Promise<InvokeNotificationActionResult>;
}

export function createNotificationGateway<TContract extends NotificationContract>(
  options: CreateNotificationGatewayOptions<TContract>,
): NotificationGateway<TContract>;
```

- **Published Package vs App Workspace Rule:** Published JSR packages exporting a contract MUST provide an explicit non-widening type annotation to satisfy `isolatedDeclarations: true`; compiler positive and negative fixtures verify all three builders and `gateway.send()` during Stage 3.
- **Runtime JSON Round-Trip Check:** Before persistence, the gateway verifies `JSON.parse(JSON.stringify(validatedValue))` equivalence on payloads and action inputs, rejecting non-JSON runtime outputs (e.g. `NaN`, `Infinity`, `Date`, `BigInt`, functions) fail-closed.
- **Push Projection Discriminated Union:**
  ```ts
  export type PushProjection =
    | {
        readonly mode: 'declarative';
        readonly title: string;
        /** Relative path (resolved against allowlisted appOrigin) or absolute HTTPS URL on appOrigin. */
        readonly navigate: string;
        readonly body?: string;
        readonly lang?: string;
        readonly tag?: string;
        /** Mapped to top-level `app_badge` (WebKit/Safari implementation extension beyond core W3C declarative parser). */
        readonly appBadge?: number;
        /** Top-level boolean in Declarative Web Push JSON; omitted unless true. */
        readonly mutable?: boolean;
        readonly channelId?: string;
        readonly data?: Readonly<Record<string, string>>;
      }
    | {
        readonly mode: 'standard';
        readonly title?: string;
        readonly body?: string;
        readonly navigate?: string;
        readonly lang?: string;
        readonly tag?: string;
        readonly badge?: number;
        readonly channelId?: string;
        readonly silent?: boolean;
        readonly data?: Readonly<Record<string, string>>;
      };
  ```

#### 4.2.3 Generation-Fenced Endpoints, Bindings & Server-Only Revocation

Every authorization binding pins **both** `endpointId` AND `endpointGeneration` (plus `bindingVersion`), preventing recycled tokens/endpoints from reactivating historical owners, and ordinary revocation stays **100% server-side** (zero cross-tenant binding counts leaked to callers):

```ts
export const DEFAULT_TENANT_KEY = '__default__' as const;

export type PushEndpointStatus = 'active' | 'probation' | 'retired' | 'invalid';
export type NotificationBindingStatus = 'active' | 'revoked' | 'invalidated';

export interface PushEndpointRecord<TAddress = unknown> {
  readonly id: string;
  readonly tenantKey: string;
  readonly provider: string;
  readonly addressDigest: string;
  /** Monotonic positive integer minted by store CAS on creation/reactivation. */
  readonly generation: number;
  /** Provider credential version (e.g. vapidKeyVersion or FCM project/key id) pinned to this generation. */
  readonly credentialVersion: string;
  readonly address: TAddress;
  readonly status: PushEndpointStatus;
  readonly generationActivatedAt: Temporal.Instant;
  readonly consecutive404Count: number;
  readonly first404At?: Temporal.Instant;
  readonly last404At?: Temporal.Instant;
  readonly lastAcceptedAt?: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export interface NotificationBindingRecord {
  readonly id: string;
  readonly version: number;
  readonly tenantKey: string;
  readonly endpointId: string;
  /** Pins authorization strictly to this endpoint generation; endpoint retirement invalidates old-generation bindings. */
  readonly endpointGeneration: number;
  readonly owner:
    | {
        readonly type: 'principal';
        readonly principalId: string;
        readonly sessionId?: string;
        readonly sessionExpiresAt?: Temporal.Instant;
      }
    | {
        readonly type: 'capability';
        readonly capabilityScope: string;
        readonly grantId: string;
        readonly grantExpiresAt?: Temporal.Instant;
      };
  readonly deviceId: string;
  readonly deviceLabel?: string;
  readonly platform?: 'web' | 'ios_pwa' | 'android_web' | 'android_native' | 'ios_native' | 'desktop';
  readonly status: NotificationBindingStatus;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Ordinary revocation is server-side only; zero cross-tenant counts are ever returned. */
export interface RevokeBindingResult {
  readonly revoked: boolean;
}
```

**Physical Browser `pushSubscription.unsubscribe()` Policy:**
- Ordinary `revokeTarget` / `capabilityTargetRevoke` is **server-side only** — it marks that owner's binding `revoked` and never calls browser `pushSubscription.unsubscribe()`, eliminating cross-tenant interference and concurrent-tab enrollment races.
- Physical browser `pushSubscription.unsubscribe()` is executed **only** on an explicit user-triggered **Disconnect this browser from all notifications** action in `PushDeviceList` (which revokes the current principal's bindings on that device and then invokes `PushSubscription.unsubscribe()`).

**Complete Push Endpoint State-Transition Matrix (CAS-Fenced on `(endpointId, expectedGeneration)`):**

| Current Status | Event | Next Status | Side Effects & Fencing |
| --- | --- | --- | --- |
| *(none)* | Register `(tenantKey, provider, addressDigest)` | `active` (`gen = 1`) | Mint endpoint + binding pinned to `gen = 1`. |
| `active` / `probation` | Register new owner/grant on same live `addressDigest` with identical keys (`p256dh`/`auth`/`credentialVersion`) | *(unchanged)* | Add new binding pinned to current `generation`. |
| `active` / `probation` | Re-register same `addressDigest` with **changed** Web Push `p256dh`/`auth` or `credentialVersion` | `active` (`gen + 1`) | Old-generation bindings invalidated unless re-verified by same owner; new binding pinned to `gen + 1`. |
| `retired` / `invalid` | Re-register recycled `addressDigest` | `active` (`gen + 1`) | Reset `consecutive404Count = 0`, set `generationActivatedAt = now`; **zero** historical bindings reactivated (all historical bindings remain `invalidated` on old generation). |
| `active` / `probation` | `410` / FCM `UNREGISTERED` / APNs `Unregistered` (matching `gen`) | `retired` | Atomic CAS `(endpointId, gen)`; invalidates all bindings on `gen`. |
| `active` / `probation` | Target-attributable `SENDER_ID_MISMATCH` or `VapidPkHashMismatch` (matching `gen`) | `invalid` | Atomic CAS `(endpointId, gen)`; invalidates bindings on `gen` without feeding credential breaker. |
| `active` | Bare `404` when `now - generationActivatedAt < 60 s` | `active` | Transient relay propagation delay; no strike. |
| `active` | Bare `404` when `now - generationActivatedAt >= 60 s` | `probation` | `consecutive404Count = 1`, `first404At = last404At = now`. Still eligible for delivery. |
| `probation` | Relay `accepted` (attempt started after `first404At`, matching `gen`) | `active` | Clears probation counters; updates `lastAcceptedAt = now`. (Stale-generation acceptance is ignored.) |
| `probation` | Bare `404` when `now - last404At < 10 min` | `probation` | Same burst; does not double-strike. |
| `probation` | Bare `404` when `now - last404At >= 10 min` and no `lastAcceptedAt > first404At` | `retired` | Atomic CAS `(endpointId, gen)`; invalidates bindings on `gen`. |
| `probation` | Credential-outage breaker closes | `active` | Restores endpoints struck solely during open credential-outage window. |

**Authoritative Security & Auth Revocation Ports (`./ports/security`, all accepting `AbortSignal`):**

```ts
export interface TargetAuthorityVerifierPort {
  /** Authoritative live check before every protected dispatch & SSE recheck. Fails closed if unavailable. */
  readonly verifyBindingAuthority: (
    binding: NotificationBindingRecord,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly authorized: true; readonly effectiveExpiresAt?: Temporal.Instant }
    | {
        readonly authorized: false;
        readonly reason:
          | 'session_revoked'
          | 'session_expired'
          | 'membership_removed'
          | 'grant_revoked'
          | 'authority_unavailable';
      }
  >;
}

/** Optional durable invalidation source (revoked-session projection or wired sink) for immediate revocation. */
export interface NotificationRevocationSourcePort {
  readonly subscribe: (
    onRevocation: (
      event:
        | { readonly kind: 'session'; readonly tenantKey: string; readonly sessionId: string; readonly revokedAt: Temporal.Instant }
        | { readonly kind: 'principal'; readonly tenantKey: string; readonly principalId: string; readonly revokedAt: Temporal.Instant }
        | { readonly kind: 'grant'; readonly tenantKey: string; readonly capabilityScope: string; readonly grantId: string; readonly revokedAt: Temporal.Instant },
    ) => Promise<void>,
    signal?: AbortSignal,
  ) => () => void;
}

export interface CapabilityProofVerifierPort {
  /** Mandatory nonce + operation/effect/audience binding; tenantKey & grantId are server-derived from the proof. */
  readonly verifyCapabilityProof: (
    input: {
      readonly capabilityScope: string;
      readonly operation: 'status' | 'register' | 'revoke';
      readonly audience: string;
      readonly proof: string;
      readonly nonce: string;
      readonly targetDigest?: string;
      readonly bindingId?: string;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<
    | {
        readonly valid: true;
        readonly tenantKey: string;
        readonly grantId: string;
        readonly grantExpiresAt?: Temporal.Instant;
      }
    | { readonly valid: false; readonly reason: 'invalid_proof' | 'expired_proof' | 'replayed_proof' | 'effect_mismatch' }
  >;
}
```

- **Auth Revocation Honesty (`plugins/auth`):** Because `plugins/auth`'s session-ownership revocation path writes the `authSession` projection without a built-in durable event sink today, `plugins/notifications` NEVER relies on best-effort stream events for security: (a) live `TargetAuthorityVerifierPort` is **mandatory** and fail-closed on every dispatch and `RFC 0009` stream `recheck` (bounded periodic reauthorization), and (b) when a `NotificationRevocationSourcePort` (reading the revoked-session projection or an explicitly wired sink) is connected, session and subject-wide revocations immediately invalidate matching bindings and close active SSE streams.

#### 4.2.4 Clock, Immutable Deadlines & Multi-Day Recurring Schedule Search

```ts
export interface NotificationClockPort {
  readonly now: () => Temporal.Instant;
  /** Monotonic millisecond clock for latency/duration measurement independent of wall jumps. */
  readonly monotonicMs: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}
```

- **Immutable Deadline Conversion at Acceptance:** Relative `delivery.ttl` MUST use strictly positive time-only `Temporal.Duration` units supported by `Temporal.Instant.add()` (`hours`, `minutes`, `seconds`, `milliseconds` — rejecting calendar `years`/`months`/`weeks`/`days` with `VALIDATION_ERROR`). At `gateway.send()` acceptance, `effectiveExpiresAt = earliestInstant([acceptedAt.add(ttl), delivery.expiresAt]) ?? acceptedAt.add(DEFAULT_TTL)` is computed **once** and persisted immutably on the outbox intent so retries and deferrals NEVER renew lifetime.
- **Forward Schedule Search (`evaluateDeliveryWindow`):**
  - Intersects active `TenantSchedulePort` staffed-hours intervals (when `respectTenantSchedule: true`) with recipient `quietHours` open intervals (when `respectQuietHours: true`), subtracting all half-open holiday/closure intervals.
  - Searches forward day-by-day in the schedule's IANA timezone up to `min(effectiveExpiresAt, now.add(maxScheduleHorizon))` (default `maxScheduleHorizon = 14 days`, handling Fri→Mon weekends and multi-day holidays cleanly).
  - **Deterministic DST Resolution:** Window **start** in a spring-forward gap → `'later'`; window **start** in a fall-back overlap → `'earlier'`; window **end** in a gap or overlap → `'earlier'` (strict cutoff never overruns closing time); zero-length or inverted intervals after DST adjustment are skipped as empty; explicit `strictDstReject: true` catches `RangeError` and returns `schedule_invalid`.
  - **Recomputed Clamped TTL (immediately before send AND after any OAuth refresh):**
    ```ts
    const deadline = earliestInstant([windowEnd, intent.expiresAt, authority.effectiveExpiresAt]);
    const remainingSeconds = deadline ? now.until(deadline).total('seconds') : DEFAULT_PUSH_TTL_SECONDS;
    const ttlSeconds = Math.min(Math.floor(remainingSeconds - transitSkewAllowanceSeconds), providerMaxTtlSeconds);
    if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
      return { status: 'suppressed', reason: 'ttl_expired' };
    }
    ```

#### 4.2.5 Non-Bivariant Provider Registry, Outcomes & Lease-Fenced Delivery State Machine

```ts
/** Readonly arrow properties prevent TypeScript method-parameter bivariance. */
export interface PushProviderAdapter<TAddress> {
  readonly provider: string;
  readonly addressSchema: StandardSchemaV1<TAddress, TAddress>;
  readonly validateAddress?: (
    address: TAddress,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly valid: true; readonly addressDigest: string; readonly credentialVersion: string }
    | { readonly valid: false; readonly reason: string }
  >;
  readonly send: (
    request: PushDispatchEnvelope<TAddress>,
    signal?: AbortSignal,
  ) => Promise<DeliveryOutcome>;
  readonly health?: (signal?: AbortSignal) => Promise<PushProviderHealth>;
}

/** Existential wrapper exposed to the gateway; validates unknown addresses before invoking typed adapter. */
export interface RegisteredPushProvider {
  readonly provider: string;
  readonly validateUnknownAddress: (
    rawAddress: unknown,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly valid: true; readonly address: unknown; readonly addressDigest: string; readonly credentialVersion: string }
    | { readonly valid: false; readonly reason: string }
  >;
  readonly sendUnknown: (
    request: PushDispatchEnvelope<unknown>,
    signal?: AbortSignal,
  ) => Promise<DeliveryOutcome>;
  readonly health?: (signal?: AbortSignal) => Promise<PushProviderHealth>;
}

export function registerPushProvider<TAddress>(
  adapter: PushProviderAdapter<TAddress>,
): RegisteredPushProvider;
```

**Durable Delivery Intent State Machine (Lease-Fenced, Crash-Safe):**
- States: `pending → leased → sending → accepted | terminal | ambiguous | deferred`.
- Every intent stores `(deliveryId, attemptVersion, leaseToken?, leaseExpiresAt?, bindingId, bindingVersion, endpointId, endpointGeneration, credentialVersion, expiresAt, nextAttemptAt, attemptCount, maxAttempts)`.
- **Crash-Safe Send Protocol:**
  1. `claimDueIntents(now, limit, leaseDuration)` transitions `pending | deferred → leased` (or reclaims expired `leased`), returning an opaque `leaseToken` and `attemptVersion`.
  2. Processor revalidates binding `(bindingId, bindingVersion, endpointGeneration)`, live `TargetAuthorityVerifierPort`, schedule/window, and clamped `ttlSeconds`.
  3. **Pre-send durability barrier:** `markIntentSending(deliveryId, leaseToken, expectedVersion, now)` transitions `leased → sending` and persists the attempt record BEFORE calling `provider.sendUnknown()`.
  4. If a processor crashes while `sending` and its lease expires, the reaper transitions that abandoned `sending` intent to **`ambiguous`** (quarantined by default, 0 automatic resends unless `allowAmbiguousRetry: true`), matching `WorkerIdempotencyPort`.
  5. After `sendUnknown()` returns, `settleIntent(deliveryId, leaseToken, expectedVersion, outcome)` atomically checks `leaseToken` + `expectedVersion` (rejecting stale expired workers!) and transitions to `accepted`, `terminal`, `ambiguous`, or `deferred` (setting `nextAttemptAt` for bounded retry).

**Scoped Circuit Breaker (`@netscript/kv`, Shared Across Processes):**
- Keyed by `(provider, credentialId, relayOrigin)` with configurable `observationWindow` (default `5 min`), `cooldown` (default `60 s`), trip threshold `Math.min(configuredThreshold /* default 3 */, Math.max(1, activeEndpointsInScope))`, and a **single atomic half-open probe lease** (`halfOpenLeaseToken` + expiry) so concurrent workers do not stampede a recovering relay.

#### 4.2.6 Transactional Unit-of-Work, KV Persistence DTOs & Portable Secondary Indexes

To eliminate dual writes and honor `@netscript/kv`'s recovery contract (`KvAtomicCommitUnconfirmedError` on Redis):

```ts
export interface CommitNotificationOperationInput {
  readonly opId: string;
  readonly tenantKey: string;
  readonly namespace: 'send' | 'action' | 'register';
  readonly idempotencyKey: string;
  /** Canonical SHA-256 hex digest of normalized request; mismatch returns IDEMPOTENCY_CONFLICT. */
  readonly requestFingerprint: string;
  readonly notificationId?: string;
  readonly inboxItem?: PersistInboxItemInput;
  readonly deliveryIntents?: readonly PersistDeliveryIntentInput[];
  readonly fanoutJob?: PersistFanoutJobInput;
  readonly now: Temporal.Instant;
}

export interface NotificationUnitOfWorkPort {
  /**
   * 1. Journals durable op record (status: 'journaled') with fingerprint & expected writes BEFORE mutating.
   * 2. Applies inbox + intents + fanout + idempotency completion atomically (within KV tx budget).
   * 3. On KvAtomicCommitUnconfirmedError, transitions op to 'reconciling' (NEVER a normal CAS conflict).
   */
  readonly commitNotificationOperation: (
    input: CommitNotificationOperationInput,
    signal?: AbortSignal,
  ) => Promise<CommitNotificationOperationResult>;
  /** Idempotently completes or rolls back 'journaled' / 'reconciling' operations after crash or unconfirmed commit. */
  readonly reconcilePendingOperations: (
    now: Temporal.Instant,
    limit: number,
    signal?: AbortSignal,
  ) => Promise<{ readonly reconciled: number; readonly failed: number }>;
}
```

**Atomic Snooze Resurface CAS:**
- `claimDueSnoozes(now, limit, leaseDuration)` returns `{ id, version, snoozedUntil, leaseToken }[]`.
- `resurfaceIfDue({ tenantKey, recipientKey, id, expectedVersion, expectedSnoozedUntil, leaseToken, now })` atomically verifies `version`, `snoozedUntil`, `archivedAt == null`, and `leaseToken`, clearing `snoozedUntil`, setting `readAt = null`, updating tab indexes & counts, and bumping stream revision. Any concurrent user archive/read/resnooze causes a clean stale-claim no-op.

**Atomic Action Admission:**
- `claimActionInvocation({ tenantKey, principalId, notificationId, actionId, actionIdempotencyKey, requestFingerprint, now })` atomically checks ownership, contract version, action availability, and prior idempotency state inside one CAS transition (`idle → pending`), preventing concurrent execution of irreversible handlers.

**Phase 1 `@netscript/kv` Store Architecture (`@netscript/plugin-notifications-core/kv`):**
- **Explicit `AtomicKvStore` Requirement:** Requires `kv.atomic` to be present (fails fast at composition if given a non-atomic store).
- **Versioned Persistence DTOs (Zero Raw `Temporal` Objects in KV):** Every persisted record carries `_v: 1` and stores instants as canonical ISO-8601 UTC strings plus fixed-width 16-char zero-padded UTC epoch-ms strings (`0001797192000000`) for lexicographic ordering, and durations as bounded integer milliseconds.
- **Portable Non-Numeric ASCII Key Encoding:** Every key segment is prefixed with a non-numeric ASCII tag (`t_<encodedTenant>`, `r_<recipientHash>`, `i_<ulid>`, `ts_<16digitMs>_<ulid>`) containing zero `:` characters, avoiding Redis colon-splitting and numeric coercion bugs while guaranteeing identical byte-order sorting across Memory, Deno KV, and Redis.
- **Secondary Indexes Maintained Atomically:**
  - `['ns_notif', 'inbox', tKey, rKey, iId]` (primary record)
  - `['ns_notif', 'inbox_tab', tKey, rKey, tab, tsKey]` (`tab ∈ {all, unread, snoozed, archived}`; reverse pagination uses exclusive cursor bound to `(tKey, rKey, tab)` + `end` key)
  - `['ns_notif', 'snooze_due', tsKey, tKey, rKey, iId]`
  - `['ns_notif', 'outbox_due', tsKey, deliveryId]`
  - `['ns_notif', 'op_journal', tKey, opId]` + `['ns_notif', 'idemp', tKey, ns, idempHash]`
  - `['ns_notif', 'ep_by_digest', tKey, provider, digest]` & `['ns_notif', 'bind_by_owner', tKey, ownerKey, bindId]` & `['ns_notif', 'bind_by_device', tKey, ownerKey, deviceId, bindId]`
- **Worst-Case Deno KV Transaction Budgets Verified:** Every single-recipient `commitNotificationOperation` touches `<= 12` keys (`<= 8` checks, `<= 12` mutations, `<= 32 KiB` total — safely beneath Deno KV's `100` checks / `1,000` mutations / `800 KiB` tx / `64 KiB` value / `2 KiB` key limits). Topic fan-out chunks strictly to `<= 25` recipients per transaction inside `notifications.fanout.expand`, and batch reads chunk to `<= 10` keys per `getMany`. Redis scan costs are budgeted and benchmarked in conformance tests (explicitly documenting SQL Drizzle spaces for very-large multi-tenant scan workloads once RFC 0019 lands).

**Complete Recipient Erasure Inventory (`eraseRecipient`):**
- Atomically records a durable **erasure fence** `(tenantKey, recipientKey, erasedAt)` so in-flight `fanout.expand` jobs cannot recreate erased records; deletes inbox items + tab indexes, owner bindings, orphaned endpoint records/secrets (where no other active binding references that `endpointId`), topic memberships, preferences, pending outbox intents, queued fanout tasks, action receipts, and triggers `deleteDurableStream` on `/notifications/inbox/{encodedTenantKey}/{recipientKey}`. Ledger rows retain only non-PII delivery telemetry pruned by `deleteByRetention` (explicitly noting salted digests are pseudonymized audit references, not irreversible anonymization, and are subject to configurable ledger retention TTL).

#### 4.2.7 Closed oRPC v1 Contract (`@netscript/plugin-notifications-core/contracts/v1`)

Uses a **closed** object type alias (NO `extends Omit<BasePluginContract, 'describe'>` string index signature, so misspelled routes fail compilation!), verified separately via `satisfies BasePluginContract`:

```ts
type BaseErrors = MergedErrorMap<Record<never, never>, typeof NOTIFICATIONS_ERROR_MAP>;
type Route<TIn extends AnySchema, TOut extends AnySchema> =
  ContractProcedureBuilderWithInputOutput<TIn, TOut, BaseErrors, NetScriptProcedureMeta>;

export type NotificationsContractDefinition = {
  readonly describe: NotificationsDescribeRoute;
  // Principal Inbox & Preferences (authentication: 'required')
  readonly listInbox: Route<typeof ListInboxInputSchema, typeof ListInboxOutputSchema>;
  readonly getInboxCounts: Route<typeof InboxCountsInputSchema, typeof InboxCountsOutputSchema>;
  readonly markSeen: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly markRead: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly markUnread: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly markAllRead: Route<typeof MarkAllReadInputSchema, typeof AckOutputSchema>;
  readonly archive: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly unarchive: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly snooze: Route<typeof SnoozeInputSchema, typeof InboxItemOutputSchema>;
  readonly unsnooze: Route<typeof IdInputSchema, typeof InboxItemOutputSchema>;
  readonly invokeAction: Route<typeof InvokeActionInputSchema, typeof InvokeActionOutputSchema>;
  readonly getPreferences: Route<typeof EmptyInputSchema, typeof PreferencesOutputSchema>;
  readonly updatePreferences: Route<typeof UpdatePreferencesInputSchema, typeof PreferencesOutputSchema>;
  // Principal Push Bindings (authentication: 'required', rate-limited)
  readonly registerTarget: Route<typeof RegisterTargetInputSchema, typeof TargetBindingOutputSchema>;
  readonly listTargets: Route<typeof EmptyInputSchema, typeof ListTargetsOutputSchema>;
  readonly revokeTarget: Route<typeof RevokeTargetInputSchema, typeof RevokeBindingOutputSchema>;
  readonly sendTestTarget: Route<typeof IdInputSchema, typeof DeliveryOutcomeOutputSchema>;
  // Capability Push Bindings (authentication: 'none' + withProcedureRateLimit + mandatory nonce & CapabilityProofVerifierPort)
  readonly capabilityTargetStatus: Route<typeof CapabilityStatusInputSchema, typeof CapabilityStatusOutputSchema>;
  readonly capabilityTargetRegister: Route<typeof CapabilityRegisterInputSchema, typeof TargetBindingOutputSchema>;
  readonly capabilityTargetRevoke: Route<typeof CapabilityRevokeInputSchema, typeof RevokeBindingOutputSchema>;
  // Tenant-Scoped Operator Gateway (authentication: 'required', explicit scopes notifications:inspect / notifications:test:send, audited + rate-limited)
  readonly operatorListLedger: Route<typeof ListLedgerInputSchema, typeof ListLedgerOutputSchema>;
  readonly operatorSimulateWindow: Route<typeof SimulateWindowInputSchema, typeof SimulateWindowOutputSchema>;
  readonly operatorSendTest: Route<typeof OperatorSendTestInputSchema, typeof DeliveryOutcomeOutputSchema>;
  // Internal Service Dispatch & Topics (authentication: 'required', audience: 'internal' + scopes)
  readonly dispatch: Route<typeof DispatchInputSchema, typeof DispatchOutputSchema>;
  readonly upsertTopic: Route<typeof UpsertTopicInputSchema, typeof AckOutputSchema>;
  readonly subscribeTopic: Route<typeof TopicMemberInputSchema, typeof AckOutputSchema>;
  readonly unsubscribeTopic: Route<typeof TopicMemberInputSchema, typeof AckOutputSchema>;
};

const _conformsToBase: BasePluginContract = notificationsContract;
void _conformsToBase;
```

#### 4.2.8 Per-Recipient SSE Streams (`RFC 0009`) & Background Processor Supervision

- **Canonical Path & Protocol:** Uses leading-slash path `/notifications/inbox/{encodedTenantKey}/{recipientKey}` (matching `packages/plugin-streams-core/src/application/proxy/options.ts:171`), with `withStreamTopics([{ name: 'notifications.inbox', subject: 'notifications.inbox.*' }])`.
- **SDK Stream Consumer Alignment:** Reuses `@netscript/sdk`'s fetch-based Durable Streams consumer (supporting cookies and `Authorization: Bearer`), persisting progress **only** on validated control-frame `offset` updates (resuming via `?offset=...`, not bare `Last-Event-ID`). Defines explicit snapshot-to-stream convergence (fetch initial snapshot + stream offset, buffer live frames until snapshot applies, deduplicate by `(id, version)`), expired-offset full resync (`resync.required`), terminal `401`/`403` teardown (zero infinite reconnect loop), bounded in-memory frame buffer, and deterministic mapping from durable stream events to `InboxRealtimeEvent`.
- **Four Background Processor Loops (Doctrine 08 Supervision):**
  1. `outbox.deliver` (due delivery intent claims + delivery + settlement),
  2. `fanout.expand` (chunked topic fanout + pending operation reconciliation),
  3. `snooze.resurface` (due snooze CAS resurfacing + stream publish),
  4. `retention.prune` (bounded inbox/ledger/journal retention pruning).
  - Standalone `withBackgroundProcessor` (default) and worker-hosted scheduled trigger integration (`@netscript/plugin-workers-core` scheduled triggers, NOT deprecated `defineJob().schedule()`) are **mutually exclusive** via config flag `processorMode: 'standalone' | 'workers'`. Enforces bounded concurrency (`maxInFlightDeliveries`), `AbortSignal` propagation, and graceful drain timeout before process exit per `docs/architecture/doctrine/08-runtime-state-failure.md`.

---

### 4.3 Thin First-Party Push Provider Adapters (Archetype 2)

#### 4.3.1 Shared Security & Transport Hardening

- Pure `crypto.subtle` + injectable `fetch` (`redirect: 'error'`, `AbortSignal` deadline default `10_000 ms`, `64 KiB` read cap).
- **Origin & URL Governance:** `https:` port `443` only, zero userinfo/fragments, reject IP literals / private / loopback / link-local / CGNAT / metadata ranges, DNS label-boundary suffix allowlist (`*.push.apple.com`, never `*`), separate test-only loopback dialer. Custom user/enterprise origins (and all Phase 2 UnifiedPush distributors) require an explicit connection-time IP pinning hook. All resolved `navigate`, `href`, `icon`, `avatarUrl`, and Service Worker `clients.openWindow()` URLs are validated after `new URL(...)` resolution to reject unsafe schemes (`javascript:`, `data:`), embedded credentials, and unallowlisted off-origin URLs.
- Scoped Deno `--allow-net` / `--allow-env` compatibility and zero secret/endpoint/token/`Location`/raw-body leakage.

#### 4.3.2 Phase 1 Adapter: `@netscript/push-webpush` (Zero Production npm Dependencies)

- **RFC 8291 (`aes128gcm`):** Exact 65-byte `0x04` `p256dh` + trial `crypto.subtle.deriveBits` at registration (`validateAddress`); exact 16-byte `auth`; fresh per-message ephemeral P-256 ECDH key pair + fresh 16-byte salt; HKDF-SHA-256 (`IKM` with `salt = auth`, `info = "WebPush: info\0" || ua_pub || as_pub`, `L = 32`; `CEK` & 12-byte `nonce` with `salt = message_salt`, `ikm = IKM`); 86-byte header (`rs = 4096`); **4096-byte total wire body ceiling** (max 3993 B plaintext + padding); exact **144-byte** RFC 8291 Appendix A conformance gate (SHA-256 `f976e174457c5111a0b05234e648bc012cb1e2b37949afce4d7b1e84752953c7`).
- **RFC 8292 (VAPID):** `generateVapidKeyPair()` / `importVapidKeyPair()` (JWK, PKCS#8 PEM, raw 32B/65B base64url) validating public/private key match and `sub` (`mailto:` / `https:`) at startup, strictly separating ECDH encryption keys from VAPID signing keys. Default JWT `exp = now + 12h` (hard cap `<= 24h` minus skew), cached per `(aud, vapidKeyVersion)` with `5 min` early refresh, IEEE P1363 64-byte ES256 signature. Persists `vapidKeyVersion` as `credentialVersion` on `PushEndpointRecord` (explicitly documenting browser re-subscription requirement when rotating public keys).
- **RFC 8030 & Declarative Web Push (`web_push: 8030`):** Always sends `Content-Encoding: aes128gcm` and `Content-Type: application/octet-stream`, `TTL`, `Urgency`, optional `Topic` (`<= 32` URL-safe base64 chars). Serializes `{"web_push":8030,"notification":{...},"mutable":...,"app_badge":...}` (noting `app_badge` is a WebKit/Safari implementation extension beyond the core W3C declarative parser). Ships visible constant-fallback Service Worker starter by default when `webpush` is enabled (`--no-sw` opt-out) because Chromium/Firefox require an active SW for user-gesture `PushManager.subscribe()`.

#### 4.3.3 Phase 1 Adapter: `@netscript/push-fcm` (Supersedes `#2398`)

- **Discriminated Target Address:**
  ```ts
  export type FcmTargetAddress =
    | { readonly kind: 'token'; readonly token: string }
    | { readonly kind: 'fid'; readonly fid: string };
  ```
  Emits strictly one target field (`message.token` or `message.fid`) matching Google's current FCM HTTP v1 `Message` reference (`token` deprecated in favor of `fid`).
- **Platform Expiry Parity & Payload Hygiene:** Computes expiry across **all three** platform blocks from the same immutable deadline: `android.ttl = "${ttlSeconds}s"`, `webpush.headers.TTL = String(ttlSeconds)`, and `apns.headers['apns-expiration'] = String(Math.floor(deadline.epochMilliseconds / 1000))` (closing APNs's 30-day default!). For `silent: true` / data-only messages, omits `notification` and platform notification blocks and sets `apns.headers['apns-priority'] = '5'` + `apns.payload.aps['content-available'] = 1`. Rejects reserved FCM data keys (`from`, `message_type`, `google.*`, `gcm.*`) and enforces FCM's 4 KiB payload cap pre-network.
- **OAuth2 Token Exchange & Error-Code-First Precedence:** Signs RS256 JWT (`iss`, `scope`, `aud: https://oauth2.googleapis.com/token`, `iat`, `exp <= iat + 3600s`), exchanges via `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer` (egress allowlist includes both `oauth2.googleapis.com` and `fcm.googleapis.com`), caches tokens keyed by `(projectId, clientEmail, privateKeyId)` with `300 s` refresh skew + single-flight coalescing. **Parses `error.details[].errorCode` BEFORE HTTP status:**
  - `UNREGISTERED` (including HTTP 404) → `unregistered` (retires endpoint);
  - `SENDER_ID_MISMATCH` → `invalid_target` (`attribution: 'target'`);
  - `THIRD_PARTY_AUTH_ERROR` (HTTP 401) → `invalid_config` (`attribution: 'credential'`; does **NOT** trigger OAuth refresh!);
  - OAuth credential `401` (absent `THIRD_PARTY_AUTH_ERROR`) → **one** forced OAuth token refresh + retry;
  - `INVALID_ARGUMENT` → `invalid_target` (`attribution: 'payload'`, never retires endpoint);
  - `QUOTA_EXCEEDED` → `rate_limited` (min `60 s` backoff if `Retry-After` absent);
  - `UNAVAILABLE` / HTTP `503` (honoring `Retry-After`) & typed FCM `INTERNAL` → `transient_error` (retryable with backoff); unclassified HTTP `500`/`502`/`504` → `ambiguous_outcome`.

---

### 4.4 Thin Delivery Plugin: `plugins/notifications` (Archetype 5)

Uses strictly existing `@netscript/plugin` builder methods: `withService`, `withBackgroundProcessor`, `withContractVersions`, `withSdkClients`, `withStreamTopics([{ name: 'notifications.inbox', subject: 'notifications.inbox.*' }])`, `withRuntimeConfigTopics`, and `withFrontend({ export: './frontend', framework: 'fresh' })`. Ships `verify-plugin.ts`, scaffolder golden tests, `plugin doctor`, contract-soundness test, and `scaffold.runtime` E2E gate (`R-PLUGIN-PARITY`).

---

### 4.5 Full-Spectrum Fresh UI Architecture (`L0`–`L4`) & Stage 2 Figma Contract

#### 4.5.1 Transport-Independent Structural Data Source & Preferences DTOs

`@netscript/fresh-ui/interactive` defines self-contained browser interfaces (ISO-8601 UTC strings + `Intl`; zero imports from `@netscript/plugin-notifications-core`). `@netscript/plugin-notifications-core/sdk` returns a structurally identical object verified by a workspace cross-package type test, plus `useTypedNotificationInbox(contract, dataSource)` preserving per-kind payloads and per-action input types:

```ts
export interface InboxQuietHoursConfig {
  readonly enabled: boolean;
  readonly timeZone: string; // IANA timezone
  readonly startTime: string; // HH:MM
  readonly endTime: string; // HH:MM
  readonly daysOfWeek: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7)[];
}

export interface InboxPreferencesDocument {
  readonly schemaVersion: 1;
  readonly version: number; // Optimistic concurrency token
  readonly locale?: string;
  readonly globalMuted: boolean;
  readonly channels: Readonly<Record<'in_app' | 'push', boolean>>;
  readonly categories: Readonly<Record<string, Readonly<Record<'in_app' | 'push', boolean>>>>;
  readonly quietHours?: InboxQuietHoursConfig;
  readonly updatedAt: string;
}

export type InboxPreferencesPatch = Partial<
  Pick<InboxPreferencesDocument, 'locale' | 'globalMuted' | 'channels' | 'categories' | 'quietHours'>
>;
// Concurrent save conflict returns typed error code 'PREFERENCES_VERSION_CONFLICT' carrying latest server document for UI rebase/retry.
```

#### 4.5.2 Strict L0–L4 Layer Separation & Complete Stage 2 Figma Component Contract

- **L0 (`@netscript/fresh-ui/interactive`):** `useNotificationInbox`, `useNotificationPreferences`, `usePushSubscription` — zero markup, zero tokens, zero SSE/BroadcastChannel knowledge (consumes only `dataSource.subscribe()`).
- **L1 (Strictly Headless Primitives + `contracts.json` — zero imports of consumer-owned `Toast` or `calendar` registry items!):**
- **L3 (Open-Code Copy-Source `registry:component` & `kind: 'island'` items composing L1 + existing registry items `button`, `icon-button`, `badge`, `floating-styles`, `sheet-styles`, `switch`, `skeleton`, `avatar`, `inline-notice`, `calendar`, `toast`):**
- **L4 (`registry:block` `notification-inbox`, `layer: 3`, + A2UI 1.0 catalog & MCP App inspector):**

**Authoritative Severity → Fresh UI Visual Role Mapping:**
- `'info'` → `info/*` (`alert` info / `toast` `info`)
- `'success'` → `success/*` (`alert` success / `toast` `success`)
- `'warning'` → `warning/*` (`alert` warning / `toast` `warning`)
- `'urgent'` → `destructive/*` (`alert` `data-variant="destructive"` / `toast` `data-type="error"`)

**Complete 13-Component Stage 2 Figma Anatomy & State Contract:**

| # | Component | Layer | Key Parts (`data-part`) | ARIA / Focus / Keyboard | Mandatory States for Figma & Code |
| :---: | --- | :---: | --- | --- | --- |
| 1 | `NotificationBell` | L1/L3 | `root`, `trigger`, `icon`, `badge`, `dot`, `live-region` | `button`, `aria-expanded`, `aria-haspopup="dialog"`, polite live count | zero, unread (`1..99`), overflow (`99+`), dot-only, loading, stale/offline, focus-visible |
| 2 | `NotificationPopover` | L1/L3 | `root`, `anchor`, `content`, `header`, `body`, `footer`, `close` | Popover API + CSS anchor, `role="dialog"`, focus entry & trigger return on Escape | closed, open, desktop anchoring, nested menu open, scroll containment |
| 3 | `NotificationDrawer` | L1/L3 | `root`, `backdrop`, `content`, `handle`, `header`, `body`, `close` | Native `<dialog>` modal, safe-area insets, Escape & backdrop dismissal | closed, open, mobile bottom/side sheet, scroll containment |
| 4 | `NotificationTabs` | L1/L3 | `root`, `list`, `tab`, `count`, `indicator` | WAI-ARIA Tabs (`ArrowLeft/Right`, `Home/End`) | `all`, `unread`, `snoozed`, `archived`, custom typed tabs, active/rest/hover/focus |
| 5 | `NotificationFeed` | L1/L3 | `root`, `group`, `group-label`, `list`, `empty`, `skeleton`, `error`, `load-more`, `status-banner` | `role="feed"` / list semantics, roving `j`/`k`/Arrows | initial loading, populated date-grouped, empty per tab, pagination loading/error, stale snapshot, reconnecting, unknown-kind fallback, expired item |
| 6 | `NotificationItem` | L1/L3 | `root`, `unread-dot`, `media`, `body`, `title`, `description`, `meta`, `time`, `channel-badge`, `snooze-chip`, `quick-actions`, `actions` | Focusable row, `Enter` opens, `r` read/unread, `s` snooze, `e` archive | unread, read, seen, archived, snoozed, 4 severities, missing avatar, long-text truncation, hover/focus quick actions |
| 7 | `NotificationSnoozeMenu` | L1/L3 | `root`, `trigger`, `content`, `preset`, `custom-trigger`, `custom-panel` | WAI-ARIA Menu (`ArrowUp/Down`, `Escape`), nested inside popover/drawer safely | presets (`1h`, `Later today`, `Tomorrow 09:00`, `Next week`), custom panel open, optimistic rollback |
| 8 | `NotificationSnoozeTimeField` | L3 | `root`, `date`, `time`, `timezone`, `error`, `submit` | Composes registry `calendar` + native `<input type="time">` (L3 only) | valid future, past/invalid time error, DST ambiguity notice, timezone display |
| 9 | `NotificationActions` | L1/L3 | `root`, `action`, `confirm-bar`, `input-form`, `status` | Button group + inline confirmation / schema-driven input bar | `idle`, `confirming`, `input-open`, `pending`, `completed`, `failed`, `conflict`, `expired/unavailable` |
| 10 | `NotificationPreferences` | L1/L3 | `root`, `global-mute`, `category-row`, `channel-toggle`, `quiet-hours`, `save-status`, `conflict-banner` | Switches & fieldset semantics, `aria-describedby` | channel unavailable/disabled, inherited defaults, muted category, quiet hours on/off, saving, save error, `PREFERENCES_VERSION_CONFLICT` rebase |
| 11 | `NotificationToast` | L3 | `root`, `icon`, `title`, `body`, `action`, `dismiss` | Composes with L3 `Toast` island (`role="status"` / `alert`), click-through | `info`, `success`, `warning`, `urgent` (destructive), with/without action |
| 12 | `PushPermissionBanner` | L1/L3 | `root`, `icon`, `title`, `body`, `action`, `dismiss` | `role="region"` / inline banner, strictly user-gesture triggered | all 7 states (`unsupported`, `in_app_browser`, `install_required`, `prompt`, `denied`, `reactivate_required`, `subscribed`) + subscribing, failure, cap-reached |
| 13 | `PushDeviceList` | L1/L3 | `root`, `item`, `device-icon`, `label`, `current-badge`, `last-active`, `test-btn`, `revoke-btn`, `disconnect-browser-btn` | List + explicit confirmation on device-wide disconnect | current vs remote device, revoked session, stale subscription, single-binding server revoke, explicit device-wide browser disconnect |

#### 4.5.3 L2 DTCG Token & Payload Budget Discipline

Current measured headroom across Fresh UI budgets:
- `componentCss`: `383,417 / 384,000` raw (`583 B` headroom), `51,481 / 51,500` gzip (`19 B` headroom).
- `blocksCss`: `35,757 / 36,000` raw (`243 B` headroom), `5,949 / 6,000` gzip (`51 B` headroom).
- **Default token CSS (`tokens/output.test.ts`):** `6,682 / 6,700` gzip (`18 B` headroom!).

**Mandatory L2 Strategy:**
1. **Semantic-Role-First:** Notification CSS reads existing core semantic roles (`surface/*`, `text/*`, `border/*`, `primary/*`, `info/*`, `success/*`, `warning/*`, `destructive/*`, `radius/*`, `motion/*`) directly wherever possible, adding `component.notification.*` DTCG aliases ONLY where a genuine reusable component-level override is justified — measuring default token CSS gzip size and updating the documented token budget only if required.
2. **Exact Budget Rounding Policy:** When updating `tools/docs-site/fresh-ui/payload-budgets.ts`, follow its documented rule (round measured totals upward to the next `1,000` raw bytes and `100` gzip bytes and name the added items), while verifying `packages/fresh-ui/tests/publish-size.test.ts`, `packages/fresh-ui-themes/tests/` `publish-size`, `tokens:check`, and all **96** preset × scheme × viewport combinations (`24` presets × Light/Dark × 1440×900 desktop & 390×844 mobile).

---

### 4.6 DevTools Read-Only Panels (`RFC 0005`) & Authorized MCP App Inspector (`RFC 0014`)

1. **Read-Only DevTools Panels (`DEVTOOLS_FAMILY` v1, closed `DevToolsUiNode` vocabulary, `kind: 'read'` procedures only):**
   - Contributes to `plugin.detail/v1` and host-owned `notifications.console/v1`. `NotificationsConsoleData` (or its bound DevTools read procedures) delivers bounded snapshots (`recentAttempts`, `breakers`, `endpointCounts`, `outboxPendingCount`, `snoozedCount`, `aspire.trace` deep links) — zero mutations inside DevTools v1; test-send and simulate-window render copyable CLI-equivalent `code` blocks (`netscript notifications test ...`, `netscript notifications simulate-window ...`).
   - Coordinated host update adds `notifications.console/v1` to `DEVTOOLS_ZONE_IDS` / `DevToolsZoneContextMap` alongside exhaustive-consumer updates and old-host negotiation tests (`known-but-unmounted` / `unknown-zone`).
2. **Authorized Interactive MCP App Inspector (`mcp-app-resource` + `defineFrontend`, `RFC 0010` / `0014`):**
   - Ships a per-mount unique `ui://` resource (`htmlAssetExport` JS/TS module exporting `default: string`, restrictive CSP, `permissions` normalized via `@netscript/ai/mcp-apps`, explicit host-authorization failure UI states) wired to the tenant-scoped **operator gateway** (`operatorListLedger`, `operatorSimulateWindow`, `operatorSendTest`) via host-approved `procedure` grants (`packages/plugin-frontend-core/src/contracts/v1/kinds.ts`) and `RFC 0014` delegated MCP tool grants — with confirmation, idempotency, rate limits, ownership checks, redaction, and audit logging.
   - Credential configuration descriptors use `RedactedSecretHandle` strictly for presence display (never granting authority).

---

### 4.7 Security, Privacy & Compliance Invariants

| Threat / Failure Mode | Mandatory Defense | Verification Gate |
| --- | --- | --- |
| **SSRF / Redirect / Unsafe URL** | `https:` port `443`, DNS label-boundary allowlist, reject private/IP/userinfo/fragments, `redirect: 'error'`, `64 KiB` cap, `AbortSignal`, IP pinning for custom/UnifiedPush origins, post-resolution URL checks on `navigate`/`href`/`icon`/SW `openWindow`. | `301`/`302`/`307`/`308` redirect trap (`0` hits, `0` `Location` leak) + 25+ URL/IP rejection matrix. |
| **Off-curve P-256 / bad `auth`** | Exact 65-byte `0x04` + trial `deriveBits` at registration; exact 16-byte `auth`; send-time `TypeError` → `invalid_target`. | Off-curve, 33-byte compressed, 15/17-byte `auth` tests. |
| **Post-send crash duplicate sends** | Lease-fenced intent state machine (`leased → sending` persisted before network call); expired `sending` → `ambiguous` quarantine; CAS on `(deliveryId, leaseToken, attemptVersion)`. | Crash-injection tests at every transition. |
| **Redis unconfirmed commit / dual write** | `commitNotificationOperation` operation journal written before batch + `reconcilePendingOperations` handling `KvAtomicCommitUnconfirmedError`. | Memory + Deno KV + Redis unconfirmed-commit recovery tests. |
| **Recycled token reactivating prior owner** | Bindings pinned to `(endpointId, endpointGeneration)` + `bindingVersion`; retirement invalidates old generation; `gen + 1` activates only newly enrolled owner. | Token-recycling, cross-owner, changed-keys-same-URL tests. |
| **Cross-tenant browser unsubscribe race** | Ordinary revocation is strictly server-side (`{ revoked: boolean }`); physical `unsubscribe()` only via explicit device-wide disconnect. | Cross-tenant shared-subscription & concurrent re-enrollment tests. |
| **Stale auth revocation** | Live fail-closed `TargetAuthorityVerifierPort` on every dispatch & SSE recheck + optional durable `NotificationRevocationSourcePort` (session + subject-wide). | Revoked session, removed membership, authority-unavailable fail-closed tests. |
| **Out-of-window / renewed TTL / DST** | Immutable `expiresAt` at acceptance, positive time-only `Duration`, 14-day forward schedule search, deterministic DST resolution, clamped TTL recomputed before send & after OAuth refresh, FCM Android+Web+APNs expiry parity. | Zurich Fri→Mon, multi-day holiday, DST gap/overlap dual-TZ (`UTC` & `America/New_York`) tests. |
| **Capability / principal abuse** | Mandatory `nonce` + effect/audience binding on capability proofs; `withProcedureRateLimit`; transactional 5/20 binding caps; rate-limited principal registration & test send. | Rate-limit, replay, cap-exceeded, effect-mismatch tests. |
| **Cross-recipient SSE / incomplete erasure** | `/notifications/inbox/{encodedTenantKey}/{recipientKey}` + control-frame `offset`; erasure fence + deletion across inbox, bindings, orphaned endpoints, topics, prefs, outbox, fanout, action receipts, stream. | Cross-tenant stream isolation + full erasure & in-flight fanout fence tests. |

---

## Drawbacks

1. **In-house RFC 8291 / 8292 WebCrypto maintenance:** Bounded (~150–200 LoC over Deno's Rust WebCrypto — zero custom curve math), pinned by RFC 8291 Appendix A's 144-byte vector and independent loopback round trips.
2. **Coordinated workspace additions:** Adds 3 Phase 1 packages, 1 thin plugin, 13 Fresh UI items + 1 block, measured `PAYLOAD_BUDGETS` updates (following the upward-rounding policy), and a host-coordinated `notifications.console/v1` zone in `@netscript/devtools-core`.
3. **Phase 1 KV vs SQL persistence:** Shipping `InMemory` + `@netscript/kv` in Phase 1 before RFC 0019's `defineDbSpace` wave lands means high-volume SQL multi-tenant scan workloads wait for the Drizzle v1 space wave (or implement the narrow Store Ports directly).

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected (or Scoped as Optional) |
| --- | --- | --- |
| **Appwrite Messaging / MQTT for Web Push** | Present in some adopter stacks. | Browsers kill background sockets; Appwrite `2.8.0` lacks VAPID Web Push & `webpush.headers.TTL` and requires global `userId`. Kept strictly as optional Phase 2 bridge (`@netscript/push-appwrite`). |
| **Wrap `npm:web-push@4.0.0` or `jsr:@negrel/webpush@0.5.0`** | Avoids authoring RFC 8291/8292 glue. | `web-push@4.0.0` breaks `--allow-env` (`debug@4.4.3`), uses ambient `Date`, pulls 17 packages (`MPL-2.0`), carries `ECE_KEYLOG`; `@negrel/webpush@0.5.0` reuses ECDH keys. Pure WebCrypto has 0 runtime npm deps. |
| **Third-party SaaS (Novu Cloud / OneSignal / Firebase Web)** | Fast initial setup. | Violates sovereignty-first design, forces external accounts/billing, and couples the Inbox to a cloud vendor. |
| **Polyglot subprocess workers** | Reuses external libraries. | Bypasses Deno's capability sandbox and adds image/IPC overhead for primitives `crypto.subtle` runs in-process. |
| **Push-only without Fresh UI Inbox** | Smaller Phase 1 surface. | Forces every adopter to rebuild bells, unread counts, tabs, snooze, actions, preferences, and SSE reconciliation without shared contract typing. |

---

## Breaking Changes and Migration

- **Breaking changes for existing applications:** **None.**
- **Coordinated workspace / host additions:**
  - `@netscript/devtools-core`: adds `notifications.console/v1` to `DEVTOOLS_ZONE_IDS` / `DevToolsZoneContextMap` (exhaustive host consumers updated in the same PR; external exhaustive consumers note this closed-union addition in release notes).
  - `@netscript/cli`: additive flags on `netscript plugin install notifications [--adapters ...] [--no-sw]`, new CLI commands (`netscript notifications test`, `netscript notifications simulate-window`), and official plugin catalog registration.
  - `@netscript/fresh-ui`: measured budget updates to `tools/docs-site/fresh-ui/payload-budgets.ts` (and `tokens/output.test.ts` only if semantic-role reuse cannot stay within 6,700 B).
- **Migration for `#2398` (Atelier Cockpit):** Swap local `packages/adapters/fcm-push` to `@netscript/push-fcm` (supporting both `token` and `fid`).
- **Migration for Garage Booking (`#1657` / `#1659`):** Adopt `@netscript/push-webpush` + `evaluateDeliveryWindow` + narrow Store Port adapters on Appwrite TablesDB.
- **Migration for Ledgerline & SaaS apps:** Adopt `<NotificationInbox />` via `netscript ui:add notification-inbox` (standalone or paired with `plugins/notifications`).

---

## Prior Art

- **Standards:** W3C Push API, [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030.html), [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291.html) (`aes128gcm`), [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292.html) (VAPID), Declarative Web Push (`web_push: 8030`), FCM HTTP v1 (`token` & `fid`), Apple APNs HTTP/2, [UnifiedPush](https://unifiedpush.org/).
- **UI & Design Systems:** [Novu `<Inbox>`](https://docs.novu.co/platform/inbox/overview), shadcn/ui inbox templates (MIT), AlignUI notification patterns (MIT code/patterns only — zero Figma Pro assets or proprietary marks).
- **NetScript Internal Precedents:** `#2664` (`@netscript/plugin-directory-core` + `@netscript/directory-ldap`), `plugins/auth` + `@netscript/plugin-auth-core`, `RFC 0001`, `0005`, `0008`, `0009`, `0010`, `0012`, `0013`, `0014`, `0018`, `0019`.

---

## Phased Delivery & Verification Plan

### Phase 0 — RFC Ratification
- Draft v3 closes all Pass-1 (Fable 5.2) and Pass-2 (Astra 6.3) blockers and findings; run final verification recheck (Hydrogen) before assigning RFC number on acceptance.

### Phase 1 — Figma Design, Core Backend, Web Push + FCM, Fresh UI `L0`–`L4`, DevTools & Canary Release
1. **Figma Design & Audits (Stage 2):** Complete NetScript Figma frames covering all 13 Inbox/Preferences/Push components + DevTools read-only panels + MCP App interactive inspector across Light + Dark and Desktop + Mobile per §4.5.2's state matrix, validated by independent Design (Opus 5.5) and UX (Neon) audits.
2. **Core & Backend Implementation (Stage 3):** Implement `@netscript/plugin-notifications-core` (`./contract`, `./server`, `./kv`, `./contracts/v1`, `./sdk`, `./devtools`, `./testing`), `@netscript/push-webpush`, `@netscript/push-fcm`, `plugins/notifications`, `@netscript/devtools-core` zone + host updates, CLI installer/commands + `plugin doctor`, `10-codebase-verdict-and-handoff.md` parity rows, and all 7 eligibility gates (contract positive/negative fixtures, Memory + Deno KV + Redis conformance & unconfirmed-commit recovery, crash-injection delivery transitions, cross-tenant/auth-revocation authorization, Durable Streams control-frame convergence, RFC 8291 144-byte + FCM `token`/`fid` provider gates, and `R-PLUGIN-PARITY`). Dual independent reviews (Opus 5.5 + Sol 6.2).
3. **Fresh UI & DevTools Implementation (Stage 4):** Implement L0 hooks, strictly headless L1 primitives + `contracts.json`, L2 semantic-role-first tokens + `tokens:check`, L3 copy-source registry items, L4 `<NotificationInbox />` block, client SDK, and DevTools + MCP App inspector matching approved Figma frames. Independent UI/token/style review (Opus 5.5) + full real-browser E2E & `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`.
4. **Final Review, Merge & Canary Cut (Stage 5):** Final pre-merge review, merge, and coordinated canary release cut (`.agents/skills/netscript-release`).

### Phase 2 — Native Mobile Full Parity & RFC 0019 Drizzle v1 Store
- Ship `@netscript/push-apns`, `@netscript/push-unifiedpush`, optional `@netscript/push-mqtt` / `@netscript/push-appwrite`, and `@netscript/plugin-notifications-core/database/{postgres,mysql,mssql,sqlite}` once RFC 0019's `defineDbSpace` wave lands.

---

## Unresolved Questions

None remaining for Phase 1 admission — all design questions (`404` probation policy, preferences versioning, per-tab SSE safeguards, default `5`/`20` binding caps, capability push-only scope, Phase 1 KV vs wave-gated RFC 0019 Drizzle store, and read-only DevTools vs authorized MCP App inspector) are resolved and locked in §4.1–§4.6 above.

---

## Future Possibilities

Tracked as dedicated follow-up issues building additively on `#2890`:

- **Additional Channels on the Same Contract ([#2892](https://github.com/rickylabs/netscript/issues/2892)):** `@netscript/channel-email` (SMTP/Resend/Postmark/Bird), `@netscript/channel-sms` (Bird/Twilio), and webhook/Slack/Teams/Discord/Telegram adapters consuming the same `defineNotificationContract`, preferences, quiet hours, and ledger.
- **Stateful Multi-Step Escalation Workflows ([#2893](https://github.com/rickylabs/netscript/issues/2893)):** Integrating `@netscript/plugin-sagas-core` (e.g. *send in-app → wait 10 min → if unread, escalate to push → if unhandled, escalate to SMS*).
- **Digest Aggregation & Smart Batching ([#2894](https://github.com/rickylabs/netscript/issues/2894)):** Collapsing high-frequency activity notifications into scheduled summaries via `@netscript/plugin-workers-core`.
- **Native Desktop & Live Activities ([#2895](https://github.com/rickylabs/netscript/issues/2895)):** Wiring `NotificationInbox` directly into `@netscript/fresh-ui/desktop` (`RFC 0007`) and APNs Live Activity push updates.
