---
type: concept
title: Identity and notifications
status: shipped
task: Check a principal against the directory and deliver a notification
when: A role depends on live membership or a recipient limits delivery
symbols:
  - '@netscript/plugin-auth-core#AuthBackendPort'
  - '@netscript/plugin-directory-core#DirectoryPort'
---

<!-- role: title -->

# Identity and notifications

<!-- role: lede -->

A session identifies the caller. The service checks current directory membership before it sends a
notification.

<!-- role: meta -->

[Directory access](/explore/?view=system&scenario=auth-directory&scale=path&path=auth-directory)

<!-- role: section -->

## Session lifecycle

<!-- role: body -->

`plugins/auth` resolves a `Principal` through `AuthBackendPort`. Choose `@netscript/auth-workos` for
WorkOS single sign-on and revocation. The `@netscript/auth-better-auth` backend supports Better Auth
plugins. Its `./passwordless` entry point supports email codes, magic links and phone codes.

<!-- role: body -->

With KV OAuth (`@netscript/auth-kv-oauth`), `__Host-ns_session` identifies the session. Check expiry
and apply role-based access control (RBAC) on protected requests. Global sign-out revokes the user’s
sessions across devices.

<!-- role: figure -->
<!-- drawing: identity-flow -->

Resolve the principal before checking access to the service.

<!-- role: section -->

## Directory access

<!-- role: body -->

Use `@netscript/directory-ldap` for Active Directory and Samba AD over strict TLS. Supply bind
credentials through `*_FILE` settings. The adapter builds filters with the `ldapts` syntax tree so
user input stays a filter value.

<!-- role: body -->

Resolve the immutable `DirectoryRef` through `DirectoryPort`. Reject disabled or expired accounts
before checking transitive group membership with `memberOfAny`.

<!-- role: code -->
<!-- file: services/members/access.ts -->

```ts
import type { DirectoryPort, DirectoryRef } from '@netscript/plugin-directory-core';
export async function inGroup(directory: DirectoryPort, user: DirectoryRef, groupId: string) {
  const { memberOf } = await directory.memberOfAny(
    { user, candidateGroupIds: [groupId] },
    { timeoutMs: 2_000 },
  );
  return memberOf.includes(groupId);
}
```

<!-- role: section -->

## Delivery preferences

<!-- role: body -->

`plugins/notifications` exposes 36 oRPC procedures. The contract defines 35 HTTP paths for
operations such as inbox management and delivery, plus the mandatory `describe` procedure. A
separate SSE stream proxy pushes inbox updates. Check the recipient’s channel preferences and quiet
hours before the processor sends a message.

<!-- role: section -->

## Providers

<!-- role: body -->

`@netscript/email` supports `smtp`, `resend` and `bird`. `@netscript/sms` supports `bird` and
`twilio`. Send device notifications through FCM HTTP v1 with `@netscript/push-fcm` and browser
notifications through `@netscript/push-webpush`.

<!-- role: section -->

## Delivery inspection

<!-- role: body -->

Use signed delivery webhooks to receive status updates from providers. Follow a delivery attempt in
the DevTools console. Compare the provider result with the subscription state in the MCP App
Inspector before retrying.

<!-- role: next -->

- [Web and desktop](/architecture/web-and-desktop/)
