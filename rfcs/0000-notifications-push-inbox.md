---
rfc: 0000
title: First-Class Notifications, Full-Spectrum Push Delivery & Composable In-App Inbox
status: Draft
authors: ["@rickylabs", "Neon (Draft Author)"]
created: 2026-12-13
tracking-issue: https://github.com/rickylabs/netscript/issues/2890
target-milestone: Durable Background Work
supersedes: "Issue #2398 (Push delivery primitive (FCM HTTP v1) for worker jobs)"
---

# First-Class Notifications, Full-Spectrum Push Delivery & Composable In-App Inbox

## Summary

This RFC introduces a first-class, provider-neutral **Notifications, Push Delivery, and Composable In-App Inbox** capability for NetScript, following Architecture Doctrine Law 1 (`R-PLUGIN-THIN`), Law 2 (`R-PLUGIN-SEAM`), and Corollary `R-PLUGIN-PARITY` (`docs/architecture/doctrine/11-plugin-thinness-and-base-seams.md`). It unifies four interlocking layers under one end-to-end type-safe contract:

1. **`@netscript/plugin-notifications-core`** *(Archetype 2 — Integration Core)*: discriminated-union notification contracts (`defineNotificationContract`) with channel-specific projections, dual recipient authorization (**authenticated principals** and **account-free capability-bound grants**) plus **topics**, first-class `Temporal`-only `ttl` / `expiresAt` and quiet/staffed-hours clamping, standardized `DeliveryOutcome` with generation-fenced dead-target retirement, five backend-agnostic Store Ports (with `InMemory` and Drizzle v1 `RFC 0019` adapters), durable `@netscript/plugin-workers-core` outbox/retry/snooze jobs, real-time `@netscript/plugin-streams-core` (`RFC 0009`) SSE inbox fan-out, `@netscript/config` secret references, redacted `@netscript/telemetry` instrumentation, and a `./testing` conformance kit including the RFC 8291 Appendix A vector suite.
2. **Thin, pure-Deno Push Provider Adapters** *(Archetype 2 — pure WebCrypto `crypto.subtle` + hardened `fetch`, zero third-party cloud lock-in, zero Node-only runtime bloat)*: Phase 1 ships **`@netscript/push-webpush`** (sovereign W3C Web Push RFC 8030/8291/8292 + Declarative Web Push `web_push: 8030`, zero production npm deps) and **`@netscript/push-fcm`** (FCM HTTP v1 RS256 service-account JWT → cached OAuth2 token, superseding `#2398`). The locked `PushProviderPort` and `PushTarget` union accommodate Phase 2 native adapters (**`@netscript/push-apns`**, **`@netscript/push-unifiedpush`**, and optional **`@netscript/push-mqtt`** / **`@netscript/push-appwrite`** bridges) with zero breaking changes.
3. **`plugins/notifications`** *(Archetype 5 — Thin Delivery Plugin)*: `netscript plugin add notifications`, adapter selection & composition root over `@netscript/plugin/service`, oRPC v1 contract & SDK client contribution (`RFC 0001`, `0012`, `0013`), `netscript plugin doctor` diagnostics, and DevTools / MCP contributions (`RFC 0005`, `0010`, `0014`).
4. **Full-Spectrum Fresh UI (`L0`–`L4`) Composable In-App Inbox & DevTools Inspector**: transport-independent, composable Inbox primitives and drop-in `<NotificationInbox />` block inspired by **Novu `<Inbox>`** and **shadcn/ui inbox templates (MIT)**, styled across all `@netscript/fresh-ui-themes` presets (Light + Dark, Desktop + Mobile) via DTCG 2025.10 `--ns-*` tokens with visual/pattern cues from **AlignUI (MIT code/patterns only)**. The Inbox works standalone with zero push configured **and** binds with full compile-time type safety to push-delivered notifications and device opt-in/revocation when paired with `plugins/notifications`, accompanied by a **NetScript DevTools Notification & Push Inspector**.

---

## Motivation

Under NetScript Doctrine Law 1 (`R-PLUGIN-THIN`), a capability earns a core `@netscript/*` package once consumers exceed one application or plugin. Three active NetScript adopters on `0.0.11` converge on the same missing foundation:

1. **Mobile Worker Push (`#2398` / Atelier Cockpit `#828`):** Requires durable worker-driven **FCM HTTP v1** delivery (RS256 service-account JWT exchanged for a cached OAuth2 access token, data-only and notification messages, Android `ttl` / `collapse_key` / `channel_id`, and `UNREGISTERED` dead-token retirement). Adopters currently maintain temporary local FCM adapters waiting for an upstream NetScript seam.
2. **Sovereign Operational & Account-Free Web Push (Garage Booking staff & customer push):** Requires zero-Firebase W3C Web Push across Chrome, Firefox, Edge, and Safari/iOS Home Screen PWAs under two distinct authorization models:
   - **Authenticated staff targets:** principal/tenant/session-bound, zero-PII lock-screen envelopes, strict **staffed-hours `TTL` cutoff** (so offline devices do not wake after closing time), actor exclusion, visible-surface suppression, and single-device revocation.
   - **Account-free capability-bound customer targets:** bound to a revocable signed booking capability grant with no user account, requiring per-grant withdrawal without tearing down sibling grants on the same browser endpoint and zero cross-tenant leakage.
3. **Multi-Tenant SaaS In-App Notification Inbox (Ledgerline & general NetScript web apps):** Requires a production-grade In-App Notification Inbox (bell + unread badge, *All / Unread / Snoozed / Archived* + custom typed tabs, snooze presets & custom `Temporal` picker, typed primary/secondary actions, bulk mark-all-read, per-topic × per-channel preferences, quiet hours, and live SSE sync) that works immediately **without** configuring any push relay, while unifying in-app feed items and push alerts under one typed contract when push is enabled.

### Verified Field Constraints Driving This Design

Controlled field testing on Deno `2.9.8` and NetScript `0.0.11` surfaced five hard technical constraints that this RFC solves by construction:

1. **`npm:web-push@4.0.0` breaks Deno least-privilege sandboxing and `Temporal` clock injection:**
   - Importing `npm:web-push@4.0.0` unconditionally loads transitive `https-proxy-agent@9.1.0` → `debug@4.4.3`, which enumerates `Object.keys(process.env)` and throws `NotCapable` under any scoped `--allow-env=<allowlist>` flag.
   - `vapid-helper.js` validates JWT `exp` against ambient `new Date() + 86400s` (throwing on deterministic future `Temporal.Instant` DST fixtures such as `2027-03-28` / `2027-10-31`) and treats `expiration === 0` as falsy, silently falling back to ambient `new Date() + 12h`.
   - Transitive `http_ece@1.2.1` logs encryption keys and plaintext when `ECE_KEYLOG` is set, and raw `web-push` accepts malformed 17-byte `auth` secrets instead of enforcing RFC 8291 §4's exact 16-byte length.
   - Meanwhile, `jsr:@negrel/webpush@0.5.0` reuses its ephemeral ECDH key pair across messages on a shared `ApplicationServer` instance (violating RFC 8291 §3.1), uses an ambient clock for VAPID `exp`, and uses global `fetch` with default redirect following and no `AbortSignal`.
   - **Solution:** Implement RFC 8291 (`aes128gcm`), RFC 8292 (ES256 VAPID), and RFC 8030 directly on Deno's Rust-backed WebCrypto (`crypto.subtle`) and hardened `fetch` with **zero production npm dependencies**, strict input validation, pure `Temporal.Instant` clock injection, and byte-for-byte verification against RFC 8291 Appendix A (exact 144-byte output, SHA-256 `f976e174457c5111a0b05234e648bc012cb1e2b37949afce4d7b1e84752953c7`).
2. **Background WebSockets/MQTT cannot wake closed Web tabs or iOS PWAs, and silent SW discard is prohibited:**
   - Browsers suspend/terminate background sockets on closed tabs and locked iOS Home Screen PWAs; W3C Web Push is the sole standards-based background web wake channel, and direct VAPID requires zero Firebase/GCP or Apple Developer accounts.
   - Apple/WebKit requires every Service Worker `push` event to promptly present a visible notification (`showNotification`) or use **Declarative Web Push** (`web_push: 8030`); silently discarding late pushes in a Service Worker risks subscription revocation and cannot enforce quiet/staffed hours. Enforcement MUST occur server-side by computing and clamping RFC 8030 `TTL` from the active delivery window immediately before each attempt and suppressing when `ttlSeconds <= 0`.
3. **BaaS messaging layers (e.g. Appwrite `2.8.0`) are account-only and omit Web Push `TTL`:**
   - Verified runtime controls on Appwrite `2.8.0` prove that non-draft push creation requires `users`, `targets`, or `topics` (`400 message_missing_target`), target creation requires an existing user (`404 user_not_found`), `_key_identifier` enforces project-wide identifier uniqueness (`409 user_target_already_exists`), `FCM.php` omits `message.webpush.headers.TTL` (falling back to FCM's 4-week default), `Users.getTarget` can serve stale HTTP `200` reads after async session target deletion (`worker-deletes` mutates `targets` without invalidating cached `users` documents), and expired sessions remain listed in `Users.listSessions` past expiry.
   - **Solution:** Keep NetScript's core store and push ports completely independent of any BaaS user model, support both principal and capability-bound targets natively, and treat Appwrite Messaging strictly as an optional Phase 2 bridge (`@netscript/push-appwrite`) with explicit caveats documented.
4. **Polyglot subprocess workers are the wrong boundary for push cryptography:**
   - NetScript's polyglot tasks spawn `Deno.Command` subprocesses without Deno's fine-grained `--allow-net` / `--allow-env` sandbox; running P-256 ECDH, HKDF-SHA-256, AES-128-GCM, and ES256/RS256 in-process via WebCrypto is faster, lighter, and strictly sandboxed.
5. **Push without a transport-independent In-App Inbox leaves half the problem unsolved:**
   - Every adopter also needs an in-app bell, unread badge, feed, tabs, snooze, actions, preferences, and real-time sync. Decoupling the UI's state and primitives from push delivery — while sharing the exact `defineNotificationContract` type — lets teams adopt the In-App Inbox on day one and add Web Push / FCM / APNs without rewriting UI or breaking type safety.

---

## Guide-Level Explanation

### 1. Define One Typed Notification Contract

Applications declare all notification kinds once using `defineNotificationContract`. Each kind specifies its Standard Schema payload, category, default severity, typed interactive actions, and **channel-specific projections** — ensuring rich authenticated data stays inside the In-App Inbox while push relays receive only a zero-PII wake envelope.

```ts
import { defineNotificationContract } from '@netscript/plugin-notifications-core';
import { z } from 'zod';

export const appNotifications = defineNotificationContract({
  version: 1,
  categories: {
    bookings: { label: 'Bookings', defaultChannels: ['in_app', 'push'] },
    billing: { label: 'Billing', defaultChannels: ['in_app'] },
  },
  kinds: {
    'booking.ready_for_pickup': {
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
      project: {
        inApp: (payload) => ({
          title: 'Vehicle ready for pickup',
          body: `${payload.vehicleLabel} is ready${payload.bayNumber ? ` in bay ${payload.bayNumber}` : ''}.`,
          href: `/bookings/${payload.bookingId}`,
        }),
        // Zero-PII lock-screen wake envelope (Declarative Web Push RFC 8030 compatible)
        push: (_payload, ctx) => ({
          title: 'Update available',
          body: 'Open the app to view your latest update.',
          navigate: `/app/inbox?lang=${encodeURIComponent(ctx.locale)}`,
          tag: 'booking-update',
          declarative: true,
        }),
      },
    },
    'invoice.overdue': {
      category: 'billing',
      severity: 'warning',
      payload: z.object({
        invoiceNumber: z.string(),
        amountFormatted: z.string(),
      }),
      actions: {
        open_invoice: { label: 'View invoice', style: 'primary' },
      },
      project: {
        inApp: (payload) => ({
          title: `Invoice ${payload.invoiceNumber} overdue`,
          body: `Amount due: ${payload.amountFormatted}`,
          href: `/billing/invoices/${payload.invoiceNumber}`,
        }),
      },
    },
  },
});
```

### 2. Send Notifications to Principals, Capability Grants, or Topics

```ts
import { createNotificationGateway } from '@netscript/plugin-notifications-core';

// Authenticated staff recipient with staffed-hours TTL enforcement
await gateway.send(appNotifications, {
  kind: 'booking.ready_for_pickup',
  idempotencyKey: `ready:${bookingId}:v1`,
  recipient: {
    type: 'principal',
    tenantId: garageId,
    principalId: staffUserId,
    excludeActorId: actingUserId,
  },
  channels: ['in_app', 'push'],
  payload: { bookingId, vehicleLabel: 'VW Golf', bayNumber: 'B3' },
  delivery: {
    ttl: Temporal.Duration.from({ hours: 2 }),
    urgency: 'high',
    respectQuietHours: true,
  },
});

// Account-free capability-bound recipient (zero user account required)
await gateway.send(appNotifications, {
  kind: 'booking.ready_for_pickup',
  idempotencyKey: `customer-ready:${grantId}:v1`,
  recipient: {
    type: 'capability',
    tenantId: garageId,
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
netscript plugin add notifications --adapters webpush,fcm --with-sw
netscript plugin doctor
netscript ui:add notification-inbox
```

`netscript plugin doctor` validates VAPID/FCM secret references (without printing keys), push-relay origin allowlists, store schema alignment, worker queue & SSE stream registration, and runs a redacted dry-run health probe.

### 4. Use the Composable In-App Inbox — Standalone OR Push-Connected

**Mode A — Standalone In-App Inbox (zero push plugin required):**

```tsx
import { NotificationInbox } from '@/components/ui/notification-inbox.tsx';
import { createInMemoryInboxDataSource } from '@netscript/fresh-ui/interactive';

export function AppHeader({ initialItems }: { initialItems: readonly MyInboxItem[] }) {
  const dataSource = createInMemoryInboxDataSource({ items: initialItems });
  return (
    <NotificationInbox
      dataSource={dataSource}
      tabs={['all', 'unread', 'snoozed', 'archived']}
      onAction={async (item, actionId) => {
        await handleAction(item.id, actionId);
      }}
    />
  );
}
```

**Mode B — Push-Connected & Fully Type-Safe with `plugins/notifications`:**

```tsx
import {
  NotificationBell,
  NotificationFeed,
  NotificationInboxProvider,
  NotificationPopover,
  NotificationPreferences,
  NotificationTabs,
  PushPermissionBanner,
} from '@/components/ui/notification-inbox.tsx';
import { createPluginInboxDataSource } from '@netscript/plugin-notifications-core/sdk';
import { appNotifications } from '@/contracts/notifications.ts';

export function StaffNotificationsIsland({ client }: { client: NotificationsClient }) {
  const dataSource = createPluginInboxDataSource(client, appNotifications);

  return (
    <NotificationInboxProvider dataSource={dataSource} push={{ vapidPublicKey }}>
      <NotificationPopover trigger={<NotificationBell showCount />}>
        <PushPermissionBanner />
        <NotificationTabs />
        <NotificationFeed
          renderItem={(item) => {
            // `item.kind` and `item.payload` are discriminated & strictly typed
            // whether delivered via in_app, webpush, fcm, or apns!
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

This RFC obeys NetScript's single-direction dependency law (`@netscript/plugin` → `-core` → adapters → thin plugin), `isolatedDeclarations: true` (zero `--allow-slow-types` carve-outs), and `R-PLUGIN-PARITY`:

| Path | Package | Archetype | Phase | Responsibility |
| --- | --- | :---: | :---: | --- |
| `packages/plugin-notifications-core` | `@netscript/plugin-notifications-core` | **2** (Integration) | **1** | Notification contracts, recipient/target/envelope/outcome domain, 5 Store Ports, `PushProviderPort`, quiet/staffed-hours Temporal engine, gateway & outbox orchestration, Drizzle v1 space (`./drizzle`), oRPC v1 contract (`./contracts/v1`), client SDK (`./sdk`), DevTools builders (`./devtools`), telemetry, `./testing` conformance kit. Zero provider SDK deps. |
| `packages/push-webpush` | `@netscript/push-webpush` | **2** (Integration) | **1** | Pure-Deno WebCrypto W3C Web Push adapter (`RFC 8030` / `8291` `aes128gcm` / `8292` ES256 VAPID + Declarative `web_push: 8030`). Zero production npm deps. |
| `packages/push-fcm` | `@netscript/push-fcm` | **2** (Integration) | **1** | Pure-Deno WebCrypto FCM HTTP v1 adapter (RS256 service-account JWT → cached OAuth2 token, Android/WebPush/APNs options, `UNREGISTERED` mapping). Supersedes `#2398`. |
| `plugins/notifications` | `@netscript/plugin-notifications` | **5** (Plugin) | **1** | Thin delivery shell: `definePlugin`, `createPluginService`, adapter registry, Drizzle/worker/stream/SDK/DevTools/MCP contributions, scaffolder + optional SW starter, `plugin doctor`, `verify-plugin.ts`, `scaffold.runtime` E2E case. |
| `packages/fresh-ui` | `@netscript/fresh-ui` | **4** (DSL/Builder) | **1** | L0 signal state machines (`./interactive`), L1 headless primitives & `contracts.json`, L2 DTCG `tokens/v2/` component tokens, L3 open-code `registry:ui` & `registry:island` items, L4 `<NotificationInbox />` `registry:block` & A2UI/MCP catalog entries. |
| `packages/fresh-ui-themes` | `@netscript/fresh-ui-themes` | **1** (Contract/Data) | **1** | Rebuilt DTCG preset CSS & token catalog covering all language presets (Light + Dark). |
| `packages/devtools-core` | `@netscript/devtools-core` | **1** (Contract) | **1** | Additive host-owned `notifications.console/v1` zone & `NotificationsConsoleData` contract (strictly additive to `DEVTOOLS_ZONE_IDS` and `DevToolsZoneContextMap`). |
| `packages/push-apns` | `@netscript/push-apns` | **2** (Integration) | **2** | Pure-Deno WebCrypto Apple APNs HTTP/2 `.p8` ES256 adapter. |
| `packages/push-unifiedpush` | `@netscript/push-unifiedpush` | **2** (Integration) | **2** | Sovereign Android UnifiedPush adapter reusing RFC 8030/8291 transport from `@netscript/push-webpush`. |
| `packages/push-mqtt` | `@netscript/push-mqtt` | **2** (Integration) | **2 (opt)** | Aspire-orchestrated self-hosted MQTT/WS broker adapter + sequence ledger. |
| `packages/push-appwrite` | `@netscript/push-appwrite` | **2** (Integration) | **2 (opt)** | Thin bridge delegating native mobile push targets to Appwrite Messaging behind `PushProviderPort`. |

**Doctrine & Gate Registration Requirements:**
- Every new top-level `packages/*` and `plugins/*` directory with a `deno.json` MUST be registered in `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md` in the exact PR/slice that adds its `deno.json`, preserving `discoverDoctrineRoots()` 1:1 parity for `deno task arch:check`.
- Every `mod.ts` obeys `F-5` (curated root surface `<= 20` exports; detailed domains live on typed subpaths), `F-3` (strict layering `domain/` → `ports/` → `application/` → `adapters/` → `presentation/` → `testing/`), `F-6` (JSR publishability + `deno task doc:lint`), and `R-PLUGIN-PARITY` (`verify-plugin.ts`, scaffolder golden tests, `plugin doctor`, contract-soundness test, and `scaffold.runtime` E2E gate).

#### Disposition of Tracking Issue `#2890` Open Questions

| # | Question from `#2890` | Proposed Resolution in This RFC |
| :---: | --- | --- |
| 1 | Package naming (`plugin-notifications-core` vs `plugin-push-core` + `plugin-inbox-core`) | **`@netscript/plugin-notifications-core` + `plugins/notifications`** as the unified notification core & thin plugin, with **`@netscript/push-*`** for transport adapters. Avoids duplicating recipients, preferences, quiet hours, ledger, and contract types across two sibling cores while leaving clean room for future `@netscript/email-*` / `@netscript/sms-*` adapters. |
| 2 | Phase 1 store adapter priority | Ship **`InMemory`** (`./testing`) + **Drizzle v1** (`./drizzle`, `RFC 0019`) + **five narrow Store Port interfaces** (`./ports`) in Phase 1. Do not add a Prisma store adapter (consistent with RFC 0019's No-Compatibility Law); BaaS/custom-DB adopters (e.g. Appwrite TablesDB) implement the 5 narrow ports directly and verify with `verifyStorePortConformance`. |
| 3 | Snooze scheduler mechanism | Use a **durable `@netscript/plugin-workers-core` job** backed by an indexed `snoozedUntil <= now` sweep (default 1-minute UTC tick via `@netscript/cron`, configurable) with atomic claim/update (`snoozedUntil = null`, `resurfacedAt = now`, emit `notification.unsnoozed` stream event). Survives process restarts, handles arbitrary durations (weeks/months), and avoids losing delayed in-memory timers. |
| 4 | Multi-tenant client Inbox auth | Standardize **two explicit auth modes** on the oRPC & SSE proxy boundary: (a) authenticated principal session/bearer via `@netscript/plugin-auth-core`, and (b) revocable signed capability tokens (explicit `Authorization` / fresh POST proof — never static `subscriberHash` and never minting hidden viewer cookies). |
| 5 | Service Worker scaffolding | Support opt-in `--with-sw` (and `netscript plugin resource add notifications sw`) emitting a minimal, **zero-PII**, scope-isolated Service Worker template (e.g. `/notifications/push-sw.js` or caller-configured scope, never silently overwriting `/sw.js`) that parses Declarative `web_push: 8030` envelopes with a constant neutral localized fallback. |

---

### 4.2 Core Package: `@netscript/plugin-notifications-core`

#### 4.2.1 Subpath Export Map

```json
{
  "exports": {
    ".": "./mod.ts",
    "./domain": "./src/domain/mod.ts",
    "./ports": "./src/ports/mod.ts",
    "./contracts/v1": "./src/contracts/v1/mod.ts",
    "./application": "./src/application/mod.ts",
    "./drizzle": "./src/adapters/drizzle/mod.ts",
    "./sdk": "./src/sdk/mod.ts",
    "./devtools": "./src/devtools/mod.ts",
    "./testing": "./src/testing/mod.ts"
  }
}
```

Root `.` exports at most 20 curated symbols (`defineNotificationContract`, `createNotificationGateway`, `evaluateDeliveryWindow`, `computeClampedPushTtl`, `NotificationError`, and core types) so `F-5` passes cleanly.

#### 4.2.2 Typed Notification Contract (`defineNotificationContract`)

```ts
export type NotificationChannel = 'in_app' | 'push';
export type NotificationSeverity = 'info' | 'success' | 'warning' | 'urgent';

export interface NotificationActionDefinition<
  TInputSchema extends StandardSchemaV1 = StandardSchemaV1<undefined, undefined>,
> {
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'destructive';
  readonly confirm?: boolean;
  readonly input?: TInputSchema;
}

export interface InAppProjection {
  readonly title: string;
  readonly body?: string;
  readonly href?: string;
  readonly icon?: string;
  readonly avatarUrl?: string;
  readonly groupKey?: string;
  readonly tags?: readonly string[];
}

export interface PushProjection {
  /** Lock-screen visible title (must stay zero-PII when policy requires). */
  readonly title?: string;
  /** Lock-screen visible body (must stay zero-PII when policy requires). */
  readonly body?: string;
  /** Same-origin or allowlisted navigation URL (clean entry for capability grants). */
  readonly navigate?: string;
  /** Notification replacement tag (pending/UI tag — never an idempotency key). */
  readonly tag?: string;
  /** BCP-47 locale tag. */
  readonly lang?: string;
  /** When true (recommended default for Web Push), emits Declarative RFC 8030 `web_push: 8030` JSON. */
  readonly declarative?: boolean;
  /** When true, marks Declarative Web Push `mutable: true` (default omitted/false). */
  readonly mutable?: boolean;
  /** Explicitly allowlisted non-secret key-value data for native FCM/APNs data-only handling. */
  readonly data?: Readonly<Record<string, string>>;
  /** Android notification channel ID (FCM) or APNs category. */
  readonly channelId?: string;
  /** Numeric badge count hint. */
  readonly badge?: number;
  /** Data-only / background wake (disallowed on Web Push without visible presentation). */
  readonly silent?: boolean;
}

export interface NotificationProjectionContext {
  readonly locale: string;
  readonly tenantId?: string;
  readonly now: Temporal.Instant;
  readonly notificationId: string;
}
```

**Projection Safety Invariants:**
- Every `push` projection is validated against an optional contract-level `pushRedactionPolicy` (`maxBytes`, default `3072` bytes plaintext to stay safely beneath RFC 8291's 4096-byte ciphertext ceiling after 103-byte framing/padding overhead; optional forbidden-key / PII scanner hook).
- When `declarative: true` is set, `@netscript/push-webpush` serializes the standards-compliant Declarative Web Push JSON shape:
  ```json
  {
    "web_push": 8030,
    "notification": {
      "title": "Update available",
      "body": "Open the app to view your latest update.",
      "lang": "en",
      "tag": "booking-update",
      "navigate": "https://app.example.com/inbox?lang=en"
    }
  }
  ```
  with top-level `mutable` omitted unless explicitly `true`.

#### 4.2.3 Recipient, Target & Generation Fencing Model

```ts
export type NotificationRecipient =
  | {
      readonly type: 'principal';
      readonly tenantId?: string;
      readonly principalId: string;
      readonly teamId?: string;
      readonly sessionId?: string;
      /** Exclude the initiating actor across all devices. */
      readonly excludeActorId?: string;
      /** Optional preferred device/target selector (e.g. one-device-first policy). */
      readonly preferredTargetId?: string;
    }
  | {
      readonly type: 'capability';
      readonly tenantId?: string;
      readonly capabilityScope: string;
      readonly grantId: string;
      readonly expiresAt?: Temporal.Instant;
    }
  | {
      readonly type: 'topic';
      readonly tenantId?: string;
      readonly topicKey: string;
      readonly excludeActorId?: string;
    };

export type PushProviderKind =
  | 'webpush'
  | 'fcm'
  | 'apns'
  | 'unifiedpush'
  | 'mqtt'
  | 'appwrite';

export type PushTargetAddress =
  | {
      readonly provider: 'webpush';
      readonly endpoint: string;
      /** Base64url-encoded 65-byte uncompressed P-256 public key (0x04 || X || Y). */
      readonly p256dh: string;
      /** Base64url-encoded 16-byte authentication secret. */
      readonly auth: string;
      /** Identifies which VAPID key pair signed/owns this subscription (for rotation overlap). */
      readonly vapidKeyVersion: string;
    }
  | {
      readonly provider: 'fcm';
      readonly token: string;
      /** Separates legacy FCM registration tokens from transitional Firebase Installation IDs. */
      readonly identifierKind?: 'fcm_token' | 'fid';
    }
  | {
      readonly provider: 'apns';
      readonly deviceToken: string;
      readonly bundleId: string;
      readonly environment: 'production' | 'sandbox';
    }
  | {
      readonly provider: 'unifiedpush';
      readonly endpoint: string;
      readonly p256dh?: string;
      readonly auth?: string;
    }
  | {
      readonly provider: 'mqtt';
      readonly clientId: string;
      readonly topic: string;
    }
  | {
      readonly provider: 'appwrite';
      readonly targetId: string;
      readonly userId: string;
      readonly providerId?: string;
    };

export interface NotificationTargetRecord {
  readonly id: string;
  readonly tenantId?: string;
  readonly owner:
    | { readonly type: 'principal'; readonly principalId: string; readonly sessionId?: string; readonly sessionExpiresAt?: Temporal.Instant }
    | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string; readonly grantExpiresAt?: Temporal.Instant };
  /** Logical device/installation grouping (distinct from provider tokens). */
  readonly deviceId: string;
  readonly deviceLabel?: string;
  readonly platform?: 'web' | 'ios_pwa' | 'android_web' | 'android_native' | 'ios_native' | 'desktop';
  /** Monotonic generation token fencing stale 410/UNREGISTERED outcomes against rotated replacements. */
  readonly endpointGeneration: string;
  /** SHA-256 hex digest of normalized endpoint/token for indexed lookups without storing raw tokens in indexes. */
  readonly addressDigest: string;
  readonly address: PushTargetAddress;
  readonly status: 'active' | 'quarantined' | 'retired' | 'revoked';
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly lastDeliveredAt?: Temporal.Instant;
  readonly consecutiveFailures: number;
}
```

**Critical Lifecycle Invariants (derived from field proofs):**
1. **Separated endpoint generation vs grant ownership:** Two capability grants (e.g. two bookings at the same tenant) or two roles on one browser share an underlying push endpoint digest but own distinct `NotificationTargetRecord` rows with independent `id`s and revocations. Withdrawing grant A revokes only grant A's server record and **never** calls browser `PushSubscription.unsubscribe()` while sibling grants may still use that endpoint. Conversely, a confirmed `410 Gone` on `(tenantId, addressDigest, endpointGeneration)` fences and retires all active records sharing that exact dead generation without touching a newer replacement generation `G2` or any other tenant.
2. **Session-bound eligibility & fail-closed authority:** When a target carries `sessionExpiresAt`, `grantExpiresAt`, or a live `TargetAuthorityVerifierPort`, eligibility terminates immediately at the **earliest** verified expiry, sign-out, revocation, or membership loss. Stale cached target presence never overrides an expired `Temporal.Instant`.
3. **Zero target ID reuse:** Re-enrolling after re-login or token rotation MUST allocate a fresh `id` and fresh `endpointGeneration`; retiring an old target never rebinds its ID to a new session or user.

#### 4.2.4 Temporal Clock, Quiet/Staffed Hours & Dynamic TTL Clamping

All timestamps, durations, expirations, retries, and schedules strictly use the native **`Temporal`** API (`Temporal.Instant`, `Temporal.Duration`, `Temporal.ZonedDateTime`, `Temporal.PlainTime`, `Temporal.PlainDate`) with an injected `NotificationClockPort`:

```ts
export interface NotificationClockPort {
  now(): Temporal.Instant;
}
```

Zero ambient `Date.now()` or `new Date()` calls are permitted in any `@netscript/plugin-notifications-core`, `@netscript/push-*`, or `plugins/notifications` production module (enforced by tests executed under two distinct `TZ` values, e.g. `UTC` and `America/New_York`, asserting byte-identical results).

**Delivery Window & Clamped TTL Algorithm (`evaluateDeliveryWindow` + `computeClampedPushTtl`):**
- Inputs: `now: Temporal.Instant`, `timeZone: string` (valid IANA TZ), recurring weekly open intervals (or quiet-hours exclusion windows), explicit half-open closure/holiday intervals, optional `maxWindow` intersection (e.g. `[08:00, 19:00)`), and explicit DST policy (`'reject'` default for strict staffed-hours schedules; explicit `'earlier' | 'later' | 'compatible'` opt-in for user quiet-hours preferences).
- Expands intervals across **yesterday, today, and tomorrow** in the target IANA `timeZone` so overnight intervals crossing midnight are evaluated accurately.
- **Recomputed at every actual send attempt (initial and every retry):**
  1. Let `D = min(currentOpenWindowEnd, envelope.expiresAt, target.sessionExpiresAt, target.grantExpiresAt)` (over all present bounds).
  2. Compute `ttlSeconds = Math.floor(D.epochSeconds - now.epochSeconds - transitSkewAllowanceSeconds)` (default `transitSkewAllowanceSeconds = 0`, configurable e.g. `5–30 s` for strict cutoff policies), capped by `envelope.ttl` and provider maximum (`2_419_200 s` / 28 days).
  3. **Fail-closed suppression:** If `ttlSeconds <= 0` (or below a provider's positive-TTL minimum, since Apple Web Push rejects non-positive `TTL`), **suppress the send** (`outcome: 'suppressed', reason: 'ttl_expired'`) or defer until the next open window if `deferOutsideWindow: true` and the notification remains fresh at reopening.
  4. **Explicit Residual Truth:** Per RFC 8030 §§5.2–5.4, a compliant push relay stops delivery attempts when `TTL` expires, but network transit and OS presentation are outside the relay's bound. No Web Push transport can promise an absolute OS lock-screen display instant; server-side TTL clamping is the strongest standards-compliant boundary.

#### 4.2.5 Delivery Envelope, Standardized Outcomes & Ambiguity-Safe Retry Semantics

```ts
export type PushUrgency = 'very-low' | 'low' | 'normal' | 'high';

export interface PushDeliveryRequest {
  readonly deliveryId: string;
  readonly idempotencyKey: string;
  readonly target: NotificationTargetRecord;
  readonly payload: PushProjection;
  /** Recomputed at send time; strictly positive integer seconds. */
  readonly ttlSeconds: number;
  readonly urgency: PushUrgency;
  /** Pending-message replacement key (RFC 8030 Topic / FCM collapse_key / apns-collapse-id). Never an idempotency key. */
  readonly collapseKey?: string;
  readonly correlationId?: string;
}

export type DeliveryOutcome =
  | {
      readonly status: 'delivered';
      readonly provider: PushProviderKind;
      readonly httpStatus: number;
      readonly providerMessageId?: string;
      readonly relayOrigin: string;
      readonly deliveredAt: Temporal.Instant;
    }
  | {
      readonly status: 'unregistered';
      readonly provider: PushProviderKind;
      readonly httpStatus: number;
      readonly reasonCode: string; // e.g. 'http_410_gone' | 'fcm_unregistered' | 'apns_unregistered'
      readonly relayOrigin: string;
      /** Always carries the attempted generation so retirement never clobbers a rotated replacement. */
      readonly endpointGeneration: string;
    }
  | {
      readonly status: 'quarantined';
      readonly provider: PushProviderKind;
      readonly httpStatus: number;
      readonly reasonCode: string; // e.g. 'http_404_not_found' | 'http_401_binding_refused'
      readonly relayOrigin: string;
      readonly endpointGeneration: string;
    }
  | {
      readonly status: 'rate_limited';
      readonly provider: PushProviderKind;
      readonly httpStatus: 429;
      readonly retryAfter: Temporal.Duration;
      readonly relayOrigin: string;
    }
  | {
      readonly status: 'payload_too_large';
      readonly provider: PushProviderKind;
      readonly httpStatus: 413;
      readonly actualBytes: number;
      readonly maxBytes: number;
    }
  | {
      readonly status: 'invalid_target' | 'invalid_config';
      readonly provider: PushProviderKind;
      readonly reasonCode: string;
      readonly httpStatus?: number;
    }
  | {
      readonly status: 'transient_error';
      readonly provider: PushProviderKind;
      readonly httpStatus?: number;
      readonly reasonCode: string;
      readonly relayOrigin?: string;
    }
  | {
      readonly status: 'ambiguous_outcome';
      readonly provider: PushProviderKind;
      readonly reasonCode: 'connection_reset_after_write' | 'timeout' | 'aborted' | 'http_5xx';
      readonly httpStatus?: number;
      readonly relayOrigin?: string;
    }
  | {
      readonly status: 'suppressed';
      readonly reason:
        | 'quiet_hours'
        | 'ttl_expired'
        | 'preference_opted_out'
        | 'actor_excluded'
        | 'visible_surface_suppressed'
        | 'session_or_grant_expired'
        | 'circuit_open'
        | 'rate_budget_exceeded';
    };
```

**Ambiguity-Safe Retry & Scoped Circuit-Breaker Rules:**
1. **No blind resend on ambiguity:** Because push relays lack end-to-end delivery idempotency (`Topic`/`collapseKey` only replaces *pending* queued messages, never already-presented ones), a dropped response after body write (`dropped 201`), network timeout, abort, or `5xx` classifies as `ambiguous_outcome` and defaults to **zero automatic resend** (1 delivery attempt, 1 rate-budget debit) unless the caller explicitly configures `retryPolicy.allowAmbiguousRetry: true` for idempotent/collapsible alerts.
2. **Definite `429 Retry-After` retry:** Parses both numeric delta-seconds and IMF-fixdate strings via pure `Temporal` (zero `Date.parse`), retries boundedly within the remaining `D` cutoff horizon, and suppresses cleanly if `now + retryAfter >= D`.
3. **Relay-aware `404` vs `410`:** HTTP `410 Gone` / FCM `UNREGISTERED` / APNs `Unregistered` immediately yields `unregistered` and retires all targets matching `(tenantId, addressDigest, endpointGeneration)`. HTTP `404` (which some relays emit for transient bad paths or unpropagated subscriptions) yields `quarantined` with configurable threshold before permanent retirement (default: immediate retirement on Apple `410` / FCM `UNREGISTERED`; 2 consecutive `404`s or immediate opt-in policy for `404`).
4. **Scoped circuit breaker `(provider, relayOrigin, keyVersion)`:** A single `401`/`403` (e.g. `VapidPkHashMismatch` on one stale subscription) quarantines **only that target binding** and never flips global `/health/ready`. The circuit breaker trips only on deterministic local config/signing failure or corroborated refusals across `N` distinct active targets (default `N = 3`) sharing the same `(provider, relayOrigin, keyVersion)`, isolating only that key/relay pair while healthy peers and in-app inbox delivery stay green.

#### 4.2.6 Five Backend-Agnostic Store Ports

Every store port is narrow, async, multi-tenant aware (`tenantId?: string`), cursor-paginated, and verifiable via `verifyStorePortConformance`:

1. **`NotificationInboxStorePort`:**
   - `append(item)` (idempotent on `(tenantId, recipientKey, idempotencyKey)`),
   - `list(query: { tenantId?, recipient, tab?: 'all' | 'unread' | 'snoozed' | 'archived', tags?, categories?, cursor?, limit, now })` → `{ items, nextCursor, counts: { all, unread, snoozed, archived } }`,
   - `getById(scope, id)`,
   - `markSeen(scope, ids, seenAt)`,
   - `markRead(scope, ids, readAt)` / `markUnread(scope, ids)`,
   - `markAllRead(scope, filter, readAt)`,
   - `archive(scope, ids, archivedAt)` / `unarchive(scope, ids)` / `archiveAllRead(scope, archivedAt)`,
   - `snooze(scope, id, snoozedUntil)` / `unsnooze(scope, id)`,
   - `claimDueSnoozes(now, limit)` (atomic claim for worker resurface job),
   - `recordActionState(scope, id, actionId, state: 'pending' | 'completed' | 'failed', updatedAt, resultSummary?)`,
   - `deleteByRetention(olderThan: Temporal.Instant, limit)` & `eraseRecipient(scope)` (GDPR / nFADP erasure).
2. **`NotificationTargetStorePort`:**
   - `register(record)` (upserts generation cleanly, enforces scoped isolation, never reuses retired target IDs),
   - `listActiveForRecipient(recipient, now)`,
   - `listByDevice(scope, deviceId)`,
   - `retireByGeneration({ tenantId?, addressDigest, endpointGeneration, reasonCode, retiredAt })`,
   - `quarantineTarget(scope, targetId, reasonCode, at)`,
   - `revokeTarget(scope, targetId, revokedAt)`,
   - `recordDeliverySuccess(targetId, deliveredAt)`,
   - `eraseRecipient(scope)`.
3. **`NotificationTopicStorePort`:**
   - `upsertTopic(topic)`, `deleteTopic(tenantId, topicKey)`,
   - `subscribe(topicRef, subscriberRef)`, `unsubscribe(topicRef, subscriberRef)`,
   - `listSubscribers(topicRef, cursor, limit)`, `listTopicsForSubscriber(subscriberRef)`.
4. **`NotificationPreferenceStorePort`:**
   - `getPreferences(scope)` → `{ globalMuted, channels, categories, quietHours, updatedAt }`,
   - `updatePreferences(scope, patch, updatedAt)` (supports optimistic concurrency `expectedVersion`).
5. **`NotificationLedgerStorePort`:**
   - `claimIdempotency(tenantId, idempotencyKey, claimedAt, ttl)` → `'claimed' | 'duplicate'`,
   - `appendAttempt(entry)` (immutable redacted audit record: `deliveryId`, `notificationId`, `channel`, `provider`, `relayOrigin`, `httpStatus`, `outcomeStatus`, `reasonCode`, `ttlSeconds`, `attemptNumber`, `recordedAt`, `traceId`),
   - `listAttempts(filter: { tenantId?, notificationId?, channel?, provider?, outcomeStatus?, cursor?, limit })`,
   - `deleteByRetention(olderThan, limit)`.

#### 4.2.7 Drizzle v1 Reference Store (`@netscript/plugin-notifications-core/drizzle`)

Aligned with **RFC 0019** (`defineDbSpace`), the Drizzle v1 adapter ships a compiled TypeScript space (`notificationsDbSpace`) with five normalized tables (`ns_notifications_inbox`, `ns_notifications_targets`, `ns_notifications_topics` + `ns_notifications_topic_subscribers`, `ns_notifications_preferences`, `ns_notifications_ledger`) supporting PostgreSQL, MySQL, MSSQL, and SQLite/Turso:
- Composite indexes on `(tenant_id, recipient_key, archived_at, snoozed_until, created_at DESC)` for fast tabbed inbox queries, `(snoozed_until) WHERE snoozed_until IS NOT NULL` for zero-full-scan snooze resurfacing, `(tenant_id, address_digest, endpoint_generation)` for atomic `410` generation sweeps, and `(tenant_id, idempotency_key)` unique index for deduplication.
- Optional `TargetSecretCipherPort` (`encrypt(plaintext) / decrypt(ciphertext)`) allowing applications to encrypt `p256dh`/`auth`/tokens at rest (explicitly noting that symmetric keys shared by web and worker protect against DB dumps, while write-only web custody requires asymmetric envelope encryption where only the worker holds the decryption key).
- Strict storage-vs-DTO separation: database rows are never returned directly over RPC.

#### 4.2.8 oRPC v1 Contract (`@netscript/plugin-notifications-core/contracts/v1`)

Conforms strictly to **`R-PLUGIN-SEAM`** (`packages/plugin/src/contract-base/mod.ts`), **`RFC 0012`**, and **`RFC 0013`**, with explicit `--isolatedDeclarations`-safe types (mirroring `packages/plugin-auth-core/src/contracts/v1/auth.contract.ts`):
- Spreads `BASE_PLUGIN_CONTRACT_ROUTES` (`GET /describe` returning `PluginCapabilities`).
- **Principal Inbox & Preferences routes** (`authentication: 'required'`):
  - `inbox.list` (`GET /v1/inbox`), `inbox.counts` (`GET /v1/inbox/counts`), `inbox.markSeen` (`POST /v1/inbox/seen`), `inbox.markRead` (`POST /v1/inbox/read`), `inbox.markUnread` (`POST /v1/inbox/unread`), `inbox.markAllRead` (`POST /v1/inbox/read-all`), `inbox.archive` (`POST /v1/inbox/archive`), `inbox.unarchive` (`POST /v1/inbox/unarchive`), `inbox.snooze` (`POST /v1/inbox/snooze`), `inbox.unsnooze` (`POST /v1/inbox/unsnooze`), `inbox.invokeAction` (`POST /v1/inbox/actions`).
  - `preferences.get` (`GET /v1/preferences`), `preferences.update` (`PATCH /v1/preferences`).
  - `targets.register` (`POST /v1/targets`), `targets.list` (`GET /v1/targets`), `targets.revoke` (`POST /v1/targets/revoke`), `targets.sendTest` (`POST /v1/targets/test`).
- **Capability-Bound routes** (`authentication: 'none'` at transport layer + mandatory server-side `CapabilityProofVerifierPort` validation on every call):
  - `capabilityTargets.status` (`POST /v1/capability/targets/status`), `capabilityTargets.register` (`POST /v1/capability/targets/register`), `capabilityTargets.revoke` (`POST /v1/capability/targets/revoke`).
- **Internal / Service Dispatch & Topic routes** (`audience: 'internal'` / authorized scopes `notifications:send`, `notifications:topics:write`, `notifications:inspect`):
  - `dispatch.send` (`POST /v1/dispatch`), `topics.upsert`, `topics.subscribe`, `topics.unsubscribe`, `ledger.list` (`GET /v1/ledger` — redacted).

#### 4.2.9 Durable Worker & Real-Time SSE Stream Seams

- **Workers (`@netscript/plugin-workers-core`):**
  - `notifications.outbox.deliver`: consumes enqueued push delivery intents, re-verifies recipient authority, current preferences, quiet/staffed hours, and computes clamped `ttlSeconds` immediately before invoking `PushProviderPort.send()`, persists redacted `NotificationLedgerStorePort` attempts, and executes generation-fenced retirement on `unregistered`.
  - `notifications.snooze.resurface`: periodic sweep claiming `snoozedUntil <= now` items, clearing `snoozedUntil`, incrementing unread counts, and publishing `notification.unsnoozed` stream events.
  - `notifications.retention.prune`: bounded batch pruning of expired ledger entries and archived inbox items per tenant retention policy.
- **Streams (`@netscript/plugin-streams-core`, `RFC 0009`):**
  - Defines typed stream topic `notifications.inbox` via `defineStreamSchema` with discriminated events: `notification.created`, `notification.updated`, `notification.read`, `notification.unread`, `notification.archived`, `notification.unarchived`, `notification.snoozed`, `notification.unsnoozed`, `notification.action_updated`, `notification.deleted`, `inbox.unread_count_changed`.
  - Exposed to browsers via `bindStreamProxy` / `createNetScriptStreamProxy` (`RFC 0009`) enforcing per-principal/per-capability `authorize`, periodic `recheck`, and monotonic revocation fencing (closing the SSE stream immediately on sign-out or capability revocation).

#### 4.2.10 Config, Secrets, Telemetry & Testing Kit

- **Config & Secrets (`@netscript/config`):** Non-secret configuration lives in runtime config topics (`notifications`); private credentials (VAPID private key PEM/JWK, FCM service-account JSON, APNs `.p8` key, optional target cipher key) are loaded via `@netscript/config` secret providers or `*_FILE` paths (matching `#2664`), supporting **multiple versioned keys simultaneously** (`vapidKeys: Record<string, VapidKeyPair>` + `activeVapidKeyVersion`) for zero-downtime key rotation and immediate compromise cutoff.
- **Telemetry (`@netscript/telemetry`):** Emits spans (`notifications.send`, `notifications.push.deliver`, `notifications.snooze.resurface`) and metrics (`notifications.dispatched.total`, `notifications.delivery.outcomes.total`, `notifications.delivery.duration_ms`, `notifications.targets.retired.total`). Mandatory attribute redaction strips all endpoints, tokens, keys, subjects, `Location` headers, raw provider bodies, and notification text — logging only `provider`, `relay.origin`, `http.status_code`, `outcome.status`, `outcome.reason_code`, `ttl.seconds`, and salted SHA-256 prefixes.
- **Testing & Conformance Kit (`@netscript/plugin-notifications-core/testing`):** Exports `createInMemoryNotificationStores()`, `createFakePushProvider()`, `createDeterministicNotificationClock()`, `verifyNotificationStoreConformance()`, `verifyPushProviderConformance()`, and `RFC8291_APPENDIX_A_VECTOR` + pure-WebCrypto loopback `aes128gcm` decryptor & ES256 VAPID verifier.

---

### 4.3 Thin First-Party Push Provider Adapters (Archetype 2)

#### 4.3.1 Shared Security & Transport Hardening Contract

Every `@netscript/push-*` adapter MUST enforce:
1. **Pure WebCrypto + Hardened `fetch`:** Uses `crypto.subtle` and an injectable `fetch` port (defaulting to global `fetch`) configured with `redirect: 'error'`, explicit `AbortSignal.timeout` / caller signal composition (default `10_000 ms`), and bounded response body reads (default `64 KiB` cap).
2. **Connection-Time Egress & SSRF Protection:** Validates target URLs at both registration and dispatch time: `https:` only (loopback HTTP allowed *exclusively* via an explicit non-production `allowLoopbackForTesting` test dialer that is physically separate from production origin allowlists), zero userinfo (`user:pass@`), zero fragments (`#`), port `443` only, strict rejection of raw IP literals / RFC 1918 / loopback / link-local / CGNAT / cloud metadata ranges, and explicit host/origin allowlist matching. *(DNS-rebinding TOCTOU boundary is documented explicitly: environments requiring strict connection-time IP pinning pair the adapter with an egress proxy or custom dialer.)*
3. **Scoped Deno Permissions & Zero Secret Leaks:** Works cleanly under narrow `--allow-net=<allowed-hosts>` and `--allow-env=<explicit-keys>` (zero `Object.keys(process.env)` calls). Thrown errors and diagnostic records NEVER embed endpoints, tokens, private keys, JWTs, `Location` headers, or raw provider response bodies.
4. **Injected `Temporal.Instant` Clock:** Zero `Date.now()` / `new Date()`.

#### 4.3.2 Phase 1 Adapter: `@netscript/push-webpush` (Zero Production npm Dependencies)

Implements `PushProviderPort` for W3C Web Push (**RFC 8030**, **RFC 8291**, **RFC 8292**, and **Declarative Web Push**):
- **RFC 8291 (`aes128gcm`) Payload Encryption:**
  - Validates `p256dh` decodes to **exact 65 bytes** starting with `0x04` and validates the point lies on the NIST P-256 curve (`crypto.subtle.importKey('raw', ..., { name: 'ECDH', namedCurve: 'P-256' })`).
  - Validates `auth` decodes to **exact 16 bytes** (rejecting 15-byte or 17-byte inputs fail-closed).
  - Generates a **fresh ephemeral P-256 ECDH key pair** and **fresh 16-byte CSPRNG salt** per message (injectable *only* via an internal test hook for deterministic RFC 8291 Appendix A verification — never reused across messages).
  - Derives IKM via HKDF-SHA-256 (`info = "WebPush: info\0" || ua_public || as_public`, `salt = auth_secret`, `L = 32`), CEK (`info = "Content-Encoding: aes128gcm\0"`, `L = 16`), and 12-byte nonce (`info = "Content-Encoding: nonce\0"`, `L = 12`).
  - Frames single-record `aes128gcm` header (`salt (16) || rs (4, uint32be 4096) || idlen (1, 65) || as_public (65)` = 86 bytes) + AES-128-GCM ciphertext of `plaintext || 0x02` (+ optional uniform padding) + 16-byte auth tag.
  - Enforces RFC 8291's 4096-byte ciphertext ceiling (returning `payload_too_large` pre-network when exceeded).
  - **Conformance Gate:** Must reproduce RFC 8291 Appendix A's exact **144-byte** wire body (SHA-256 `f976e174457c5111a0b05234e648bc012cb1e2b37949afce4d7b1e84752953c7`).
- **RFC 8292 (VAPID) ES256 Signing:**
  - Builds compact JWS header `{"typ":"JWT","alg":"ES256"}` and claims `{"aud": origin, "exp": expEpochSeconds, "sub": subject}` using injected `Temporal.Instant` (capped at `<= now + 24h`, rejecting invalid `mailto:` / `https:` subjects).
  - Signs with P-256 ECDSA SHA-256 via `crypto.subtle.sign`, emitting standard 64-byte IEEE P1363 signature (`Authorization: vapid t=<jwt>, k=<base64url-65B-pub>`).
  - Selects the signing key pair by `target.address.vapidKeyVersion` from the configured key ring, enabling zero-downtime key rotation and immediate compromised-key cutoff.
- **RFC 8030 Delivery Headers & Relay Allowlist:**
  - Sends `TTL` (strictly positive integer seconds), `Urgency`, optional `Topic` (validated `<= 32` URL-safe base64 chars), `Content-Encoding: aes128gcm`, `Content-Type: application/octet-stream` (or `application/notification+json` when Declarative Web Push header mode is negotiated).
  - Default curated allowlist: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.push.apple.com`, `*.notify.windows.com`, extensible via explicit config allowlist (never `*`).
  - Outcome mapping: `201`/`200`/`202` → `delivered`; `410` → `unregistered`; `404` → `quarantined` (or configurable `unregistered`); `429` → `rate_limited` with Temporal-parsed `Retry-After`; `413` → `payload_too_large`; `401`/`403` → `quarantined` + feeds scoped `(webpush, relayOrigin, vapidKeyVersion)` breaker; `400` → `invalid_target`; `5xx`/timeout/reset → `ambiguous_outcome`.

#### 4.3.3 Phase 1 Adapter: `@netscript/push-fcm` (Supersedes `#2398`)

Implements `PushProviderPort` for **Firebase Cloud Messaging HTTP v1** (`https://fcm.googleapis.com/v1/projects/{projectId}/messages:send`):
- **Pure WebCrypto OAuth2 Token Exchange:** Parses PKCS#8 RSA private key from the configured service account (`@netscript/config` / `*_FILE`), signs RS256 assertion JWT (`scope: https://www.googleapis.com/auth/firebase.messaging`, `aud: https://oauth2.googleapis.com/token`, `iat`/`exp` from injected `Temporal.Instant`), exchanges at Google OAuth2 token endpoint, and caches the access token in memory with a configurable early-refresh skew (default `300 s`), coalescing concurrent refreshes via a single in-flight promise.
- **Full Message Mapping:** Maps `PushDeliveryRequest` to FCM HTTP v1 `message`:
  - `token` (supporting both `fcm_token` and transitional `fid` while tracking `identifierKind`),
  - `notification` (omitted for `silent` / data-only messages),
  - `data` (validated string-to-string map),
  - `android`: `ttl: "${ttlSeconds}s"`, `collapse_key`, `priority` (`HIGH` / `NORMAL`), `notification.channel_id`, `notification.tag`,
  - `webpush.headers`: `TTL`, `Urgency`, `Topic` (explicitly closing the Appwrite `2.8.0` omission when FCM is used for web tokens),
  - `apns`: `headers['apns-expiration']`, `headers['apns-collapse-id']`, `headers['apns-priority']`, `payload.aps` (`badge`, `content-available`).
- **Outcome Mapping:** Inspects structured FCM error `details[].errorCode`: `UNREGISTERED` → `unregistered`; `SENDER_ID_MISMATCH` / `THIRD_PARTY_AUTH_ERROR` → `invalid_config` / `quarantined`; `INVALID_ARGUMENT` → `invalid_target`; `QUOTA_EXCEEDED` / `429` → `rate_limited`; `UNAVAILABLE` / `INTERNAL` / `5xx` / timeout → `ambiguous_outcome`.

#### 4.3.4 Phase 2 Adapters (Contract Locked Now, Zero Breaking Changes)

- **`@netscript/push-apns`:** Apple APNs HTTP/2 (`https://api.push.apple.com/3/device/{token}` and sandbox) using pure WebCrypto ES256 `.p8` provider tokens cached for 50 minutes (Apple limit: 60 minutes) via injected `Temporal.Instant`, setting `apns-expiration` (`now.epochSeconds + ttlSeconds`), `apns-collapse-id`, `apns-push-type`, `apns-priority`, and mapping `Unregistered` / `BadDeviceToken` → `unregistered` and `ExpiredProviderToken` → automatic single token refresh + retry.
- **`@netscript/push-unifiedpush`:** Sovereign native Android push without Google Play Services, reusing `@netscript/push-webpush`'s RFC 8030/8291 encryption & HTTP sender against user-chosen UnifiedPush distributor endpoints (e.g. self-hosted `ntfy`) with strict distributor allowlisting.
- **`@netscript/push-mqtt` *(optional)*:** Aspire-orchestrated self-hosted MQTT/WS broker adapter with durable sequence ledger for foreground and sovereign Android background delivery.
- **`@netscript/push-appwrite` *(optional bridge)*:** Thin `PushProviderPort` adapter delegating native mobile targets to Appwrite Messaging while encoding Appwrite `2.8.0`'s verified runtime rules (`Users.listTargets` over cached `Users.getTarget`, explicit `X-Appwrite-Project` header on direct `client.call`, explicit `Temporal.Instant` session expiry verification, and refusal of strict staffed-hours web push cutoffs unless upstream Appwrite ships `webpush.headers.TTL`).

---

### 4.4 Thin Delivery Plugin: `plugins/notifications` (Archetype 5)

Mirroring `plugins/auth`, `plugins/notifications` stays strictly thin:
- **`mod.ts` / `src/public/mod.ts`:** Exports `notificationsPlugin` (`definePlugin('@netscript/plugin-notifications', ...)`), declaring:
  - `.withService({ name: 'notifications-api', entrypoint: './services/src/main.ts' })` built exclusively via `@netscript/plugin/service`'s `createPluginService`,
  - `.withContractVersions([{ version: 'v1', loader: './contracts/v1/mod.ts' }])` re-exporting `notificationsContractV1` from `@netscript/plugin-notifications-core`,
  - `.withSdkClients(...)` (`RFC 0001`) pointing to `@netscript/plugin-notifications-core/sdk`,
  - `.withStreamTopics([{ name: 'notifications.inbox' }])` (`RFC 0009`),
  - `.withRuntimeConfigTopics([{ name: 'notifications' }])`,
  - Drizzle space contribution (`RFC 0019`), worker jobs contribution (`outbox.deliver`, `snooze.resurface`, `retention.prune`), DevTools contribution (`RFC 0005`), and CLI doctor checks (`notifications-config`, `notifications-adapters`, `notifications-store`).
- **Scaffolding (`scaffold.ts` / `src/adapter/plugin.ts`):**
  - `netscript plugin add notifications` emits typesafe userland glue (never raw template copies): `notifications/plugin.ts`, `notifications/contract.ts`, `notifications/client.ts`, optional `--with-sw` scoped zero-PII Service Worker (`apps/web/static/notifications/push-sw.js` or scoped Fresh route) + `PushPermissionBanner` wiring.
  - Every scaffolder emitter is pinned by golden tests.
- **`netscript plugin doctor` checks (zero secrets in output):**
  1. Verifies configured provider adapters (`webpush`, `fcm`, etc.) resolve and parse valid keys (`vapidKeyVersion` ring, PKCS#8 RSA key structure, APNs `.p8` key structure) without printing key material.
  2. Verifies push-relay origin allowlist contains no wildcards (`*`), non-HTTPS entries, or private IP ranges in production mode.
  3. Verifies active Store Port connectivity and Drizzle schema/migration alignment.
  4. Verifies worker queue & SSE stream proxy registration and runs a redacted dry-run health probe (`GET /health`).
- **Full `R-PLUGIN-PARITY` Verification:** Ships `verify-plugin.ts`, contract-soundness test exercising `notificationsContractV1`, and a `scaffold.runtime` E2E case in `packages/cli/e2e/` (`install → generate → type-check → Aspire start → health/inbox/push smoke → cleanup`).

---

### 4.5 Full-Spectrum Fresh UI Architecture (`L0`–`L4`)

Guided by `docs/design-system/ARCHITECTURE.md` and `docs/design-system/GUIDELINES.md`, taking functional inspiration from **Novu `<Inbox>`** and **shadcn/ui inbox templates (MIT)**, and visual/pattern cues from **AlignUI (MIT code/patterns only — strictly zero AlignUI Figma Pro assets or proprietary marks)**:

#### 4.5.1 Transport-Independent Data Source Contract

The UI never hard-codes `plugins/notifications` or browser Push APIs. All Inbox components consume a minimal `NotificationInboxDataSource<TItem>` interface defined in `@netscript/fresh-ui/interactive`:

```ts
export interface InboxNotificationItem<TPayload = unknown, TKind extends string = string> {
  readonly id: string;
  readonly kind: TKind;
  readonly category?: string;
  readonly severity: 'info' | 'success' | 'warning' | 'urgent';
  readonly title: string;
  readonly body?: string;
  readonly href?: string;
  readonly icon?: string;
  readonly avatarUrl?: string;
  readonly createdAt: string; // ISO-8601 UTC instant parsed via Temporal.Instant
  readonly seenAt?: string | null;
  readonly readAt?: string | null;
  readonly archivedAt?: string | null;
  readonly snoozedUntil?: string | null;
  readonly deliveredChannels?: readonly ('in_app' | 'push' | 'email' | 'sms')[];
  readonly actions?: readonly InboxNotificationAction[];
  readonly payload: TPayload;
}
```

- **Standalone usage:** Apps supply `createInMemoryInboxDataSource` or a custom REST/oRPC implementation — zero push packages, zero Service Worker, zero plugin required.
- **Push-connected usage:** `@netscript/plugin-notifications-core/sdk` exports `createPluginInboxDataSource(client, contract)` which narrows `TItem` to the exact discriminated union derived from `defineNotificationContract`, subscribes to the `RFC 0009` SSE stream for live updates, reconciles `seenAt`/`readAt` across browser tabs (and `navigator.setAppBadge?.(unreadCount)` when supported), and exposes a typed `PushSubscriptionController` for `PushPermissionBanner` and `PushDeviceList`.

#### 4.5.2 Layer-by-Layer Placement (`L0`–`L4`)

| Layer | Location | Artifacts & Contracts |
| :---: | --- | --- |
| **L0** *(State machines — no markup, no tokens)* | `packages/fresh-ui/src/runtime/notification-inbox/` (`@netscript/fresh-ui/interactive`) | Preact-signal hooks: **`useNotificationInbox`** (tabs, cursor pagination, optimistic read/unread/archive/snooze/unsnooze/mark-all-read/action states with rollback, SSE + `BroadcastChannel` cross-tab sync, roving keyboard focus, injected `Temporal` clock), **`useNotificationPreferences`** (global mute, category × channel matrix, quiet/staffed-hours schedule + IANA timezone), **`usePushSubscription`** (capability-based feature detection, iOS standalone PWA & in-app browser detection, permission & session-reactivation state machine, subscribe/unsubscribe/revoke/test). |
| **L1** *(Headless primitives + `contracts.json`)* | `packages/fresh-ui/src/runtime/notification-inbox/*.tsx` + `packages/fresh-ui/contracts.json` | SSR-first unstyled parts emitting `data-scope`, `data-part`, `data-state`, `data-variant`, `data-size`, `data-tone`, WAI-ARIA APG roles, and keyboard maps:<br>1. `NotificationBell` (`root`, `trigger`, `icon`, `badge`, `dot`, `live-region`)<br>2. `NotificationPopover` (composes L0 `usePopover` — native Popover API + CSS anchor positioning)<br>3. `NotificationDrawer` (composes L0 `useDrawer` — native `<dialog>` for mobile viewports)<br>4. `NotificationTabs` (`all`, `unread`, `snoozed`, `archived` + custom typed filter tabs with live count badges)<br>5. `NotificationFeed` (date-grouped sections via `Temporal`, loading skeletons, per-tab empty states, error/retry, cursor load-more)<br>6. `NotificationItem` (unread dot, avatar/icon, title, body, relative `Temporal` time, channel badge, snoozed chip, hover/focus quick actions, keyboard `j`/`k`/Arrows + `Enter`/`r`/`s`/`e`)<br>7. `NotificationSnoozeMenu` (presets *1h / Later today / Tomorrow morning / Next week* + custom `Temporal` date/time picker)<br>8. `NotificationActions` (typed primary/secondary/destructive action buttons with `idle \| pending \| completed \| failed` states)<br>9. `NotificationPreferences` (global mute, category × channel switches, quiet/staffed hours + timezone, embedded push devices when wired)<br>10. `NotificationToast` (live toast surface aligned with existing `Toast` island + action & click-through)<br>11. `PushPermissionBanner` (`prompt \| install_required \| in_app_browser \| denied \| reactivate_required` states)<br>12. `PushDeviceList` (enrolled devices, current device indicator, last-active time, per-device revoke) |
| **L2** *(DTCG 2025.10 tokens across all themes)* | `packages/fresh-ui/tokens/v2/component.tokens.json` → `packages/fresh-ui-themes` | Component tokens under `component.notification.*` (`--ns-component-notification-bg`, `-fg`, `-border`, `-hover`, `-unread-bg`, `-unread-dot`, `-badge-bg`, `-badge-fg`, `-snooze-bg`, `-snooze-fg`, `-radius`, `-shadow`) aliasing **only** existing core semantic roles (`surface/*`, `text/*`, `border/*`, `primary/*`, `info/*`, `warning/*`, `destructive/*`, `radius/*`, `motion/*`). Zero raw color literals. Compiled across all 11 theme languages & 7 Studio flavors (Light + Dark) with zero dark-mode inversions and full WCAG 2.2 AA contrast (`>= 4.5:1` text, `>= 3:1` controls/indicators, `>= 24px` desktop / `44px` touch targets). |
| **L3** *(Open-code copy-source registry)* | `packages/fresh-ui/registry/components/ui/notification-*.{tsx,css}` + `registry/islands/NotificationInboxIsland.tsx` | Copy-owned items registered in `registry.json` (`netscript ui:add`), declaring every composition seam explicitly in `registryDependencies` (`button`, `icon-button`, `badge`, `tabs`, `popover`, `sheet`, `switch`, `empty-state`, `skeleton`, `avatar`, `inline-notice`, `calendar`, `toast`) to pass `l2-composition-seams.test.ts`, CSS byte budgets (`componentCss`, `blocksCss`), and axe baseline checks. |
| **L4** *(Blocks, SDK, A2UI & MCP Apps)* | `registry:block` (`notification-inbox`) + `./a2ui` + `./mcp-apps` | Drop-in responsive `<NotificationInbox />` block (`layer: 3`, Popover on desktop ↔ Drawer on mobile, view switch between Feed and Preferences, optional Push opt-in & Device List). `contracts.json` automatically feeds the A2UI 1.0 generative catalog (`RFC 0014`) and Figma Code Connect. |

---

### 4.6 DevTools Notification & Push Inspector & MCP Contributions (`RFC 0005`, `0010`, `0014`)

Follows `@netscript/devtools-core`'s closed-vocabulary architecture strictly:
1. **DevTools Zones:**
   - Contributes default panels to universal `plugin.detail/v1` (works immediately on any DevTools host).
   - Adds a host-owned `notifications.console/v1` zone and `NotificationsConsoleData` contract to `@netscript/devtools-core` (`DEVTOOLS_ZONE_IDS` and `DevToolsZoneContextMap`), keeping the vocabulary closed and host-owned per RFC 0005.
2. **Inspector Panels (rendered via closed `DevToolsUiNode` vocabulary + optional `mcp-app-resource` interactive console):**
   - **Live Feed & Delivery Ledger:** Filterable table by channel (`in_app`, `webpush`, `fcm`, `apns`, `unifiedpush`), outcome (`delivered`, `unregistered`, `quarantined`, `rate_limited`, `suppressed`, `ambiguous_outcome`), tenant, and recipient digest, with `aspire.trace` deep links.
   - **Redacted Envelope & Outcome Inspector:** Key-value & JSON code view showing computed `ttlSeconds`, `urgency`, `web_push: 8030` declarative flag, `relayOrigin`, `httpStatus`, and outcome reason — **strictly redacting** raw endpoint URLs, tokens, keys, and message body PII.
   - **Interactive Test Notification & Simulated Push Trigger:** Dispatches a synthetic test item or dry-run push through the gateway and renders the exact CLI-equivalent command block (`code` node, per RFC 0005's mutation parity rule).
   - **Dead-Target Retirement & Circuit-Breaker Status:** Live table of `(provider, relayOrigin, keyVersion)` breaker state (`closed | open | half_open`), active vs retired generation counts, and recent retirement reasons.
   - **Quiet/Staffed-Hours & Preference Simulator:** Pure evaluation form taking a recipient/schedule, IANA timezone, and test `Temporal.Instant` (including DST spring-forward/fall-back timestamps) and displaying open/closed status, next window boundary, and resulting clamped `ttlSeconds` without transmitting anything.
3. **Frontend & MCP Contributions:**
   - Exposes `@netscript/plugin-frontend-core` schema descriptors with `RedactedSecretHandle` (`__NS_REDACTED_SECRET__`) for provider credentials so secrets never cross into browser DevTools.
   - Exposes diagnostic MCP tools (`notifications_inspect_ledger`, `notifications_simulate_window`, `notifications_doctor`) gated by `@netscript/mcp`'s read-only/redacted policy.

---

### 4.7 Security, Privacy & Compliance Invariants

| Threat / Failure Mode | Mandatory Defense in This RFC | Verification Gate |
| --- | --- | --- |
| **SSRF / Redirect-based exfiltration via malicious push endpoint** | Strict `https:`-only origin allowlist (default curated browser relays; no `*`), port 443, reject IP literals / private/loopback/metadata/userinfo/fragments, `fetch(..., { redirect: 'error' })`, bounded `64 KiB` reads, `AbortSignal` deadline, separate test-only loopback dialer. | Loopback `301`/`302`/`307`/`308` redirect trap test asserting `0` trap hits & `0` `Location` leakage; 25+ URL/IP rejection matrix. |
| **Cryptographic key / plaintext leakage (`ECE_KEYLOG`, logs, errors)** | Zero `npm:web-push` / `http_ece` dependency; pure WebCrypto; strict error/telemetry redactor stripping endpoints, tokens, keys, JWTs, and raw provider bodies. | Automated sentinel redaction suite asserting `0` leaked secret sentinels across stdout, stderr, logs, spans, and thrown errors. |
| **Lock-screen PII exposure** | Channel-specific projections (`project.inApp` vs `project.push`), optional contract-level PII/size validator, neutral Declarative Web Push default (`web_push: 8030`), clean navigation URLs with zero tokens in URLs/fragments/notification `data`. | Decrypted wire payload inspection test asserting `web_push: 8030` schema and `0` forbidden PII sentinels. |
| **Out-of-window / post-sign-out wakeups** | Pure `Temporal` delivery window evaluation (`{ overflow: 'reject', disambiguation: 'reject', offset: 'reject' }`), recomputed `TTL = floor(D - now - skew)` at every attempt, fail-closed suppression when `ttlSeconds <= 0`, earliest-boundary session/grant expiry. | Zurich DST (`2026-03-29`, `2026-10-25`, `2027-03-28`, `2027-10-31`) tests under `TZ=UTC` and `TZ=America/New_York`; expired-session 0-send test. |
| **Cross-grant collision & stale `410` clobbering rotated target** | Separate `NotificationTargetRecord` per grant with monotonic `endpointGeneration`; withdrawing one grant never calls client `unsubscribe()`; `410` retires only records matching `(tenantId, addressDigest, endpointGeneration)`, leaving replacement `G2` and sibling tenants intact. | Multi-grant shared-endpoint & stale-generation `410` conformance tests. |
| **Duplicate alerts on ambiguous relay failure (`dropped 201` / timeout / `5xx`)** | Classifies ambiguous outcomes distinctly from definite `429 Retry-After`; default `0` automatic resends on ambiguity; 1 rate-budget debit. | Loopback TCP drop-after-body test asserting `ambiguous_outcome`, `attempts === 1`, `retries === 0`. |
| **Single bad target tripping global health** | Single `401`/`403` quarantines only that binding; circuit breaker scoped to `(provider, relayOrigin, keyVersion)` requiring corroborated failures across distinct targets; `/health/ready` stays green for unaffected relays & in-app inbox. | Scoped breaker test isolating `(apns, v1)` while `(fcm, v1)` and `(apns, v2)` stay healthy. |
| **WebKit silent-push subscription revocation** | Never performs silent SW discard; promotes Declarative Web Push (`web_push: 8030`) and requires legacy SW template to always call `showNotification()` with a constant neutral fallback even on malformed JSON. | Legacy SW unit/browser test covering valid, empty, and malformed payloads. |
| **Shared-device dirty handoff & data retention** | Capability grants carry zero persistent cookies/tokens; principal targets require explicit session binding and reactivation after session change; every Store Port implements `eraseRecipient` and `deleteByRetention`. | Erasure & retention conformance tests across all 5 Store Ports. |

---

## Drawbacks

1. **In-house RFC 8291 / RFC 8292 WebCrypto maintenance:** Implementing `aes128gcm` framing and ES256 VAPID signing directly in `@netscript/push-webpush` places cryptographic correctness responsibility on NetScript. This is bounded (~150–200 LoC over Deno's audited Rust WebCrypto primitives `ECDH`, `HKDF`, `AES-GCM`, `ECDSA`), zero custom curve math is written, and correctness is mechanically pinned by RFC 8291 Appendix A's exact 144-byte vector plus randomized loopback interoperability tests.
2. **Workspace & UI surface growth:** Adds 3 Phase 1 packages (`plugin-notifications-core`, `push-webpush`, `push-fcm`), 1 thin plugin (`plugins/notifications`), 12 Fresh UI L1 primitives/L3 components + 1 L4 block, and 1 DevTools zone. All new UI CSS must stay within `@netscript/fresh-ui`'s `componentCss` / `blocksCss` budgets and JSR's 5 MB publish limit.
3. **Phase 2 protocol diversity:** Maintaining APNs HTTP/2, UnifiedPush, and optional MQTT/Appwrite bridges adds ongoing CI/mock maintenance; deferring them cleanly to Phase 2 while locking `PushProviderPort` now keeps Phase 1 lean and verifiable.

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected (or Scoped as Optional) |
| --- | --- | --- |
| **Rely on Appwrite Messaging / self-hosted MQTT for Web Push** | Already present in some adopter stacks. | Disqualified for Web Push: browsers kill background sockets on closed tabs and iOS PWAs; Appwrite `2.8.0` lacks a native VAPID Web Push adapter and omits `webpush.headers.TTL`; Appwrite requires a global `userId` (blocking account-free capability grants). Kept strictly as an optional Phase 2 bridge (`@netscript/push-appwrite`) for native mobile apps. |
| **Wrap `npm:web-push@4.0.0` or `jsr:@negrel/webpush@0.5.0`** | Avoids authoring RFC 8291/8292 glue. | `web-push@4.0.0` fails scoped `--allow-env` (via `debug@4.4.3`), breaks future `Temporal` clocks (ambient `Date` guard), pulls 17 packages (`MPL-2.0`), and carries `ECE_KEYLOG` risk; `@negrel/webpush@0.5.0` reuses ECDH keys (violating RFC 8291 §3.1) and lacks injected clock/redirect guards. Pure Deno WebCrypto eliminates all of these with 0 runtime npm deps. |
| **Require third-party SaaS (Novu Cloud, OneSignal, Knock, Firebase Web)** | Fast initial UI/push setup. | Violates NetScript's sovereignty-first principle, forces external cloud accounts/billing/data transfers even for basic W3C Web Push, and couples the In-App Inbox to a vendor backend. |
| **Polyglot subprocess workers (Python/Rust/.NET)** | Reuses external ecosystem push libraries. | Subprocess spawning bypasses Deno's capability sandbox (`--allow-net`/`--allow-env`), adds container size and IPC latency for primitives Deno's Rust WebCrypto executes natively in-process. |
| **Ship push primitives only without Fresh UI Inbox** | Smaller Phase 1 surface. | Forces every NetScript adopter to hand-roll notification bells, unread feeds, tabs, snooze, preferences, and SSE reconciliation, and forfeits end-to-end compile-time typing between push and in-app notifications. |

---

## Breaking Changes and Migration

- **Breaking changes:** **None.** This proposal is 100% additive across new packages, a new plugin, additive Fresh UI `L0`–`L4` items, additive DTCG component tokens (aliasing existing semantic roles), and one additive host zone in `@netscript/devtools-core`. Existing apps, plugins, and Fresh UI themes continue working unchanged.
- **Migration for `#2398` adopters (e.g. Atelier Cockpit):** Replace local `packages/adapters/fcm-push` with `@netscript/push-fcm` behind `@netscript/plugin-notifications-core` (or invoke `createFcmPushProvider` directly from an existing `@netscript/plugin-workers` job during incremental migration).
- **Migration for Garage Booking (`#1657` / `#1659`):** Adopt `@netscript/push-webpush` + `@netscript/plugin-notifications-core`'s `evaluateDeliveryWindow` / `computeClampedPushTtl` + custom Appwrite TablesDB implementations of the 5 narrow Store Ports, immediately unblocking both staff operational push (with strict staffed-hours `TTL`) and account-free customer booking push under one audited transport.
- **Migration for Ledgerline & multi-tenant SaaS apps:** Adopt `<NotificationInbox />` immediately via `netscript ui:add notification-inbox` (standalone or paired with `plugins/notifications` + Drizzle v1 store + SSE stream proxy).

---

## Prior Art

- **Push & Web Standards:** W3C Push API, [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030.html) (Generic Event Delivery Using HTTP Push), [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291.html) (Message Encryption for Web Push, `aes128gcm`), [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292.html) (VAPID), Apple Declarative Web Push (`web_push: 8030`), Firebase Cloud Messaging HTTP v1, Apple APNs HTTP/2, [UnifiedPush](https://unifiedpush.org/).
- **In-App Inbox & Design Systems:** [Novu `<Inbox>`](https://docs.novu.co/platform/inbox/overview) (composable tabs, snooze, actions, preferences, headless hooks, real-time sync), shadcn/ui inbox patterns (MIT), AlignUI notification patterns (MIT code/patterns only — zero Figma Pro assets or proprietary marks).
- **NetScript Internal Precedents:** `#2664` (`@netscript/plugin-directory-core` + `@netscript/directory-ldap` + `./testing` conformance kit), `plugins/auth` + `@netscript/plugin-auth-core` (`R-PLUGIN-THIN` / `R-PLUGIN-SEAM` reference), `RFC 0001` (SDK contributions), `RFC 0005` (DevTools contributions), `RFC 0009` (Authorizing stream proxy), `RFC 0010` (Frontend contributions), `RFC 0012`/`0013` (oRPC v2), `RFC 0014` (A2UI & MCP Apps), `RFC 0018` (Multi-runtime), `RFC 0019` (Drizzle v1).

---

## Phased Delivery & Verification Plan

### Phase 0 — RFC Ratification (This Document)
- Draft `rfcs/0000-notifications-push-inbox.md`, open draft RFC PR (`Part of #2890`), complete multi-model independent review loop, address all findings, and assign RFC number upon acceptance.

### Phase 1 — Figma Design, Core Backend, Web Push + FCM, Fresh UI `L0`–`L4`, DevTools & Canary Release
1. **Figma Design & Audits:** Complete NetScript Figma frames for Fresh UI Inbox primitives (`L2`–`L4`), Preferences, Push Permission & Device states, and DevTools Notification & Push Inspector across Light + Dark and Desktop + Mobile, validated by independent Design and UX audits.
2. **Core & Backend Implementation:** Implement `@netscript/plugin-notifications-core`, `@netscript/push-webpush`, `@netscript/push-fcm`, `plugins/notifications`, `@netscript/devtools-core` additive zone, CLI scaffolder + `plugin doctor`, `10-codebase-verdict-and-handoff.md` parity rows, and unit + conformance suites (including RFC 8291 Appendix A 144-byte exact vector, DST dual-TZ tests, redirect traps, and redaction sentinels). Complete dual independent backend reviews.
3. **Fresh UI & DevTools Implementation:** Implement L0 hooks, L1 headless primitives + `contracts.json`, L2 DTCG `tokens/v2/` + `@netscript/fresh-ui-themes` rebuild, L3 copy-source registry items, L4 `<NotificationInbox />` block, client SDK, and DevTools panel matching approved Figma frames. Complete independent UI/token/style review.
4. **End-to-End Verification & Canary Release:** Pass `deno task check`, `lint`, `fmt:check`, `doc:lint`, `arch:check`, `publish:dry-run`, `l2-composition-seams.test.ts`, `publish-size.test.ts`, real-browser E2E (standalone Inbox, push-connected Inbox, Web Push loopback, FCM mock, snooze/archive/read/quiet-hours, DevTools inspector), and `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`. Complete final pre-merge review, merge, and dispatch the coordinated **canary release cut** (`.agents/skills/netscript-release`).

### Phase 2 — Native Mobile Full Parity (Post-Canary, Zero Breaking Changes)
- Ship `@netscript/push-apns`, `@netscript/push-unifiedpush`, and optional `@netscript/push-mqtt` / `@netscript/push-appwrite` adapters conforming to the locked `PushProviderPort` conformance kit.

---

## Unresolved Questions

1. **Default `404` retirement policy per Web Push relay:** Should HTTP `404` on Mozilla Autopush / Apple Web Push retire on the first occurrence or after a default quarantine threshold of 2 consecutive `404`s to guard against transient relay path errors? *(Proposed default: quarantine on first `404`, retire on second consecutive `404` or any `410`.)*
2. **Notification Digest & Batching Hooks:** Should `NotificationPreferenceStorePort` reserve an optional `digestFrequency?: 'instant' | 'hourly' | 'daily'` field in v1 schemas now (no-op until Phase 2 digest worker lands) to avoid a future schema migration? *(Proposed: yes, optional reserved field defaulting to `'instant'`.)*
3. **Cross-tab SSE Connection Sharing:** Should L0 `useNotificationInbox` use `BroadcastChannel` leader election in Phase 1 to share a single SSE connection across tabs on the same origin, or start with per-tab SSE + `BroadcastChannel` state mirroring? *(Proposed: per-tab SSE + `BroadcastChannel` state sync in Phase 1, with leader election as a non-breaking L0 enhancement.)*

---

## Future Possibilities

- **Additional Channels on the Same Contract:** `@netscript/channel-email` (SMTP/Resend/Postmark), `@netscript/channel-sms` (Bird/Twilio), and webhook/Slack/Teams adapters consuming the same `defineNotificationContract`, preferences, quiet hours, and ledger.
- **Stateful Multi-Step Escalation Workflows:** Integrating `@netscript/plugin-sagas-core` (e.g. *send in-app → wait 10 min → if unread, escalate to push → if unhandled, escalate to SMS*).
- **Digest Aggregation & Smart Batching:** Collapsing high-frequency activity notifications into scheduled summaries via `@netscript/plugin-workers-core`.
- **Native Desktop & Live Activities:** Wiring `NotificationInbox` directly into `@netscript/fresh-ui/desktop` (`RFC 0007`) and APNs Live Activity push updates.
