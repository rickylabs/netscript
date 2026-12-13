---
rfc: 0000
title: First-Class Notifications, Full-Spectrum Push Delivery & Composable In-App Inbox
status: Draft (v2 — Pass-1 Review Addressed)
authors: ["@rickylabs", "Neon (Draft Author)", "Fable 5.2 (Pass-1 Review)"]
created: 2026-12-13
tracking-issue: https://github.com/rickylabs/netscript/issues/2890
target-milestone: Durable Background Work
supersedes: "Issue #2398 (Push delivery primitive (FCM HTTP v1) for worker jobs)"
---

# First-Class Notifications, Full-Spectrum Push Delivery & Composable In-App Inbox

## Summary

This RFC introduces a first-class, provider-neutral **Notifications, Push Delivery, and Composable In-App Inbox** capability for NetScript, following Architecture Doctrine Law 1 (`R-PLUGIN-THIN`), Law 2 (`R-PLUGIN-SEAM`), and Corollary `R-PLUGIN-PARITY` (`docs/architecture/doctrine/11-plugin-thinness-and-base-seams.md`). It unifies four interlocking layers under one end-to-end type-safe contract:

1. **`@netscript/plugin-notifications-core`** *(Archetype 2 — Integration Core)*: browser-safe notification kind/contract definitions (`defineNotificationKind` + `defineNotificationContract`) paired with server-only channel projections (`defineNotificationProjections`), dual recipient authorization (**authenticated principals** and **account-free capability-bound grants**) plus **topics**, normalized push endpoints vs owner bindings with monotonic numeric generations, `Temporal`-only `ttl` / `expiresAt` and deterministic quiet/staffed-hours clamping, standardized `DeliveryOutcome` with generation-fenced retirement and probation, backend-agnostic Store Ports (shipping `InMemory` and `@netscript/kv` adapters in Phase 1, with multi-dialect Drizzle v1 `RFC 0019` spaces wave-gated on `defineDbSpace`), transactional outbox + durable background delivery/fanout/snooze jobs, per-recipient `@netscript/plugin-streams-core` (`RFC 0009`) SSE inbox fan-out, `@netscript/config` secret references, redacted `@netscript/telemetry` instrumentation, and a `./testing` conformance kit including the RFC 8291 Appendix A exact-byte vector suite.
2. **Thin, pure-Deno Push Provider Adapters** *(Archetype 2 — pure WebCrypto `crypto.subtle` + hardened `fetch`, zero third-party cloud lock-in, zero Node-only runtime bloat)*: Phase 1 ships **`@netscript/push-webpush`** (sovereign W3C Web Push RFC 8030/8291/8292 + Declarative Web Push `web_push: 8030`, zero production npm deps) and **`@netscript/push-fcm`** (FCM HTTP v1 RS256 service-account JWT → cached OAuth2 token, superseding `#2398`). An open schema-validated `PushProviderPort` registry accommodates Phase 2 adapters (**`@netscript/push-apns`**, **`@netscript/push-unifiedpush`**, and optional **`@netscript/push-mqtt`** / **`@netscript/push-appwrite`** bridges) and third-party adapters with zero breaking changes.
3. **`plugins/notifications`** *(Archetype 5 — Thin Delivery Plugin)*: `netscript plugin add notifications`, adapter selection & composition root over `@netscript/plugin/service` + `withBackgroundProcessor`, oRPC v1 contract & SDK client contribution (`RFC 0001`, `0012`, `0013`), `netscript plugin doctor` diagnostics, and read-only DevTools + interactive MCP App contributions (`RFC 0005`, `0010`, `0014`).
4. **Full-Spectrum Fresh UI (`L0`–`L4`) Composable In-App Inbox & DevTools Inspector**: transport-independent, composable Inbox primitives and drop-in `<NotificationInbox />` block inspired by **Novu `<Inbox>`** and **shadcn/ui inbox templates (MIT)**, styled across all 24 `@netscript/fresh-ui-themes` presets (Light + Dark, Desktop + Mobile) via DTCG 2025.10 `--ns-*` tokens with visual/pattern cues from **AlignUI (MIT code/patterns only)**. The Inbox works standalone with zero push configured **and** binds with runtime-validated compile-time type safety to push-delivered notifications and device opt-in/revocation when paired with `plugins/notifications`.

---

## Motivation

Under NetScript Doctrine Law 1 (`R-PLUGIN-THIN`), a capability earns a core `@netscript/*` package once its consumers exceed one plugin — and three active NetScript adopters on `0.0.11` (spanning worker, auth, stream, and Fresh UI plugins) now converge on the exact same missing foundation:

1. **Mobile Worker Push (`#2398` / Atelier Cockpit `#828`):** Requires durable worker-driven **FCM HTTP v1** delivery (RS256 service-account JWT exchanged for a cached OAuth2 access token, data-only and notification messages, Android `ttl` / `collapse_key` / `channel_id`, and `UNREGISTERED` dead-token retirement). Adopters currently maintain temporary local FCM adapters waiting for an upstream NetScript seam.
2. **Sovereign Operational & Account-Free Web Push (Garage Booking staff & customer push):** Requires zero-Firebase W3C Web Push across Chrome, Firefox, Edge, and Safari/iOS Home Screen PWAs under two distinct authorization models:
   - **Authenticated staff targets:** principal/tenant/session-bound, zero-PII lock-screen envelopes, strict **staffed-hours `TTL` cutoff** (so offline devices do not wake after closing time), actor exclusion, visible-surface suppression, and single-device revocation.
   - **Account-free capability-bound customer targets:** bound to a revocable signed booking capability grant with no user account, requiring per-grant withdrawal without tearing down sibling grants on the same browser endpoint and zero cross-tenant leakage.
3. **Multi-Tenant SaaS In-App Notification Inbox (Ledgerline & general NetScript web apps):** Requires a production-grade In-App Notification Inbox (bell + unread badge, *All / Unread / Snoozed / Archived* + custom typed tabs, snooze presets & custom date/time picker, typed primary/secondary actions, bulk mark-all-read, per-topic × per-channel preferences, quiet hours, and live SSE sync) that works immediately **without** configuring any push relay, while unifying in-app feed items and push alerts under one typed contract when push is enabled.

### Verified Field Constraints Driving This Design

Controlled field testing on Deno `2.9.8` and NetScript `0.0.11` surfaced five hard technical constraints that this RFC solves by construction:

1. **`npm:web-push@4.0.0` breaks Deno least-privilege sandboxing and `Temporal` clock injection:**
   - Importing `npm:web-push@4.0.0` unconditionally loads transitive `https-proxy-agent@9.1.0` → `debug@4.4.3`, which enumerates `Object.keys(process.env)` and throws `NotCapable` under any scoped `--allow-env=<allowlist>` flag.
   - `vapid-helper.js` validates JWT `exp` against ambient `new Date() + 86400s` (throwing on deterministic future `Temporal.Instant` DST fixtures such as `2027-03-28` / `2027-10-31`) and treats `expiration === 0` as falsy, silently falling back to ambient `new Date() + 12h`.
   - Transitive `http_ece@1.2.1` logs encryption keys and plaintext when `ECE_KEYLOG` is set, and raw `web-push` accepts malformed 17-byte `auth` secrets instead of enforcing RFC 8291 §4's exact 16-byte length.
   - Meanwhile, `jsr:@negrel/webpush@0.5.0` reuses its ephemeral ECDH key pair across messages on a shared `ApplicationServer` instance (violating RFC 8291 §3.1), uses an ambient clock for VAPID `exp`, and uses global `fetch` with default redirect following and no `AbortSignal`.
   - **Solution:** Implement RFC 8291 (`aes128gcm`), RFC 8292 (ES256 VAPID), and RFC 8030 directly on Deno's Rust-backed WebCrypto (`crypto.subtle`) and hardened `fetch` with **zero production npm dependencies**, strict input & curve validation, pure `Temporal.Instant` clock injection, and byte-for-byte verification against RFC 8291 Appendix A (exact 144-byte wire body, SHA-256 `f976e174457c5111a0b05234e648bc012cb1e2b37949afce4d7b1e84752953c7`).
2. **Background WebSockets/MQTT cannot wake closed Web tabs or iOS PWAs, and silent SW discard is prohibited:**
   - Browsers suspend/terminate background sockets on closed tabs and locked iOS Home Screen PWAs; W3C Web Push is the sole standards-based background web wake channel, and direct VAPID requires zero Firebase/GCP or Apple Developer accounts.
   - Apple/WebKit requires every Service Worker `push` event to promptly present a visible notification (`showNotification`) or use **Declarative Web Push** (`web_push: 8030`); silently discarding late pushes in a Service Worker risks subscription revocation and cannot enforce quiet/staffed hours. Enforcement MUST occur server-side by computing and clamping RFC 8030 `TTL` from the active delivery window immediately before each attempt and suppressing when `ttlSeconds <= 0`.
3. **BaaS messaging layers (e.g. Appwrite `2.8.0`) are account-only and omit Web Push `TTL`:**
   - Verified runtime controls on Appwrite `2.8.0` prove that non-draft push creation requires `users`, `targets`, or `topics` (`400 message_missing_target`), target creation requires an existing user (`404 user_not_found`), `_key_identifier` enforces project-wide identifier uniqueness (`409 user_target_already_exists`), `FCM.php` omits `message.webpush.headers.TTL` (falling back to FCM's 4-week default), `Users.getTarget` can serve stale HTTP `200` reads after async session target deletion (`worker-deletes` mutates `targets` without invalidating cached `users` documents), and expired sessions remain listed in `Users.listSessions` past expiry.
   - **Solution:** Keep NetScript's core store and push ports independent of any BaaS user model, support both principal and capability-bound bindings natively, and treat Appwrite Messaging strictly as an optional Phase 2 bridge (`@netscript/push-appwrite`) with explicit caveats documented.
4. **Polyglot subprocess workers are the wrong boundary for push cryptography:**
   - NetScript's polyglot tasks spawn `Deno.Command` subprocesses without Deno's fine-grained `--allow-net` / `--allow-env` sandbox; running P-256 ECDH, HKDF-SHA-256, AES-128-GCM, and ES256/RS256 in-process via WebCrypto is faster, lighter, and strictly sandboxed.
5. **Push without a transport-independent In-App Inbox leaves half the problem unsolved:**
   - Every adopter also needs an in-app bell, unread badge, feed, tabs, snooze, actions, preferences, and real-time sync. Decoupling the UI's state and primitives from push delivery — while sharing browser-safe `defineNotificationContract` schemas — lets teams adopt the In-App Inbox on day one and add Web Push / FCM / APNs without rewriting UI or breaking type safety.

---

## Guide-Level Explanation

### 1. Define a Browser-Safe Notification Contract & Server-Only Projections

Kinds and payload/action schemas live in a **browser-safe** contract module (`contracts/notifications.ts`) using per-kind `defineNotificationKind` so both payload types and per-action input types are preserved soundly. Server-only channel projections (`inApp` / `push`) and action handlers live in a separate **server module** (`server/notifications.ts`) so client islands never bundle server logic.

```ts
// contracts/notifications.ts (browser-safe; zero server imports)
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core';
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

const invoiceOverdueKind = defineNotificationKind({
  kind: 'invoice.overdue',
  category: 'billing',
  severity: 'warning',
  payload: z.object({
    invoiceNumber: z.string(),
    amountFormatted: z.string(),
  }),
  actions: {
    open_invoice: { label: 'View invoice', style: 'primary' },
  },
});

export const appNotifications = defineNotificationContract({
  version: 1,
  categories: {
    bookings: { label: 'Bookings', defaultChannels: ['in_app', 'push'] },
    billing: { label: 'Billing', defaultChannels: ['in_app'] },
  },
  kinds: [bookingReadyKind, invoiceOverdueKind] as const,
});
```

```ts
// server/notifications.ts (server-only projections & action handlers)
import {
  createNotificationGateway,
  defineNotificationActionHandlers,
  defineNotificationProjections,
} from '@netscript/plugin-notifications-core';
import { appNotifications } from '../contracts/notifications.ts';

export const appProjections = defineNotificationProjections(appNotifications, {
  'booking.ready_for_pickup': {
    inApp: (payload) => ({
      title: 'Vehicle ready for pickup',
      body: `${payload.vehicleLabel} is ready${payload.bayNumber ? ` in bay ${payload.bayNumber}` : ''}.`,
      href: `/bookings/${payload.bookingId}`,
    }),
    // Zero-PII lock-screen wake envelope (Declarative Web Push web_push: 8030)
    push: (_payload, ctx) => ({
      mode: 'declarative',
      title: 'Update available',
      body: 'Open the app to view your latest update.',
      navigate: `/app/inbox?lang=${encodeURIComponent(ctx.locale)}`,
      tag: 'booking-update',
      lang: ctx.locale,
    }),
  },
  'invoice.overdue': {
    inApp: (payload) => ({
      title: `Invoice ${payload.invoiceNumber} overdue`,
      body: `Amount due: ${payload.amountFormatted}`,
      href: `/billing/invoices/${payload.invoiceNumber}`,
    }),
  },
});

export const appActionHandlers = defineNotificationActionHandlers(appNotifications, {
  'booking.ready_for_pickup': {
    confirm_pickup: async (ctx) => {
      // ctx.payload.bookingId and ctx.input.etaMinutes are both strictly typed!
      await recordPickupConfirmation(ctx.payload.bookingId, ctx.input.etaMinutes);
      return { summary: 'Pickup confirmed' };
    },
    reschedule: async (ctx) => {
      return { summary: `Reschedule opened for ${ctx.payload.bookingId}` };
    },
  },
  'invoice.overdue': {
    open_invoice: async () => ({ summary: 'Opened' }),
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

### 2. Send Notifications to Principals, Capability Grants, or Topics

```ts
// Authenticated staff recipient with staffed-hours TTL enforcement
await gateway.send({
  kind: 'booking.ready_for_pickup',
  idempotencyKey: `ready:${bookingId}:v1`,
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
    ttl: Temporal.Duration.from({ hours: 2 }),
    urgency: 'high',
    respectQuietHours: true,
    respectTenantSchedule: true,
  },
});

// Account-free capability-bound recipient (push only; zero user account required)
await gateway.send({
  kind: 'booking.ready_for_pickup',
  idempotencyKey: `customer-ready:${grantId}:v1`,
  locale: 'fr-CH',
  recipient: {
    type: 'capability',
    tenantKey: garageId,
    capabilityScope: 'booking_manage',
    grantId,
  },
  channels: ['push'],
  payload: { bookingId, vehicleLabel: 'VW Golf' },
  delivery: {
    ttl: Temporal.Duration.from({ hours: 4 }),
    urgency: 'normal',
  },
});
```

### 3. Install & Verify the Plugin

```bash
netscript plugin add notifications --adapters webpush,fcm
netscript plugin doctor
netscript ui:add notification-inbox
```

`netscript plugin doctor` validates VAPID/FCM secret references (without printing keys), push-relay origin allowlists, store connectivity, background processor & SSE stream registration, and runs a redacted dry-run health probe. For browser Web Push, `netscript plugin add notifications` scaffolds the scoped zero-PII Service Worker by default when `webpush` is selected (`--no-sw` opts out for mobile/in-app-only installs).

### 4. Use the Composable In-App Inbox — Standalone OR Push-Connected (Fresh Island-Safe)

Props passed across Fresh's server → island boundary are **strictly JSON-serializable**; the island instantiates its data source once inside `useMemo`:

**Mode A — Standalone In-App Inbox (zero push plugin required):**

```tsx
// islands/StandaloneInboxIsland.tsx
import { useMemo } from 'preact/hooks';
import { NotificationInbox } from '@/components/ui/notification-inbox.tsx';
import {
  createInMemoryInboxDataSource,
  type InboxNotificationItem,
} from '@netscript/fresh-ui/interactive';

export interface StandaloneInboxIslandProps {
  readonly initialItems: readonly InboxNotificationItem[];
}

export default function StandaloneInboxIsland({ initialItems }: StandaloneInboxIslandProps) {
  const dataSource = useMemo(
    () => createInMemoryInboxDataSource({ items: initialItems }),
    [initialItems],
  );

  return (
    <NotificationInbox
      dataSource={dataSource}
      tabs={['all', 'unread', 'snoozed', 'archived']}
    />
  );
}
```

**Mode B — Push-Connected & Runtime-Validated Type-Safe Island with `plugins/notifications`:**

```tsx
// islands/StaffNotificationsIsland.tsx
import { useMemo } from 'preact/hooks';
import {
  NotificationBell,
  NotificationFeed,
  NotificationInboxProvider,
  NotificationPopover,
  NotificationPreferences,
  NotificationTabs,
  PushPermissionBanner,
} from '@/components/ui/notification-inbox.tsx';
import {
  createNotificationsClient,
  createPluginInboxDataSource,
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

  return (
    <NotificationInboxProvider dataSource={dataSource}>
      <NotificationPopover trigger={<NotificationBell showCount />}>
        <PushPermissionBanner />
        <NotificationTabs />
        <NotificationFeed
          renderItem={(item) => {
            // Runtime-validated against appNotifications; unknown kinds safely narrow to '__unknown__'
            if (item.kind === 'booking.ready_for_pickup') {
              return <BookingPickupCard item={item} />;
            }
            return undefined; // fall back to default NotificationItem
          }}
        />
        <NotificationPreferences />
      </NotificationPopover>
    </NotificationInboxProvider>
  );
}
```

---

## Reference-Level Explanation

### 4.1 Package & Plugin Topology, Archetypes & Doctrine Compliance

This RFC obeys NetScript's single-direction dependency law (`@netscript/plugin` → `-core` → adapters → thin plugin), `isolatedDeclarations: true` (zero `--allow-slow-types` carve-outs), `F-5` (`<= 20` exports per `mod.ts`), and `R-PLUGIN-PARITY`:

| Path | Package | Archetype | Phase | Responsibility |
| --- | --- | :---: | :---: | --- |
| `packages/plugin-notifications-core` | `@netscript/plugin-notifications-core` | **2** (Integration) | **1** | Notification kind/contract DSL, projections, action handler registry, normalized endpoint/binding/envelope/outcome domain, 6 narrow Store Ports, `PushProviderPort` open registry, `Temporal` quiet/staffed-hours engine, gateway & outbox orchestration, `@netscript/kv` store adapter (`./kv`), oRPC v1 contract (`./contracts/v1`), browser-safe client SDK (`./sdk`), DevTools read-panel builders (`./devtools`), telemetry, `./testing` conformance kit. Zero provider SDK deps; zero UI imports. |
| `packages/push-webpush` | `@netscript/push-webpush` | **2** (Integration) | **1** | Pure-Deno WebCrypto W3C Web Push adapter (`RFC 8030` / `8291` `aes128gcm` / `8292` ES256 VAPID + Declarative `web_push: 8030`). Zero production npm deps. |
| `packages/push-fcm` | `@netscript/push-fcm` | **2** (Integration) | **1** | Pure-Deno WebCrypto FCM HTTP v1 adapter (RS256 service-account JWT → cached OAuth2 token, Android/WebPush/APNs options, `errorCode`-first outcome mapping). Supersedes `#2398`. |
| `plugins/notifications` | `@netscript/plugin-notifications` | **5** (Plugin) | **1** | Thin delivery shell: `definePlugin` (`withService`, `withBackgroundProcessor`, `withContractVersions`, `withSdkClients`, `withStreamTopics`, `withRuntimeConfigTopics`, `withFrontend`), `createPluginService`, adapter registry, scaffolder + scoped SW starter, `plugin doctor`, `verify-plugin.ts`, `scaffold.runtime` E2E case. |
| `packages/fresh-ui` | `@netscript/fresh-ui` | **4** (DSL/Builder) | **1** | L0 signal state machines (`./interactive`, transport-agnostic), L1 headless primitives & `contracts.json`, L2 DTCG `tokens/v2/` component tokens, L3 open-code `registry:component` & island items, L4 `<NotificationInbox />` `registry:block` & A2UI/MCP catalog entries. |
| `packages/fresh-ui-themes` | `@netscript/fresh-ui-themes` | **1** (Contract/Data) | **1** | Rebuilt DTCG preset CSS & token catalog covering all **24** language presets (Light + Dark). |
| `packages/devtools-core` | `@netscript/devtools-core` | **1** (Contract) | **1** | Host-coordinated addition of `notifications.console/v1` zone & `NotificationsConsoleData` (with simultaneous updates to exhaustive DevTools host consumers). |
| `packages/plugin-notifications-core` *(Drizzle spaces)* | `@netscript/plugin-notifications-core/database/{postgres,mysql,mssql,sqlite}` | **2** | **Wave-gated (RFC 0019)** | Multi-dialect Drizzle v1 `defineDbSpace('ns_notifications', ...)` store adapters shipped once RFC 0019's `defineDbSpace` & `withDatabaseSpaces` wave lands. |
| `packages/push-apns` | `@netscript/push-apns` | **2** (Integration) | **2** | Pure-Deno WebCrypto Apple APNs HTTP/2 `.p8` ES256 adapter. |
| `packages/push-unifiedpush` | `@netscript/push-unifiedpush` | **2** (Integration) | **2** | Sovereign Android UnifiedPush adapter reusing RFC 8030/8291 transport with mandatory connection-time IP pinning. |
| `packages/push-mqtt` | `@netscript/push-mqtt` | **2** (Integration) | **2 (opt)** | Aspire-orchestrated self-hosted MQTT/WS broker adapter + sequence ledger. |
| `packages/push-appwrite` | `@netscript/push-appwrite` | **2** (Integration) | **2 (opt)** | Thin bridge delegating native mobile push targets to Appwrite Messaging behind `PushProviderPort`. |

**Doctrine & Gate Registration Requirements:**
- Every new top-level `packages/*` and `plugins/*` directory with a `deno.json` MUST be registered in `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md` in the exact PR/slice that adds its `deno.json`, preserving `discoverDoctrineRoots()` 1:1 parity for `deno task arch:check`.
- Every `mod.ts` (including subpaths) stays at `<= 20` exported symbols (`F-5`) by organizing `./domain` and `./ports` into focused subpaths where needed.
- `R-PLUGIN-PARITY` checklist is mandatory before closing `#2890`: `verify-plugin.ts`, scaffolder golden tests, `plugin doctor`, contract-soundness test, and `scaffold.runtime` E2E gate (including background child `/health` returning HTTP 200 with `state: ready`, `registryReady: true`, `dependencyReady: true`).

#### Disposition of Tracking Issue `#2890` Open Questions & Pass-1 Design Locks

| Topic | Ratified Decision in Draft v2 |
| --- | --- |
| **Package naming** | `@netscript/plugin-notifications-core` + `plugins/notifications` + `@netscript/push-*` adapters (leaves clean room for future `#2892` `@netscript/channel-email` / `@netscript/channel-sms` adapters). |
| **Phase 1 store vs RFC 0019** | Phase 1 canary ships the 6 narrow Store Ports, **`InMemory`** (`./testing`), and **`@netscript/kv`** (`./kv`, working immediately in NetScript `0.0.11` & `scaffold.runtime` without waiting on RFC 0019 `0.1.0`). Multi-dialect Drizzle v1 store subpaths (`./database/{postgres,mysql,mssql,sqlite}`) are fully specified in §4.2.7 and wave-gated on RFC 0019's `defineDbSpace`. No Prisma adapter (obeying RFC 0019's No-Compatibility Law). |
| **Capability Inbox in Phase 1** | **Push-only in Phase 1** (capability grants enroll/inspect/revoke push bindings via `capabilityTargets.*`; authenticated Principals receive the full In-App Inbox + per-recipient SSE stream). Capability inbox can be added cleanly later without breaking existing routes. |
| **Snooze & outbox scheduling** | Persisted `nextAttemptAt: Temporal.Instant` on `NotificationOutboxStorePort` + `snoozedUntil: Temporal.Instant` on `NotificationInboxStorePort`, driven by `plugins/notifications`'s `withBackgroundProcessor` (and exported `defineJob().schedule()` factories for apps embedding into `@netscript/plugin-workers`, avoiding `@netscript/cron` / `CRON-SUBSYSTEM-DUP`). |
| **404 vs 410 retirement policy (Q1)** | `410` (and FCM `UNREGISTERED`) retires endpoint immediately via CAS on `(endpointId, generation)`. Bare `404` within `60 s` of endpoint registration is treated as transient; bare `404` after `60 s` moves endpoint to **`probation`** (still eligible for delivery) and retires on a second `404` at least `10 min` later with zero accepted sends in between (configurable per relay). |
| **Reserve `digestFrequency` now? (Q2)** | **No.** Do not ship a no-op preference field. Preferences documents carry `schemaVersion: 1` so future `#2894` digest scheduling adds a versioned category × channel schedule cleanly. |
| **Cross-tab SSE strategy (Q3)** | Per-tab SSE inside `dataSource.subscribe()` in Phase 1 (NOT inside L0 `useNotificationInbox`), paired with a `tenantKey + recipientKey`-scoped `BroadcastChannel` transmitting **notification IDs only** (closed on sign-out). Document HTTP/2 multiplexing requirement + polling fallback on HTTP/1.1 + sizing `RFC 0009` proxy `maxActiveReaders` (default 1,000) for `tabs × devices`; Web Locks leader election is a non-breaking Phase 2 optimization. |

---

### 4.2 Core Package: `@netscript/plugin-notifications-core`

#### 4.2.1 Subpath Export Map (F-5 Compliant: `<= 20` Exports Per Entrypoint)

```json
{
  "exports": {
    ".": "./mod.ts",
    "./domain/contract": "./src/domain/contract/mod.ts",
    "./domain/delivery": "./src/domain/delivery/mod.ts",
    "./domain/target": "./src/domain/target/mod.ts",
    "./ports/stores": "./src/ports/stores/mod.ts",
    "./ports/providers": "./src/ports/providers/mod.ts",
    "./ports/security": "./src/ports/security/mod.ts",
    "./contracts/v1": "./src/contracts/v1/mod.ts",
    "./application": "./src/application/mod.ts",
    "./kv": "./src/adapters/kv/mod.ts",
    "./sdk": "./src/sdk/mod.ts",
    "./devtools": "./src/devtools/mod.ts",
    "./testing": "./src/testing/mod.ts"
  }
}
```

#### 4.2.2 Locked Contract, Projection & Action Handler Signatures (`isolatedDeclarations`-Safe)

Uses the canonical `@standard-schema/spec` `StandardSchemaV1` interface (already pinned in `packages/plugin/deno.json` at `jsr:@standard-schema/spec@1.1.0`). Payload and action input schemas MUST be JSON-serializable round-trippable schemas (`StandardSchemaV1<TJson, TJson>` where input type equals output type).

```ts
import type { StandardSchemaV1 } from '@standard-schema/spec';

export type NotificationChannel = 'in_app' | 'push';
export type NotificationSeverity = 'info' | 'success' | 'warning' | 'urgent';

export interface NotificationActionDef<TInput = undefined> {
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'destructive';
  readonly confirm?: boolean;
  readonly input?: StandardSchemaV1<TInput, TInput>;
}

export type NotificationActionsMap = Readonly<Record<string, NotificationActionDef<unknown>>>;

export interface NotificationKindDef<
  TKind extends string = string,
  TCategory extends string = string,
  TPayload = unknown,
  TActions extends NotificationActionsMap = Readonly<Record<never, never>>,
> {
  readonly kind: TKind;
  readonly category: TCategory;
  readonly severity: NotificationSeverity;
  readonly payload: StandardSchemaV1<TPayload, TPayload>;
  readonly actions?: TActions;
}

/** Per-kind builder preserving both TPayload and per-action input types without erasure. */
export function defineNotificationKind<
  const TKind extends string,
  const TCategory extends string,
  TPayload,
  const TActions extends NotificationActionsMap = Readonly<Record<never, never>>,
>(
  def: NotificationKindDef<TKind, TCategory, TPayload, TActions>,
): NotificationKindDef<TKind, TCategory, TPayload, TActions>;

export interface NotificationCategoryDef {
  readonly label: string;
  readonly description?: string;
  readonly defaultChannels: readonly NotificationChannel[];
}

export interface NotificationContract<
  TCategories extends Readonly<Record<string, NotificationCategoryDef>> = Readonly<
    Record<string, NotificationCategoryDef>
  >,
  TKinds extends readonly NotificationKindDef<string, keyof TCategories & string, unknown, NotificationActionsMap>[] =
    readonly NotificationKindDef<string, string, unknown, NotificationActionsMap>[],
> {
  /** Monotonic contract schema version stamped onto persisted inbox items for evolution/migration. */
  readonly version: number;
  readonly categories: TCategories;
  readonly kinds: TKinds;
}

export function defineNotificationContract<
  const TCategories extends Readonly<Record<string, NotificationCategoryDef>>,
  const TKinds extends readonly NotificationKindDef<
    string,
    keyof TCategories & string,
    unknown,
    NotificationActionsMap
  >[],
>(
  def: NotificationContract<TCategories, TKinds>,
): NotificationContract<TCategories, TKinds>;
```

**`isolatedDeclarations` Authoring Rule (App vs Published JSR Package):**
- Inside application workspaces (`isolatedDeclarations` optional on user code), `export const appNotifications = defineNotificationContract(...)` infers the exact tuple type automatically.
- Inside published JSR packages (`isolatedDeclarations: true`), exported contracts MUST carry an explicit type annotation (or export a typed accessor/const type alias), matching NetScript's workspace rule documented in RFC 0019 §3.
- **Unknown-Kind Forward Compatibility:** On wire deserialization (`createPluginInboxDataSource`), every incoming item's `kind` and `payload` are validated at runtime against the matching `StandardSchemaV1` (supporting both sync and async `validate()`). Any unrecognized `kind` or mismatched `contractVersion` safely narrows to the explicit fallback discriminated union member:
  ```ts
  export interface UnknownInboxNotificationItem extends InboxNotificationItemBase {
    readonly kind: '__unknown__';
    readonly rawKind: string;
    readonly contractVersion: number;
    readonly payload: unknown;
  }
  ```
  guaranteeing sound runtime + compile-time narrowing with **zero** unchecked `as` casts.

**Server-Only Projections & Action Handlers (`defineNotificationProjections`, `defineNotificationActionHandlers`):**

```ts
export interface InAppProjection {
  readonly title: string;
  readonly body?: string;
  readonly href?: string;
  readonly icon?: string;
  readonly avatarUrl?: string;
  readonly groupKey?: string;
  readonly tags?: readonly string[];
}

/** Discriminated push projection ensuring Declarative Web Push carries required title & navigate. */
export type PushProjection =
  | {
      readonly mode: 'declarative';
      readonly title: string;
      /** Relative path (resolved against allowlisted appOrigin) or absolute HTTPS URL on appOrigin. */
      readonly navigate: string;
      readonly body?: string;
      readonly lang?: string;
      readonly tag?: string;
      /** Mapped to top-level `app_badge` in Declarative Web Push JSON. */
      readonly appBadge?: number;
      /** Omitted by default; set true only when SW mutation is explicitly required. */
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

export interface NotificationProjectionContext {
  readonly locale: string;
  readonly tenantKey: string;
  readonly now: Temporal.Instant;
  readonly notificationId: string;
}

export interface NotificationActionContext<TPayload, TInput> {
  readonly tenantKey: string;
  readonly principalId: string;
  readonly notificationId: string;
  readonly actionId: string;
  readonly actionIdempotencyKey: string;
  readonly payload: TPayload;
  readonly input: TInput;
  readonly now: Temporal.Instant;
}

export interface NotificationActionResult {
  readonly summary?: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

export type NotificationActionHandler<TPayload, TInput> = (
  ctx: NotificationActionContext<TPayload, TInput>,
) => Promise<NotificationActionResult> | NotificationActionResult;
```

Action invocation at the server gateway (`invokeAction`):
1. Verifies the authenticated principal owns `(tenantKey, notificationId)`.
2. Checks `actionIdempotencyKey` (replaying prior completed result on duplicate submission).
3. Validates `rawInput` asynchronously against the action's `StandardSchemaV1` (`await schema['~standard'].validate(rawInput)`).
4. Marks action `pending` → executes registered `NotificationActionHandler` → transitions to `completed` or `failed` → publishes `notification.action_updated` on the principal's SSE stream.

#### 4.2.3 Normalized Endpoint vs Owner Binding Model & State Transitions

To eliminate cross-grant generation collisions and support clean browser `unsubscribe()` signaling, push delivery storage is normalized into **two** distinct entities:

```ts
export const DEFAULT_TENANT_KEY = '__default__' as const;

export type PushEndpointStatus = 'active' | 'probation' | 'retired';
export type NotificationBindingStatus = 'active' | 'revoked';

/** Transport-level push endpoint record owned by a tenant + provider + address digest. */
export interface PushEndpointRecord<TAddress = unknown> {
  readonly id: string;
  /** Non-null tenant key (DEFAULT_TENANT_KEY for single-tenant apps; prevents SQL NULL uniqueness bugs). */
  readonly tenantKey: string;
  readonly provider: string;
  /** SHA-256 hex digest of canonical endpoint URL or device token. */
  readonly addressDigest: string;
  /** Monotonic positive integer minted by PushEndpointStore CAS on registration/rotation. */
  readonly generation: number;
  readonly address: TAddress;
  readonly status: PushEndpointStatus;
  readonly consecutive404Count: number;
  readonly first404At?: Temporal.Instant;
  readonly last404At?: Temporal.Instant;
  readonly lastAcceptedAt?: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Authorization-level binding connecting an owner (principal or capability grant) to an endpoint. */
export interface NotificationBindingRecord {
  readonly id: string;
  readonly tenantKey: string;
  readonly endpointId: string;
  readonly owner:
    | {
        readonly type: 'principal';
        readonly principalId: string;
        readonly sessionId?: string;
        /** Fast-path upper bound only; live authority is verified via TargetAuthorityVerifierPort. */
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

export interface RevokeBindingResult {
  readonly revoked: boolean;
  /** When 0, browser clients may safely call pushSubscription.unsubscribe(). */
  readonly remainingActiveBindingsOnEndpoint: number;
}
```

**Push Endpoint State-Transition Table:**

| Current Status | Event | Next Status | Side Effects |
| --- | --- | --- | --- |
| *(none)* | Register new `(tenantKey, provider, addressDigest)` | `active` (`generation = 1`) | Mint fresh endpoint row + owner binding row. |
| `active` / `probation` | Register another grant on identical live `addressDigest` | *(unchanged; same `generation`)* | Add new `NotificationBindingRecord` pointing to existing `endpointId`. |
| `retired` | Re-register same `addressDigest` (e.g. token recycled) | `active` (`generation = prev + 1`) | Reset `consecutive404Count = 0`; old generation's delayed `410`s fail CAS. |
| `active` | Relay returns `410` / FCM `UNREGISTERED` / APNs `Unregistered` (matching `generation`) | `retired` | Atomic CAS on `(endpointId, expectedGeneration)`; stops delivery for all bindings on that dead endpoint. |
| `active` | Bare `404` within `60 s` of `createdAt` | `active` | Treated as transient relay propagation delay; no strike. |
| `active` | Bare `404` after `60 s` of `createdAt` | `probation` | `consecutive404Count = 1`, `first404At = last404At = now`. **Still eligible for delivery.** |
| `probation` | Relay accepts a delivery (`200`/`201`/`202`) | `active` | Reset `consecutive404Count = 0`, clear `first404At`/`last404At`, set `lastAcceptedAt = now`. |
| `probation` | Second bare `404` with `now - last404At >= 10 min` and no `lastAcceptedAt > first404At` | `retired` | Atomic CAS on `(endpointId, expectedGeneration)`. |
| `probation` | Credential-outage breaker closes (restoration sweep) | `active` | Clears probation strikes incurred during the open credential-outage window. |
| `active` / `probation` | Owner revokes binding (`revokeBinding`) | *(endpoint unchanged)* | Binding becomes `revoked`; returns `remainingActiveBindingsOnEndpoint`. Client calls `unsubscribe()` **only** if `0`. |

**Authority & Security Ports (`./ports/security`):**

```ts
export interface TargetAuthorityVerifierPort {
  /** Authoritative check executed before push dispatch; sessionExpiresAt is only a fast-path cap. */
  verifyBindingAuthority(
    binding: NotificationBindingRecord,
    now: Temporal.Instant,
  ): Promise<
    | { readonly authorized: true; readonly effectiveExpiresAt?: Temporal.Instant }
    | { readonly authorized: false; readonly reason: 'session_revoked' | 'session_expired' | 'membership_removed' | 'grant_revoked' }
  >;
}

export interface CapabilityProofVerifierPort {
  /** Verifies a fresh capability POST proof (signed grant + nonce/short expiry; replay-bounded). */
  verifyCapabilityProof(input: {
    readonly tenantKey: string;
    readonly capabilityScope: string;
    readonly proof: string;
    readonly nonce?: string;
    readonly now: Temporal.Instant;
  }): Promise<
    | { readonly valid: true; readonly grantId: string; readonly grantExpiresAt?: Temporal.Instant }
    | { readonly valid: false; readonly reason: 'invalid_proof' | 'expired_proof' | 'replayed_proof' }
  >;
}

export interface TenantSchedulePort {
  /** Optional tenant-level staffed-hours schedule (distinct from individual user quiet-hours preferences). */
  getStaffedHoursSchedule(
    tenantKey: string,
    category?: string,
  ): Promise<DeliveryWindowSchedule | undefined>;
}

export interface RecipientPresencePort {
  /** Optional presence check enabling visible_surface_suppressed before push dispatch. */
  isSurfaceVisible(scope: {
    readonly tenantKey: string;
    readonly principalId: string;
    readonly href?: string;
    readonly now: Temporal.Instant;
  }): Promise<boolean>;
}

export interface NotificationRateBudgetPort {
  /** Enforces per-recipient rolling & per-tenant daily caps (aligned with RFC 0008 rolling quotas). */
  checkAndConsume(input: {
    readonly tenantKey: string;
    readonly recipientKey: string;
    readonly channel: NotificationChannel;
    readonly now: Temporal.Instant;
  }): Promise<{ readonly allowed: true } | { readonly allowed: false; readonly retryAfter?: Temporal.Duration }>;
}
```

When `@netscript/plugin-auth` is installed, `plugins/notifications` subscribes to `@netscript/plugin-auth-core/streams` session-revocation events to immediately revoke matching `sessionId` bindings and exposes `refreshSessionBinding(bindingId, newExpiresAt)` for sliding-session renewals.

#### 4.2.4 Temporal Clock, Quiet/Staffed Hours & Safe TTL Clamping

All server/worker code uses native `Temporal` with an injected `NotificationClockPort { now(): Temporal.Instant }` and zero ambient `Date`.

**Deterministic DST Boundary Resolution & Window Evaluation (`evaluateDeliveryWindow`):**
- Schedules are validated at **authoring/save time** (returning warnings/errors for wall times that fall in DST transitions).
- At **runtime**, `evaluateDeliveryWindow` expands recurring weekly open intervals across yesterday, today, and tomorrow in the schedule's IANA `timeZone`, subtracts half-open closure/holiday intervals, intersects optional bounds (e.g. `[08:00, 19:00)`), and resolves DST transitions deterministically without throwing unhandled `RangeError`s:
  - **Window start** in a spring-forward gap → `disambiguation: 'later'` (never opens early);
  - **Window end** in a spring-forward gap or fall-back overlap → `disambiguation: 'earlier'` (strict cutoff never overruns closing time);
  - Explicit `strictDstReject: true` opt-in catches `RangeError` and returns `{ state: 'invalid_schedule' }`, mapping cleanly to `outcome: 'suppressed', reason: 'schedule_invalid'`.
- **Two Explicit Window States:**
  1. **Currently outside an open window (`state === 'closed'`):** If `deferOutsideWindow: true` and `nextOpenAt` is strictly before `expiresAt`, persist outbox `nextAttemptAt = nextOpenAt` (re-evaluating schedule, preferences, and authority at release time); otherwise suppress with `reason: 'quiet_hours'`.
  2. **Currently inside an open window (`state === 'open', windowEnd`):** Compute clamped `ttlSeconds` immediately before every attempt:
     ```ts
     // Safe Temporal arithmetic: Temporal.Instant has no .epochSeconds property!
     const deadline = earliestInstant([
       windowEnd,
       envelope.expiresAt,
       authority.effectiveExpiresAt,
       envelope.ttl ? now.add(envelope.ttl) : undefined,
     ]);
     const remainingSeconds = deadline ? now.until(deadline).total('seconds') : DEFAULT_PUSH_TTL_SECONDS;
     const rawTtl = Math.floor(remainingSeconds - transitSkewAllowanceSeconds);
     const clampedTtl = Math.min(rawTtl, providerMaxTtlSeconds); // e.g. 2_419_200 s
     if (!Number.isSafeInteger(clampedTtl) || clampedTtl <= 0) {
       return { status: 'suppressed', reason: 'ttl_expired' };
     }
     ```
  - **Locale Resolution Chain:** `send.locale ?? recipientPreferences.locale ?? tenantDefaultLocale ?? 'en'`.
  - **Residual Relay Truth:** A clamped message that expires inside an external push relay while a device is offline is intentionally dropped by the relay and is **never** resent; per RFC 8030 §§5.2–5.4, no Web Push transport can guarantee an OS lock-screen display instant after transit begins.

#### 4.2.5 Open `PushProviderPort`, Standardized Outcomes & Retry Matrix

`PushProviderPort` is an **open, schema-validated registry** — core never hard-codes Phase 2 or third-party provider unions, and adapters receive only the validated `address` + `endpointGeneration` (never full owner/tenant records):

```ts
export type PushUrgency = 'very-low' | 'low' | 'normal' | 'high';

export interface PushDispatchEnvelope<TAddress = unknown> {
  readonly deliveryId: string;
  readonly idempotencyKey: string;
  readonly address: TAddress;
  readonly endpointGeneration: number;
  readonly payload: PushProjection;
  /** Guaranteed safe positive integer > 0. */
  readonly ttlSeconds: number;
  readonly urgency: PushUrgency;
  /** Pending-message replacement key (RFC 8030 Topic / FCM collapse_key / apns-collapse-id). */
  readonly collapseKey?: string;
  readonly correlationId?: string;
}

export interface PushProviderHealth {
  readonly ok: boolean;
  readonly provider: string;
  readonly details?: string;
}

export interface PushProviderPort<TAddress = unknown> {
  readonly provider: string;
  /** Validates and normalizes provider-specific target addresses at registration & dispatch. */
  readonly addressSchema: StandardSchemaV1<TAddress, TAddress>;
  /** Optional async cryptographic/structural validation executed at registration (e.g. trial P-256 ECDH). */
  validateAddress?(address: TAddress): Promise<{ readonly valid: true; readonly addressDigest: string } | { readonly valid: false; readonly reason: string }>;
  send(request: PushDispatchEnvelope<TAddress>, signal?: AbortSignal): Promise<DeliveryOutcome>;
  health?(): Promise<PushProviderHealth>;
}

export type DeliveryOutcome =
  | {
      readonly status: 'accepted';
      readonly provider: string;
      readonly httpStatus: number;
      readonly providerMessageId?: string;
      readonly relayOrigin: string;
      readonly acceptedAt: Temporal.Instant;
    }
  | {
      readonly status: 'unregistered';
      readonly provider: string;
      readonly httpStatus: number;
      readonly reasonCode: string;
      readonly relayOrigin: string;
      readonly endpointGeneration: number;
    }
  | {
      readonly status: 'probation';
      readonly provider: string;
      readonly httpStatus: number;
      readonly reasonCode: string;
      readonly relayOrigin: string;
      readonly endpointGeneration: number;
    }
  | {
      readonly status: 'rate_limited';
      readonly provider: string;
      readonly httpStatus: 429;
      /** Optional: relays may omit Retry-After; worker falls back to exponential backoff. */
      readonly retryAfter?: Temporal.Duration;
      readonly relayOrigin: string;
    }
  | {
      readonly status: 'payload_too_large';
      readonly provider: string;
      /** Omitted when rejected pre-network by local byte-budget validation. */
      readonly httpStatus?: 413;
      readonly actualBytes: number;
      readonly maxBytes: number;
    }
  | {
      readonly status: 'invalid_target' | 'invalid_config';
      readonly provider: string;
      readonly reasonCode: string;
      readonly attribution: 'target' | 'credential' | 'payload';
      readonly httpStatus?: number;
      readonly relayOrigin?: string;
    }
  | {
      readonly status: 'transient_error';
      readonly provider: string;
      readonly reasonCode: string;
      readonly httpStatus?: number;
      readonly relayOrigin?: string;
    }
  | {
      readonly status: 'ambiguous_outcome';
      readonly provider: string;
      readonly reasonCode: 'connection_reset_after_write' | 'response_timeout' | 'aborted' | 'http_500' | 'http_502' | 'http_504';
      readonly httpStatus?: number;
      readonly relayOrigin?: string;
    }
  | {
      readonly status: 'suppressed';
      readonly reason:
        | 'quiet_hours'
        | 'ttl_expired'
        | 'schedule_invalid'
        | 'preference_opted_out'
        | 'actor_excluded'
        | 'visible_surface_suppressed'
        | 'session_or_grant_expired'
        | 'circuit_open'
        | 'rate_budget_exceeded';
    };
```

**Complete Failure & Retry Classification Matrix:**

| Transport / Relay Condition | Outcome Status | Attribution | Default Retry Policy |
| --- | --- | --- | --- |
| Web Push `200`/`201`/`202`; FCM `200` | `accepted` | — | Terminal success (clears probation). |
| DNS failure, TCP connect refused, TLS handshake error (pre-write) | `transient_error` | — | **Retry** with exponential backoff within `D`. |
| HTTP `503 Service Unavailable`; FCM `UNAVAILABLE` / `INTERNAL` | `transient_error` | — | **Retry** with exponential backoff within `D`. |
| HTTP `429` / FCM `QUOTA_EXCEEDED` | `rate_limited` | — | **Retry** after `Retry-After` (numeric or pure-Temporal IMF-fixdate) or exponential backoff within `D`. |
| HTTP `500`/`502`/`504`, post-write TCP reset, response timeout, abort | `ambiguous_outcome` | — | **0 automatic retries** by default (1 debit); retry only if `allowAmbiguousRetry: true`. |
| Web Push `410`; FCM `errorCode === 'UNREGISTERED'` (even on HTTP 404); APNs `Unregistered` | `unregistered` | `target` | Terminal; CAS retire endpoint `(endpointId, generation)`. |
| Web Push bare `404` | `probation` | `target` | Transient if `< 60 s` old; else probation → retire on 2nd `404` `>= 10 min` later with no `accepted` between. |
| Web Push `413` or pre-network `> 4096 B` total wire body | `payload_too_large` | `payload` | Terminal; never retires endpoint. |
| Web Push `400`; FCM `INVALID_ARGUMENT`; APNs `BadDeviceToken` | `invalid_target` | `payload` / `target` | Terminal; never retires endpoint on payload error. |
| FCM `SENDER_ID_MISMATCH`; Web Push `401`/`403` `VapidPkHashMismatch` on old key | `invalid_target` | `target` | Marks binding/endpoint invalid without tripping global breaker. |
| Local signing failure; FCM `THIRD_PARTY_AUTH_ERROR`; corroborated `401`/`403` on active key | `invalid_config` | `credential` | Feeds scoped `(provider, relayOrigin, keyVersion)` breaker in `@netscript/kv`. |

**Scoped Circuit Breaker (`@netscript/kv` Shared State):**
- Keyed by `(provider, relayOrigin, keyVersion)` inside `@netscript/kv` so API, workers, and `/health` share state across processes.
- Trip threshold = `Math.min(configuredThreshold /* default 3 */, Math.max(1, activeEndpointsInScope))` — ensuring small 1–2 device tenants still trip cleanly on credential outages instead of silently dying.
- Only `credential`-attributed refusals feed the breaker; healthy sibling relays and In-App Inbox stay unaffected. When the breaker transitions `half_open → closed`, endpoints placed on probation during the open window are restored to `active`.

#### 4.2.6 Six Narrow Store Ports, Unified Idempotency & Transactional Outbox

All store ports use non-null `tenantKey: string` (`DEFAULT_TENANT_KEY` for single-tenant apps):

1. **`NotificationInboxStorePort`:** `append`, `list` (with opt-in `includeCounts?: boolean`, default `false` on cursor pages so scrolling does not execute 4 counts per page!), `getCounts`, `getById`, `markSeen`, `markRead`, `markUnread`, `markAllRead`, `archive`, `unarchive`, `archiveAllRead`, `snooze`, `unsnooze`, `claimDueSnoozes(now, limit, leaseDuration)`, `recordActionState`, `deleteByRetention`, `eraseRecipient`.
   - **Inbox State Machine (`read × archived × snoozed`):**
     - `all` tab: `archivedAt == null && snoozedUntil == null`
     - `unread` tab: `archivedAt == null && snoozedUntil == null && readAt == null`
     - `snoozed` tab: `archivedAt == null && snoozedUntil != null`
     - `archived` tab: `archivedAt != null`
     - Archiving clears `snoozedUntil`; snoozing clears `archivedAt`; **snooze resurfacing** clears `snoozedUntil` AND resets `readAt = null` (so resurfaced items re-enter `unread` and bump unread badge counts).
2. **`NotificationTargetStorePort`:** `registerEndpointAndBinding`, `listActiveBindingsForOwner`, `listBindingsByDevice`, `refreshSessionBinding`, `recordEndpointAccepted`, `recordEndpoint404`, `retireEndpointIfGenerationMatches(endpointId, expectedGeneration, reasonCode, at)`, `restoreProbationEndpoints(scope, since)`, `revokeBinding(scope, bindingId, at)` → `RevokeBindingResult`, `eraseRecipient`.
3. **`NotificationTopicStorePort`:** `upsertTopic`, `deleteTopic`, `subscribe`, `unsubscribe`, `listSubscribers` (cursor-paginated), `listTopicsForSubscriber`, `eraseRecipient` (removes all topic subscriptions for a recipient).
4. **`NotificationPreferenceStorePort`:** `getPreferences(scope)` (`schemaVersion: 1`, `locale?`, `globalMuted`, `channels`, `categories`, `quietHours?`, `version`), `updatePreferences(scope, patch, expectedVersion, updatedAt)`, `eraseRecipient`.
5. **`NotificationOutboxStorePort`:** Unified transactional idempotency & delivery queue:
   - `claimOperation(tenantKey, idempotencyKey, leaseUntil, now)` → `'claimed' | 'completed' | 'in_progress'` (matching `WorkerIdempotencyPort` lease semantics so a crash after claim never silently loses the notification on retry!), `completeOperation` / `failOperation`,
   - `enqueueIntents(intents[])` (atomic with inbox append inside the same store transaction where supported, or reconciled via `reconcilePendingOperations`), where each intent carries deterministic `deliveryId = sha256(notificationId + ':' + endpointId + ':' + generation)` and persisted `nextAttemptAt: Temporal.Instant` (handling both `Retry-After` and quiet-hours deferral without requiring dynamic worker retry delays!),
   - `enqueueFanoutExpansion({ tenantKey, topicKey, notificationInput, cursor? })` (processed by `notifications.fanout.expand` job in bounded pages so large topics never expand synchronously inside `send()`),
   - `claimDueIntents(now, limit, leaseDuration)`, `rescheduleIntent(deliveryId, nextAttemptAt, attemptCount)`, `settleIntent(deliveryId, outcome)`.
6. **`NotificationLedgerStorePort`:** `appendAttempt(entry)` (redacted immutable record), `listAttempts(filter)`, `deleteByRetention(olderThan, limit)` (retention pruning only; ledger rows store salted recipient digests, never raw PII, so compliance erasure drops recipient rows in ports 1–4 while preserving anonymized audit integrity).

#### 4.2.7 Phase 1 KV Store vs Wave-Gated RFC 0019 Drizzle v1 Store

- **Phase 1 Canary Reference Stores (immediately shippable on NetScript `0.0.11`):**
  1. `InMemoryNotificationStores` (`@netscript/plugin-notifications-core/testing`) — zero external dependencies, passes `verifyNotificationStoreConformance`.
  2. `KvNotificationStores` (`@netscript/plugin-notifications-core/kv`) — backed by `@netscript/kv` (`KvStore`, supporting Deno KV, Redis, and Memory adapters with atomic CAS commits), matching `plugins/auth`'s KV-first default so `plugins/notifications` installs and passes `scaffold.runtime` cleanly in `0.0.11` with zero dependency on unshipped RFC 0019 waves.
- **Wave-Gated Drizzle v1 SQL Store (`RFC 0019`, lands when `defineDbSpace` & `withDatabaseSpaces` ship in `0.1.0`):**
  - Published as per-dialect subpaths (`@netscript/plugin-notifications-core/database/{postgres,mysql,mssql,sqlite}`) compatible with `netscript plugin db emit` and registered as `ns_notifications` in RFC 0019's plugin × engine matrix.
  - Uses exclusive PostgreSQL schema `pgSchema('ns_notifications')` (`inbox`, `endpoints`, `bindings`, `topics`, `topic_subscribers`, `preferences`, `outbox`, `idempotency`, `ledger`) and `ns_notifications__*` prefixed table names on MySQL/MSSQL/SQLite.
  - Uses portable indexes across all 4 dialects (no MySQL-incompatible partial `WHERE` clauses — uses composite `(tenant_key, recipient_key, archived_flag, snoozed_flag, created_at DESC)` and `(snoozed_flag, snoozed_until)` indexes, with engine-specific `FOR UPDATE SKIP LOCKED` on PG/MySQL, `UPDLOCK, READPAST` on MSSQL, and atomic lease CAS on SQLite for `claimDueSnoozes` & `claimDueIntents`).
  - Cross-tenant background sweeps (`claimDueSnoozes`, `claimDueIntents`, `deleteByRetention`) explicitly acquire RFC 0019's `SystemDbCapability` under tenant RLS.
  - Supports optional `TargetSecretCipherPort` for at-rest encryption of push endpoint keys/tokens (explicitly documenting symmetric DB-dump protection vs asymmetric write-only envelope custody).

#### 4.2.8 Locked oRPC v1 Contract (`@netscript/plugin-notifications-core/contracts/v1`)

Conforms strictly to `R-PLUGIN-SEAM` (`@netscript/plugin/contract-base`), `RFC 0012`, `RFC 0013`, and `--isolatedDeclarations` (zero erasure casts, non-double-versioned paths because `mountPluginContract` prefixes `/${version}/${namespace}`):

```ts
import { oc } from '@orpc/contract';
import type {
  AnySchema,
  ContractProcedureBuilderWithInputOutput,
  ContractProcedureBuilderWithOutput,
  ErrorMap,
  MergedErrorMap,
  Schema,
} from '@orpc/contract';
import { implement } from '@orpc/server';
import type { NetScriptProcedureMeta } from '@netscript/contracts';
import {
  BASE_PLUGIN_CONTRACT_ROUTES,
  type BasePluginContract,
  type BasePluginDescribeRoute,
} from '@netscript/plugin/contract-base';

type Route<TIn extends AnySchema, TOut extends AnySchema> =
  ContractProcedureBuilderWithInputOutput<TIn, TOut, BaseErrors, NetScriptProcedureMeta>;

type NotificationsDescribeRoute = ContractProcedureBuilderWithOutput<
  Schema<unknown, unknown>,
  NonNullable<BasePluginDescribeRoute['~orpc']['outputSchema']>,
  BasePluginDescribeRoute['~orpc']['errorMap'],
  NetScriptProcedureMeta
>;

export interface NotificationsContractDefinitionShape extends Omit<BasePluginContract, 'describe'> {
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
  // Principal Push Bindings (authentication: 'required')
  readonly registerTarget: Route<typeof RegisterTargetInputSchema, typeof TargetBindingOutputSchema>;
  readonly listTargets: Route<typeof EmptyInputSchema, typeof ListTargetsOutputSchema>;
  readonly revokeTarget: Route<typeof RevokeTargetInputSchema, typeof RevokeBindingOutputSchema>;
  readonly sendTestTarget: Route<typeof IdInputSchema, typeof DeliveryOutcomeOutputSchema>;
  // Capability Push Bindings (authentication: 'none' + rate-limited + mandatory CapabilityProofVerifierPort)
  readonly capabilityTargetStatus: Route<typeof CapabilityStatusInputSchema, typeof CapabilityStatusOutputSchema>;
  readonly capabilityTargetRegister: Route<typeof CapabilityRegisterInputSchema, typeof TargetBindingOutputSchema>;
  readonly capabilityTargetRevoke: Route<typeof CapabilityRevokeInputSchema, typeof RevokeBindingOutputSchema>;
  // Internal / Scoped Dispatch & Inspection (authentication: 'required', audience: 'internal' + scopes)
  readonly dispatch: Route<typeof DispatchInputSchema, typeof DispatchOutputSchema>;
  readonly upsertTopic: Route<typeof UpsertTopicInputSchema, typeof AckOutputSchema>;
  readonly subscribeTopic: Route<typeof TopicMemberInputSchema, typeof AckOutputSchema>;
  readonly unsubscribeTopic: Route<typeof TopicMemberInputSchema, typeof AckOutputSchema>;
  readonly listLedger: Route<typeof ListLedgerInputSchema, typeof ListLedgerOutputSchema>;
}

export const notificationsContract: NotificationsContractDefinitionShape = {
  describe: BASE_PLUGIN_CONTRACT_ROUTES.describe.meta({ access: { authentication: 'none' } }),
  // Routes mounted at /inbox, /inbox/counts, /inbox/seen, /inbox/read, /inbox/unread,
  // /inbox/read-all, /inbox/archive, /inbox/unarchive, /inbox/snooze, /inbox/unsnooze,
  // /inbox/actions, /preferences, /targets, /targets/revoke, /targets/test,
  // /capability/targets/status, /capability/targets/register, /capability/targets/revoke,
  // /dispatch, /topics, /topics/subscribe, /topics/unsubscribe, /ledger
  /* ... */
};

export const notificationsContractV1: ReturnType<
  typeof implement<NotificationsContractDefinitionShape>
> = implement(notificationsContract);
```

- **Capability Route Hardening:** All three `/capability/targets/*` routes declare `withProcedureRateLimit` (`RFC 0012`), enforce hard binding caps (default max `5` active bindings per capability grant, `20` per principal), and require fresh proof verification via `CapabilityProofVerifierPort` before any store write.
- **Internal Routes:** `dispatch`, `upsertTopic`, `subscribeTopic`, `unsubscribeTopic`, and `listLedger` declare `authentication: 'required'` + `audience: 'internal'` + explicit authorization scopes (`notifications:send`, `notifications:topics:write`, `notifications:inspect`) — never combining `audience: 'internal'` with `authentication: 'none'`.

#### 4.2.9 Per-Recipient SSE Streams (`RFC 0009`) & Background Processing

- **Per-Recipient SSE Stream Paths:** Each principal's inbox events publish to an isolated Durable Streams path `notifications/inbox/{tenantKey}/{recipientKey}` (where `recipientKey = sha256(principalId)`), never a shared global stream. `createNetScriptStreamProxy` (`RFC 0009`) binds `resolvePath` strictly from the verified session/principal grant and re-checks authorization periodically, closing immediately on sign-out/revocation.
- **Fetch-Based SSE Client (`@netscript/plugin-notifications-core/sdk`):** Because native browser `EventSource` cannot send custom `Authorization: Bearer` headers, the SDK ships a tiny `fetch`-based `ReadableStream` SSE client supporting both `credentials: 'include'` (cookie auth) and `Authorization: Bearer` headers, automatic `Last-Event-ID` reconnection with bounded jittered backoff, and graceful polling fallback on HTTP/1.1 or restricted networks.
- **Background Processor & Worker Integration:** `plugins/notifications` uses `definePlugin(...).withBackgroundProcessor(...)` (an existing `@netscript/plugin` axis, serving `/health` with `state: ready`, `registryReady: true`, `dependencyReady: true`) to run the three loops (`outbox.deliver`, `fanout.expand`, `snooze.resurface` + `retention.prune`) out of the box, AND exports `createNotificationWorkerJobs()` (`defineJob().schedule(...)`) for applications that prefer hosting those jobs inside `@netscript/plugin-workers`.

---

### 4.3 Thin First-Party Push Provider Adapters (Archetype 2)

#### 4.3.1 Shared Security & Transport Hardening Contract

Every `@netscript/push-*` adapter enforces:
1. **Pure WebCrypto + Hardened `fetch`:** Uses `crypto.subtle` and an injectable `fetch` port (`redirect: 'error'`, `AbortSignal` timeout default `10_000 ms`, `64 KiB` response read cap).
2. **Egress & SSRF Validation:** `https:` only (port `443`), zero userinfo/fragments, reject raw IP literals / RFC 1918 / loopback / link-local / CGNAT / metadata ranges, explicit **DNS label-boundary suffix matching** (e.g. `*.push.apple.com` matches `api.push.apple.com` and `web.push.apple.com` on `.` label boundaries, never bare `*` and never `evilpush.apple.com`). Loopback test dialers are physically separate test-only factories and rejected by production config validators.
3. **Scoped Deno Permissions & Zero Secret Leaks:** Runs under narrow `--allow-net=<hosts>` and `--allow-env=<keys>` with zero `Object.keys(process.env)` calls and zero raw endpoints, tokens, keys, JWTs, `Location` headers, or raw provider bodies in logs/errors/telemetry.
4. **Injected `Temporal.Instant` Clock:** Zero ambient `Date`.

#### 4.3.2 Phase 1 Adapter: `@netscript/push-webpush` (Zero Production npm Dependencies)

- **RFC 8291 (`aes128gcm`) Payload Encryption:**
  - Validates `p256dh` decodes to **exact 65 bytes** starting with `0x04` AND runs a **trial `crypto.subtle.deriveBits`** against an ephemeral P-256 key at registration (`validateAddress`) to prove the point lies on the NIST P-256 curve (because WebCrypto `importKey('raw', ...)` accepts off-curve and 33-byte compressed points until `deriveBits` executes!). Send-time `deriveBits` `TypeError` maps cleanly to `invalid_target`.
  - Validates `auth` decodes to **exact 16 bytes**.
  - Generates a fresh ephemeral P-256 ECDH key pair and fresh 16-byte CSPRNG salt per message (injectable only in an internal test helper for RFC 8291 Appendix A verification).
  - Derives IKM via HKDF-SHA-256 (`salt = auth_secret`, `info = "WebPush: info\0" || ua_public || as_public`, `L = 32`), then derives CEK (`salt = message_salt`, `ikm = IKM`, `info = "Content-Encoding: aes128gcm\0"`, `L = 16`) and 12-byte nonce (`salt = message_salt`, `ikm = IKM`, `info = "Content-Encoding: nonce\0"`, `L = 12`).
  - Frames `aes128gcm` header (`salt (16) || rs (4, uint32be 4096) || idlen (1, 65) || as_public (65)` = 86 bytes) + AES-128-GCM ciphertext of `plaintext || 0x02` (+ optional padding) + 16-byte auth tag.
  - Enforces RFC 8291's **4096-byte total wire body** limit (86-byte header + 1-byte delimiter + 16-byte tag = **3993 bytes max plaintext + padding**; default safety cap `3072` bytes plaintext), returning `payload_too_large` pre-network when exceeded.
  - **Conformance Gate:** Reproduces RFC 8291 Appendix A's exact **144-byte** wire body (SHA-256 `f976e174457c5111a0b05234e648bc012cb1e2b37949afce4d7b1e84752953c7`).
- **RFC 8292 (VAPID) ES256 Signing & Key Rotation:**
  - Ships `generateVapidKeyPair()` and `importVapidKeyPair()` supporting JWK, PKCS#8 PEM, and raw 32-byte private / 65-byte uncompressed public base64url keys.
  - Builds JWT `{"typ":"JWT","alg":"ES256"}` + `{"aud": origin, "exp": expEpochSeconds, "sub": subject}` with default `exp = now + 12h` (hard cap `<= 24h` minus skew margin via `Temporal.Instant`), caches signed JWTs in memory per `(aud, vapidKeyVersion)` with early refresh (`5 min` before expiry), and signs with P-256 ECDSA SHA-256 producing a 64-byte IEEE P1363 signature (`Authorization: vapid t=..., k=...`).
  - **Rotation Caveat Documented:** Multi-version key rings (`vapidKeys[vapidKeyVersion]`) allow overlapping delivery to legacy subscriptions while new subscriptions enroll under the new public key — rotating the VAPID public key requires browser clients to re-subscribe with the new `applicationServerKey`, which mints a new push endpoint for that browser.
- **RFC 8030 & Declarative Web Push (`web_push: 8030`):**
  - Always sends `Content-Encoding: aes128gcm` and `Content-Type: application/octet-stream` (never `application/notification+json`), `TTL`, `Urgency`, and optional `Topic` (`<= 32` URL-safe base64 chars).
  - For `mode: 'declarative'`, resolves relative `navigate` against configured allowlisted `appOrigin`, serializes `{"web_push":8030,"notification":{"title":...,"body":...,"lang":...,"tag":...,"navigate":"https://..."},"app_badge":...}` (omitting `mutable` unless `true`).
  - Default curated relay allowlist (label-boundary suffix rules): `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.push.apple.com`, `*.notify.windows.com`.
  - **Cross-Browser Service Worker Reality:** While Safari 18.4+ supports Declarative Web Push without invoking a Service Worker, Chromium and Firefox still require an active registered Service Worker for `PushManager.subscribe()`. Therefore the scoped zero-PII Service Worker starter is enabled by default whenever `webpush` is configured.

#### 4.3.3 Phase 1 Adapter: `@netscript/push-fcm` (Supersedes `#2398`)

- **Pure WebCrypto OAuth2 Token Exchange:** Parses PKCS#8 RSA private key from service account (`@netscript/config` / `*_FILE`), signs RS256 JWT (`iss: client_email`, `scope: https://www.googleapis.com/auth/firebase.messaging`, `aud: https://oauth2.googleapis.com/token`, `iat`/`exp` from injected `Temporal.Instant`), exchanges with `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer` against `https://oauth2.googleapis.com/token` (explicitly included in FCM egress allowlist alongside `https://fcm.googleapis.com`), caches access token in memory with `300 s` early-refresh skew + single-flight coalescing, and performs **one** forced token refresh + retry on HTTP `401`.
- **Payload & Outcome Mapping:** Maps `token` (opaque string — supporting FCM registration tokens and transitional FIDs without inventing a non-existent `fid` field), `notification` (omitted when `silent: true`), `data`, `android` (`ttl`, `collapse_key`, `priority`, `notification.channel_id`, `notification.tag`), `webpush.headers` (`TTL`, `Urgency`, `Topic`), and `apns`. Inspects `error.details[].errorCode` **before** HTTP status (`UNREGISTERED` arrives as HTTP 404 → `unregistered`; `SENDER_ID_MISMATCH` → `invalid_target` [target]; `THIRD_PARTY_AUTH_ERROR` → `invalid_config` [credential]; `INVALID_ARGUMENT` → `invalid_target` [payload, never retires target]; `QUOTA_EXCEEDED` → `rate_limited`; `UNAVAILABLE`/`INTERNAL` → `transient_error`).

#### 4.3.4 Phase 2 Adapters (Plugged Into Open `PushProviderPort` Registry)

- **`@netscript/push-apns`:** Apple APNs HTTP/2 `.p8` ES256 (50-min cached provider token, `apns-expiration`, `apns-collapse-id`, `apns-push-type`, `apns-priority`; maps `Unregistered` → `unregistered`, `BadDeviceToken` → `invalid_target` [never conflating sandbox/prod environment mismatch with unregistration], `ExpiredProviderToken` → single token refresh + retry).
- **`@netscript/push-unifiedpush`:** Reuses `@netscript/push-webpush` RFC 8030/8291 encryption over user-chosen UnifiedPush distributors with **mandatory connection-time IP pinning** (custom DNS-resolved IP verification against RFC 1918/loopback/link-local/metadata ranges before connect, closing the DNS-rebinding TOCTOU gap for untrusted user-supplied distributor hosts).
- **`@netscript/push-mqtt` & `@netscript/push-appwrite` *(optional)*:** Plug cleanly into the exact same `PushProviderPort` registry.

---

### 4.4 Thin Delivery Plugin: `plugins/notifications` (Archetype 5)

Mirroring `plugins/auth` and `plugins/workers`:
- Uses ONLY existing `@netscript/plugin` builder methods:
  - `definePlugin('@netscript/plugin-notifications', VERSION)`
  - `.withService({ name: 'notifications-api', entrypoint: './services/src/main.ts' })` (via `createPluginService`)
  - `.withBackgroundProcessor({ name: 'notifications-processor', entrypoint: './processor/src/main.ts' })` (serving `/health` with `state: ready`, `registryReady: true`, `dependencyReady: true`)
  - `.withContractVersions([{ version: 'v1', loader: './contracts/v1/mod.ts' }])`
  - `.withSdkClients(...)` (`RFC 0001`)
  - `.withStreamTopics([{ name: 'notifications.inbox' }])` (`RFC 0009`)
  - `.withRuntimeConfigTopics([{ name: 'notifications' }])`
  - `.withFrontend({ export: './frontend', framework: 'fresh' })` (emitting BOTH the `devtools` family read-only envelope AND the `app` family `mcp-app-resource` + descriptor envelope!)
- **Dependency Posture:** Works standalone with `@netscript/kv` + its own `withBackgroundProcessor` (zero hard dependency on `plugins/workers` or `plugins/streams`). When `plugins/streams` is installed, real-time SSE fan-out activates automatically; when `plugins/auth` is installed, session-revocation listening wires automatically.
- **`netscript plugin doctor`:** Validates key parsing/ring integrity (zero key output), label-boundary allowlist hygiene (rejecting `*`, non-HTTPS, private IPs), store readiness, background processor `/health`, and runs a redacted dry-run probe.

---

### 4.5 Full-Spectrum Fresh UI Architecture (`L0`–`L4`) & Theme Contract

#### 4.5.1 Transport-Independent Structural Data Source Contract (Zero Inverted Imports)

`@netscript/fresh-ui/interactive` defines its own self-contained, browser-only data-source and push-controller interfaces (using ISO-8601 UTC strings + standard `Intl` rather than assuming browser `Temporal` availability across iOS Safari WebKit PWAs). `@netscript/plugin-notifications-core/sdk` implements the exact same structural shape **without importing `@netscript/fresh-ui`**, verified by a workspace cross-package type-conformance test:

```ts
export type InboxTabId = 'all' | 'unread' | 'snoozed' | 'archived' | (string & {});

export interface InboxNotificationAction {
  readonly id: string;
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'destructive';
  readonly confirm?: boolean;
  readonly state: 'idle' | 'pending' | 'completed' | 'failed';
  readonly resultSummary?: string;
}

export interface InboxNotificationItemBase {
  readonly id: string;
  readonly kind: string;
  readonly category?: string;
  readonly severity: 'info' | 'success' | 'warning' | 'urgent';
  readonly title: string;
  readonly body?: string;
  readonly href?: string;
  readonly icon?: string;
  readonly avatarUrl?: string;
  /** ISO-8601 UTC instant; formatted in browser via Intl.DateTimeFormat / Intl.RelativeTimeFormat. */
  readonly createdAt: string;
  readonly seenAt?: string | null;
  readonly readAt?: string | null;
  readonly archivedAt?: string | null;
  readonly snoozedUntil?: string | null;
  readonly deliveredChannels?: readonly ('in_app' | 'push' | 'email' | 'sms')[];
  readonly actions?: readonly InboxNotificationAction[];
}

export interface InboxNotificationItem<TPayload = unknown, TKind extends string = string>
  extends InboxNotificationItemBase {
  readonly kind: TKind;
  readonly payload: TPayload;
}

export interface InboxCounts {
  readonly all: number;
  readonly unread: number;
  readonly snoozed: number;
  readonly archived: number;
}

export interface InboxPage<TItem extends InboxNotificationItemBase> {
  readonly items: readonly TItem[];
  readonly nextCursor?: string | null;
  readonly counts?: InboxCounts;
}

export type InboxRealtimeEvent<TItem extends InboxNotificationItemBase> =
  | { readonly type: 'item.upserted'; readonly item: TItem }
  | { readonly type: 'item.removed'; readonly id: string }
  | { readonly type: 'counts.updated'; readonly counts: InboxCounts }
  | { readonly type: 'resync.required' };

export type PushPermissionState =
  | 'unsupported'
  | 'in_app_browser'
  | 'install_required'
  | 'prompt'
  | 'denied'
  | 'reactivate_required'
  | 'subscribed';

export interface PushDeviceSummary {
  readonly bindingId: string;
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly platform: string;
  readonly isCurrentDevice: boolean;
  readonly lastActiveAt?: string | null;
}

export interface PushSubscriptionController {
  readonly state: PushPermissionState;
  readonly devices: readonly PushDeviceSummary[];
  subscribe(): Promise<PushPermissionState>;
  unsubscribe(bindingId?: string): Promise<void>;
  sendTest(bindingId: string): Promise<{ readonly ok: boolean; readonly message?: string }>;
  refreshDevices(): Promise<readonly PushDeviceSummary[]>;
}

export interface NotificationInboxDataSource<
  TItem extends InboxNotificationItemBase = InboxNotificationItem,
> {
  list(query: {
    readonly tab: InboxTabId;
    readonly cursor?: string | null;
    readonly limit?: number;
    readonly includeCounts?: boolean;
  }): Promise<InboxPage<TItem>>;
  getCounts(): Promise<InboxCounts>;
  markSeen(ids: readonly string[]): Promise<void>;
  markRead(ids: readonly string[]): Promise<void>;
  markUnread(ids: readonly string[]): Promise<void>;
  markAllRead(tab?: InboxTabId): Promise<void>;
  archive(ids: readonly string[]): Promise<void>;
  unarchive(ids: readonly string[]): Promise<void>;
  snooze(id: string, snoozedUntilIso: string): Promise<TItem>;
  unsnooze(id: string): Promise<TItem>;
  invokeAction(id: string, actionId: string, input?: unknown): Promise<TItem>;
  getPreferences?(): Promise<InboxPreferencesDocument>;
  updatePreferences?(patch: InboxPreferencesPatch): Promise<InboxPreferencesDocument>;
  /** Transport-specific live updates (e.g. fetch-SSE + scoped BroadcastChannel ID sync) live inside the data source. */
  subscribe?(listener: (event: InboxRealtimeEvent<TItem>) => void): () => void;
  /** Optional push subscription controller; omitted for standalone in-app-only usage. */
  readonly push?: PushSubscriptionController;
}
```

#### 4.5.2 Layer-by-Layer Fresh UI Placement (`L0`–`L4`) & Real Registry Seams

- **L0 (`packages/fresh-ui/src/runtime/notification-inbox/` → `@netscript/fresh-ui/interactive`):**
  - Preact-signal state machines (zero markup, zero tokens, zero SSE/BroadcastChannel knowledge — consumes only `dataSource.subscribe()`):
    - `useNotificationInbox`: tabs, cursor pagination, optimistic mutations with rollback, roving keyboard focus (`j`/`k`/Arrows, `Enter`/`r`/`s`/`e`), relative time formatting via `Intl.RelativeTimeFormat`, injected `nowIso?: () => string` clock for deterministic tests.
    - `useNotificationPreferences`: global mute, category × channel toggles, quiet-hours schedule + IANA timezone selector, optimistic save + rollback.
    - `usePushSubscription`: wraps optional `PushSubscriptionController`, capability-based feature detection (`'PushManager' in window && 'serviceWorker' in navigator`), iOS Home Screen standalone detection, in-app browser recovery guidance.
- **L1 (Headless primitives + `packages/fresh-ui/contracts.json`):**
  - 13 SSR-first headless components with `data-scope`, `data-part`, `data-state`, `data-variant`, `data-size`, `data-tone` (mapping severity `'info' | 'success' | 'warning' | 'urgent'` → Fresh UI `data-tone='info' | 'success' | 'warning' | 'danger'` to align with existing `toast` and `alert` conventions!):
    1. `NotificationBell`
    2. `NotificationPopover` (composes L0 `usePopover` + `floating-styles`)
    3. `NotificationDrawer` (composes L0 `useDrawer` + `sheet-styles`)
    4. `NotificationTabs` (composes L0 `useTabs`)
    5. `NotificationFeed` (includes its own built-in `empty` part — avoiding any upward `layer: 2 → layer: 3` import of `empty-state`!)
    6. `NotificationItem`
    7. `NotificationSnoozeMenu`
    8. `NotificationSnoozeTimeField` (lightweight native `<input type="time">` + `calendar` composition for custom snooze date/time selection)
    9. `NotificationActions`
    10. `NotificationPreferences`
    11. `NotificationToast` (composes with existing `Toast` island for live in-app banners; distinct from `DesktopNotification`, which remains the RFC 0007 native desktop preview surface until `#2895`)
    12. `PushPermissionBanner`
    13. `PushDeviceList`
- **L2 (`packages/fresh-ui/tokens/v2/component.tokens.json` → `packages/fresh-ui-themes`):**
  - Adds `component.notification.*` DTCG 2025.10 tokens aliasing **only** existing core semantic roles (`surface/*`, `text/*`, `border/*`, `primary/*`, `info/*`, `warning/*`, `destructive/*`, `radius/*`, `motion/*`). Zero raw color literals.
  - Rebuilds all **24** `@netscript/fresh-ui-themes` presets (Light + Dark) via `deno task tokens:build` + `deno task gen:assets-barrel`, verified against the 6,700-byte default token CSS budget and WCAG 2.2 AA contrast.
- **L3 (`packages/fresh-ui/registry/` & `registry.json`):**
  - Open-code copy-source items using exact Fresh UI registry types (`registry:component` for UI items, `registry:component` with `meta.netscript.kind: 'island'` for islands), declaring **real** `registryDependencies` (`button`, `icon-button`, `badge`, `floating-styles`, `sheet-styles`, `switch`, `skeleton`, `avatar`, `inline-notice`, `calendar`, `toast`) — verified by `l2-composition-seams.test.ts`.
  - **Explicit CSS Budget Growth Plan:** Because current measured headroom in `tools/docs-site/fresh-ui/payload-budgets.ts` is tight (`componentCss`: ~583 raw / 19 gzip bytes; `blocksCss`: ~243 raw / 51 gzip bytes), Stage 4 will measure the exact minimal CSS added by the new notification components and raise `PAYLOAD_BUDGETS.componentCss` and `PAYLOAD_BUDGETS.blocksCss` strictly by the measured delta under Fresh UI's documented budget policy ("Budgets rise only with the components that need them"), while verifying both `@netscript/fresh-ui` and `@netscript/fresh-ui-themes` remain well under JSR's 5 MB publish limit (`publish-size.test.ts`).
- **L4 (`registry:block` `notification-inbox` + A2UI/MCP):**
  - Drop-in `<NotificationInbox />` block (`type: 'registry:block'`, `meta.netscript.layer: 3`) composing Popover (desktop) / Drawer (mobile), Tabs, Feed, Snooze, Actions, Preferences, and optional PushPermissionBanner + PushDeviceList.
  - Design licensing rule: inspired functionally by Novu `<Inbox>` and shadcn/ui inbox templates (MIT), visually harmonized with AlignUI (MIT code/patterns only — **strictly zero AlignUI Figma Pro assets or proprietary marks**).

---

### 4.6 DevTools Notification & Push Inspector & MCP Contributions (`RFC 0005`, `0010`, `0014`)

Respects `@netscript/devtools-core` v1's closed read-only vocabulary honestly:

1. **Read-Only DevTools Panels (`DEVTOOLS_FAMILY` v1, closed `DevToolsUiNode` vocabulary, `kind: 'read'` procedures only):**
   - Contributes panels to universal `plugin.detail/v1` and host-owned `notifications.console/v1` (with `NotificationsConsoleData` added to `@netscript/devtools-core` alongside coordinated updates to exhaustive DevTools host zone renderers):
     ```ts
     export interface NotificationsConsoleData {
       readonly pluginMountId: string;
       readonly activeAdapters: readonly string[];
       readonly outboxPendingCount: number;
       readonly snoozedCount: number;
       readonly openBreakerCount: number;
       readonly recentAttemptCount: number;
     }
     ```
   - Panels render exclusively via `stack | text | keyValue | table | badge | link | code`:
     - **Delivery Ledger Snapshot:** Read-only `table` of recent redacted attempts (`deliveryId`, `channel`, `provider`, `relayOrigin`, `httpStatus`, `outcome`, `ttlSeconds`, `aspire.trace` `link`).
     - **Circuit Breaker & Endpoint Health:** Read-only `table` of `(provider, relayOrigin, keyVersion)` breaker state (`ok | warn | error` `badge`) and active / probation / retired endpoint counts.
     - **CLI Mutation Parity (`code` nodes per RFC 0005):** Renders exact copyable CLI commands for sending test notifications and simulating quiet-hours windows (`netscript notifications test ...`, `netscript notifications simulate-window ...`).
2. **Interactive Inspector & Simulator (`mcp-app-resource` + `defineFrontend` per `RFC 0010` / `0014`):**
   - Filterable live ledger UI, interactive test-notification trigger, and interactive quiet/staffed-hours + DST simulator form live cleanly in `plugins/notifications`'s **`mcp-app-resource`** (`ui://netscript/notifications/inspector`) and `defineFrontend` descriptor surface (carrying `RedactedSecretHandle` for credentials so secrets never enter the browser).
3. **Diagnostic MCP Tools:** Read-only/safe-simulation tools (`notifications_inspect_ledger`, `notifications_simulate_window`, `notifications_doctor`).

---

### 4.7 Security, Privacy & Compliance Invariants

| Threat / Failure Mode | Mandatory Defense in This RFC | Verification Gate |
| --- | --- | --- |
| **SSRF / Redirect-based exfiltration via push endpoint** | `https:` port 443 only, label-boundary suffix allowlist (no `*`), reject IP literals / private / loopback / metadata / userinfo / fragments, `fetch(..., { redirect: 'error' })`, `64 KiB` cap, `AbortSignal` timeout, separate test-only loopback dialer; mandatory IP pinning for Phase 2 UnifiedPush. | Loopback `301`/`302`/`307`/`308` redirect trap (`0` hits, `0` `Location` leak) + 25+ URL/IP rejection matrix. |
| **Off-curve P-256 `p256dh` or wrong-length `auth`** | Exact 65-byte `0x04` check + trial `deriveBits` at registration (`validateAddress`); exact 16-byte `auth` check; send-time `TypeError` mapped to `invalid_target`. | Off-curve point, 33-byte compressed point, and 15/17-byte `auth` negative tests. |
| **Key / plaintext leakage** | Zero `npm:web-push` / `http_ece`; pure WebCrypto; strict error/telemetry redactor stripping endpoints, tokens, keys, JWTs, `Location`, raw provider bodies. | Sentinel redaction suite asserting `0` leaked sentinels across stdout, stderr, logs, spans, errors. |
| **Lock-screen PII exposure** | Separate server-only `defineNotificationProjections`; Declarative Web Push default (`web_push: 8030`) with clean `appOrigin` navigation URLs; zero tokens in URLs/fragments/notification `data`. | Decrypted wire payload inspection asserting `web_push: 8030` schema and `0` forbidden PII sentinels. |
| **Out-of-window / post-sign-out wakeups** | Pure `Temporal` `now.until(D).total('seconds')` clamping at every attempt (`Number.isSafeInteger(ttl) && ttl > 0`), deterministic boundary DST resolution, live `TargetAuthorityVerifierPort` + auth session-revocation stream subscription. | Zurich DST (`2026-03-29`, `2026-10-25`, `2027-03-28`, `2027-10-31`) under `TZ=UTC` and `TZ=America/New_York`; expired-session 0-send test. |
| **Cross-grant collision & stale `410` clobbering rotation** | Normalized `PushEndpointRecord` (monotonic integer `generation`) + `NotificationBindingRecord`; revoking one grant returns `remainingActiveBindingsOnEndpoint` (`unsubscribe()` only when `0`); `410` CAS-retires only matching `(endpointId, generation)`. | Multi-grant shared-endpoint & stale-generation `410` conformance tests. |
| **Duplicate alerts on ambiguous relay failure** | Separates retryable pre-write/`503`/`429` from ambiguous `500`/`502`/`504`/post-write reset (`ambiguous_outcome`, default `0` auto-resends, 1 debit). | Loopback TCP drop-after-body test asserting `ambiguous_outcome`, `attempts === 1`, `retries === 0`. |
| **Small-tenant breaker deadlock** | Separates `target` vs `credential` refusals; threshold `min(N, max(1, activeEndpointsInScope))` persisted in `@netscript/kv`; probation targets restored on breaker close. | 1-device and 5-device scoped breaker tests keeping sibling relays & `/health/ready` green. |
| **Unauthenticated capability endpoint abuse** | `withProcedureRateLimit` (`RFC 0012`), per-grant (`5`) & per-principal (`20`) binding caps, fresh replay-bounded proof verification via `CapabilityProofVerifierPort`. | Rate-limit, cap-exceeded, and replayed-proof negative tests. |
| **Cross-recipient SSE / BroadcastChannel leak** | Per-recipient stream path `notifications/inbox/{tenantKey}/{recipientKey}` enforced by `RFC 0009` proxy; `BroadcastChannel` scoped by `tenantKey + recipientKey` carrying IDs only and closed on sign-out. | Cross-tenant / cross-principal stream isolation & sign-out teardown tests. |

---

## Drawbacks

1. **In-house RFC 8291 / RFC 8292 WebCrypto maintenance:** Bounded (~150–200 LoC over Deno's audited Rust WebCrypto primitives `ECDH`, `HKDF`, `AES-GCM`, `ECDSA` — zero custom curve math) and mechanically pinned by RFC 8291 Appendix A's exact 144-byte vector + randomized loopback tests.
2. **Workspace, DevTools & CSS surface growth:** Adds 3 Phase 1 packages, 1 thin plugin, 13 Fresh UI L1/L3 items + 1 L4 block, a planned measured raise to `PAYLOAD_BUDGETS.componentCss` / `blocksCss`, and a host-coordinated `notifications.console/v1` DevTools zone addition.
3. **Phase 1 KV vs SQL persistence:** Shipping `@netscript/kv` + `InMemory` in Phase 1 before RFC 0019's `defineDbSpace` wave lands means SQL adopters either use `@netscript/kv` (Deno KV / Redis) or implement the 6 narrow Store Ports directly until the Drizzle v1 space wave lands.

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected (or Scoped as Optional) |
| --- | --- | --- |
| **Appwrite Messaging / self-hosted MQTT for Web Push** | Already present in some adopter stacks. | Browsers kill background sockets on closed tabs/iOS PWAs; Appwrite `2.8.0` lacks VAPID Web Push & `webpush.headers.TTL` and requires global `userId` (blocking capability grants). Kept strictly as optional Phase 2 bridge (`@netscript/push-appwrite`). |
| **Wrap `npm:web-push@4.0.0` or `jsr:@negrel/webpush@0.5.0`** | Avoids authoring RFC 8291/8292 glue. | `web-push@4.0.0` fails scoped `--allow-env` (`debug@4.4.3`), breaks future `Temporal` clocks, pulls 17 packages (`MPL-2.0`), and carries `ECE_KEYLOG` risk; `@negrel/webpush@0.5.0` reuses ECDH keys (violating RFC 8291 §3.1). Pure WebCrypto has 0 runtime npm deps. |
| **Third-party SaaS (Novu Cloud, OneSignal, Knock, Firebase Web)** | Fast initial setup. | Violates NetScript's sovereignty-first principle, forces cloud accounts/billing for basic Web Push, and couples the In-App Inbox to a vendor backend. |
| **Polyglot subprocess workers** | Reuses external ecosystem libraries. | Bypasses Deno's `--allow-net`/`--allow-env` capability sandbox and adds image/IPC overhead for primitives Deno's Rust WebCrypto runs in-process. |
| **Push-only without Fresh UI Inbox** | Smaller Phase 1 surface. | Forces every adopter to rebuild bells, unread counts, tabs, snooze, actions, preferences, and SSE reconciliation without shared contract typing. |

---

## Breaking Changes and Migration

- **Breaking changes for existing applications:** **None.**
- **Coordinated host/workspace additions (explicitly called out):**
  - `@netscript/devtools-core`: adds `notifications.console/v1` to `DEVTOOLS_ZONE_IDS` and `DevToolsZoneContextMap` — exhaustive host zone registries in this workspace are updated in the same PR.
  - `@netscript/cli`: additive flags (`netscript plugin add notifications [--adapters ...] [--no-sw]`), new CLI commands (`netscript notifications test`, `netscript notifications simulate-window`), and official plugin catalog registration.
  - `@netscript/fresh-ui`: planned measured budget updates to `tools/docs-site/fresh-ui/payload-budgets.ts` (`componentCss`, `blocksCss`) covering the new notification components.
- **Migration for `#2398` adopters (Atelier Cockpit):** Swap local `packages/adapters/fcm-push` to `@netscript/push-fcm` behind `@netscript/plugin-notifications-core` (or call `createFcmPushProvider` directly from an existing worker job incrementally).
- **Migration for Garage Booking (`#1657` / `#1659`):** Adopt `@netscript/push-webpush` + `evaluateDeliveryWindow` / `computeClampedPushTtl` + custom Appwrite TablesDB implementations of the narrow Store Ports.
- **Migration for Ledgerline & SaaS apps:** Adopt `<NotificationInbox />` immediately via `netscript ui:add notification-inbox` (standalone or paired with `plugins/notifications`).

---

## Prior Art

- **Standards:** W3C Push API, [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030.html), [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291.html) (`aes128gcm`), [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292.html) (VAPID), Declarative Web Push (`web_push: 8030`), FCM HTTP v1, Apple APNs HTTP/2, [UnifiedPush](https://unifiedpush.org/).
- **UI & Design Systems:** [Novu `<Inbox>`](https://docs.novu.co/platform/inbox/overview), shadcn/ui inbox templates (MIT), AlignUI notification patterns (MIT code/patterns only — zero Figma Pro assets or proprietary marks).
- **NetScript Internal Precedents:** `#2664` (`@netscript/plugin-directory-core` + `@netscript/directory-ldap`), `plugins/auth` + `@netscript/plugin-auth-core`, `RFC 0001`, `0005`, `0008`, `0009`, `0010`, `0012`, `0013`, `0014`, `0018`, `0019`.

---

## Phased Delivery & Verification Plan

### Phase 0 — RFC Ratification
- Draft v2 addresses all Pass-1 (Fable 5.2) findings; proceed to Pass-2 independent review (Astra 6.3), verification recheck (Hydrogen, if needed), and RFC acceptance/numbering.

### Phase 1 — Figma Design, Core Backend, Web Push + FCM, Fresh UI `L0`–`L4`, DevTools & Canary Release
1. **Figma Design & Audits:** Complete NetScript Figma frames for Fresh UI Inbox (`L2`–`L4`), Preferences, Push Permission & Device states, and DevTools/MCP-App Inspector (Light + Dark, Desktop + Mobile), validated by independent Design and UX audits.
2. **Core & Backend Implementation:** Implement `@netscript/plugin-notifications-core` (including `./kv` & `./testing`), `@netscript/push-webpush`, `@netscript/push-fcm`, `plugins/notifications`, `@netscript/devtools-core` zone + host update, CLI scaffolder + `plugin doctor`, `10-codebase-verdict-and-handoff.md` parity rows, and full unit/conformance suites (RFC 8291 Appendix A 144-byte vector, off-curve P-256 test, Zurich DST dual-TZ tests, redirect traps, scoped breaker, redaction sentinels). Complete dual independent reviews (Opus 5.5 + Sol 6.2).
3. **Fresh UI & DevTools Implementation:** Implement L0 hooks, L1 headless primitives + `contracts.json`, L2 DTCG `tokens/v2/` + all 24 `@netscript/fresh-ui-themes` presets, L3 copy-source registry items, L4 `<NotificationInbox />` block, client SDK, and DevTools + MCP-App inspector conforming to approved Figma frames. Complete independent UI/token/style review (Opus 5.5).
4. **End-to-End Verification & Canary Release:** Pass `check`, `lint`, `fmt:check`, `doc:lint`, `arch:check`, `publish:dry-run`, `l2-composition-seams.test.ts`, `publish-size.test.ts`, real-browser E2E, and `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`. Complete final pre-merge review, merge, and cut the coordinated canary release (`.agents/skills/netscript-release`).

### Phase 2 — Native Mobile Full Parity & RFC 0019 Drizzle v1 Store
- Ship `@netscript/push-apns`, `@netscript/push-unifiedpush`, optional `@netscript/push-mqtt` / `@netscript/push-appwrite`, and `@netscript/plugin-notifications-core/database/{postgres,mysql,mssql,sqlite}` once RFC 0019's `defineDbSpace` wave lands.

---

## Unresolved Questions

All Phase 1 blocking design questions (Q1 `404` probation policy, Q2 preferences versioning vs premature `digestFrequency`, Q3 cross-tab SSE inside `dataSource.subscribe()`, capability inbox scope, and Phase 1 KV vs wave-gated RFC 0019 Drizzle store) are resolved in §4.1–§4.6 above. Remaining review check for Pass-2 (Astra 6.3):

1. **Cross-tab SSE leader election:** Confirm whether Phase 1 per-tab SSE + scoped `BroadcastChannel` ID sync + polling fallback is sufficient for initial canary release, leaving Web Locks leader election as a non-breaking SDK enhancement.
2. **Default binding caps:** Confirm default limits (`5` active bindings per capability grant, `20` per principal) match multi-device SaaS and operational staff expectations.

---

## Future Possibilities

Tracked as dedicated follow-up issues building additively on `#2890`:

- **Additional Channels on the Same Contract ([#2892](https://github.com/rickylabs/netscript/issues/2892)):** `@netscript/channel-email` (SMTP/Resend/Postmark/Bird), `@netscript/channel-sms` (Bird/Twilio), and webhook/Slack/Teams/Discord/Telegram adapters consuming the same `defineNotificationContract`, preferences, quiet hours, and ledger.
- **Stateful Multi-Step Escalation Workflows ([#2893](https://github.com/rickylabs/netscript/issues/2893)):** Integrating `@netscript/plugin-sagas-core` (e.g. *send in-app → wait 10 min → if unread, escalate to push → if unhandled, escalate to SMS*).
- **Digest Aggregation & Smart Batching ([#2894](https://github.com/rickylabs/netscript/issues/2894)):** Collapsing high-frequency activity notifications into scheduled summaries via `@netscript/plugin-workers-core`.
- **Native Desktop & Live Activities ([#2895](https://github.com/rickylabs/netscript/issues/2895)):** Wiring `NotificationInbox` directly into `@netscript/fresh-ui/desktop` (`RFC 0007`) and APNs Live Activity push updates.
