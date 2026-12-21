---
type: guide
title: Configure authentication and directory access
status: shipped
task: Restrict the member list to an active directory group
when: A signed-in user can lose access before the session expires
touches:
  - { path: auth/session.ts, ownership: yours }
  - { path: directory.ts, ownership: yours }
  - { path: members/authorize.ts, ownership: yours }
commands:
  - netscript plugin install @netscript/plugin-auth
symbols:
  - '@netscript/plugin-auth-core/ports#AuthBackendPort'
  - '@netscript/directory-ldap#createLdapDirectoryPort'
  - '@netscript/plugin-directory-core#DirectoryPort'
  - '@netscript/plugin-directory-core/domain#isDirectoryUserActive'
---

<!-- role: title -->

# Configure authentication and directory access

<!-- role: lede -->

Protect the member list with a live group check. A disabled account must lose access even when the
browser still has a valid session.

<!-- role: meta -->

<!-- system-path: Authentication and directory access -->

[Open path in Explorer](/explore/?view=system&scenario=auth-directory&scale=path&path=auth-directory&node=directory-ldap)

<!-- role: step -->

## Select a backend

<!-- role: body -->

Run `netscript plugin install @netscript/plugin-auth`. Set `NETSCRIPT_AUTH_BACKEND` before starting
the auth service. The plugin resolves one `AuthBackendPort` at startup. Switching providers keeps
the `/api/v1/auth/*` contract and the `Principal` used for role checks.

<!-- role: table -->

| Backend              | Session setup                                                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kv-oauth` (default) | Set the OAuth client ID, secret and redirect URI. The callback stores the session in Deno KV and sets `__Host-ns_session` over HTTPS.                                                                             |
| `workos`             | Give `createWorkosBackend` the WorkOS client and cookie password. Use AuthKit for sign-in and verify its sealed session.                                                                                          |
| `better-auth`        | Pass the Better Auth instance and session token secret to `createBetterAuthBackend`. Configure plugins on that instance. For email OTP, magic links or phone OTP, use `@netscript/auth-better-auth/passwordless`. |

<!-- role: body -->

Use the interactive sign-in and callback operations only with KV OAuth. On each protected request,
resolve the session and map an active session to a principal. Forward refreshed cookies to the
browser. Reject expired or revoked sessions before checking roles. For a cookie session, resolve the
subject on the server.

<!-- role: code -->

<!-- file: auth/session.ts -->

```ts
import type { AuthBackendPort, AuthnRequest } from '@netscript/plugin-auth-core/ports';

export async function subjectFor(
  backend: AuthBackendPort,
  request: AuthnRequest,
  responseHeaders: Headers,
) {
  const result = await backend.authenticate(request);
  if (!result.ok) return undefined;
  for (const cookie of result.setCookies ?? []) {
    responseHeaders.append('Set-Cookie', cookie);
  }
  return result.principal.subject;
}
```

<!-- role: step -->

## Connect the directory

<!-- role: body -->

Use `@netscript/directory-ldap` for Active Directory or Samba AD over strict TLS. Mount the
read-only bind account password as a secret. Set `LDAP_BIND_PASSWORD_FILE` to its path and supply
the CA certificate for the controller.

<!-- role: code -->

<!-- file: directory.ts -->

```ts
import { createLdapDirectoryPort } from '@netscript/directory-ldap';

const passwordFile = Deno.env.get('LDAP_BIND_PASSWORD_FILE');
if (!passwordFile) throw new Error('Set LDAP_BIND_PASSWORD_FILE');

export const directory = await createLdapDirectoryPort({
  directoryInstance: 'corp',
  urls: ['ldaps://dc.acme.example:636'],
  baseDn: 'DC=acme,DC=example',
  bindDn: 'CN=members,OU=ServiceAccounts,DC=acme,DC=example',
  bindPasswordFile: passwordFile,
  tls: { caFile: '/etc/ssl/certs/corp-root-ca.pem' },
});
```

<!-- role: body -->

Keep the `*_FILE` convention for credentials. The adapter builds filters as `ldapts` syntax trees,
so search text stays a value. Pass identifiers through the port and keep raw LDAP expressions out of
request handling.

<!-- role: step -->

## Check the account and nested groups

<!-- role: body -->

Look up the authenticated subject's `DirectoryRef` in your server-side mapping. It pairs the
directory instance with the immutable `objectGUID`. Take the approved group ID from the members
policy.

<!-- role: code -->

<!-- file: members/authorize.ts -->

```ts
import type { DirectoryPort, DirectoryRef } from '@netscript/plugin-directory-core';
import { isDirectoryUserActive } from '@netscript/plugin-directory-core/domain';

export async function canReadMembers(
  directory: DirectoryPort,
  user: DirectoryRef,
  groupId: string,
) {
  const ctx = { timeoutMs: 2_000 };
  const account = await directory.getUser(user, ctx);
  if (!account || !isDirectoryUserActive(account, Date.now())) return false;

  const { memberOf } = await directory.memberOfAny(
    { user, candidateGroupIds: [groupId] },
    ctx,
  );
  return memberOf.includes(groupId);
}
```

<!-- role: body -->

The AD adapter checks transitive membership against the supplied candidates. Call the members
handler only on `true`. Return 403 on denial. If a directory call times out, fail the request and
keep the handler closed.

<!-- role: step -->

## Verify denial and global sign-out

<!-- role: body -->

Sign in as a nested group member and read a member record. In Aspire, locate the service request.
Disable the account, wait for the controller to reflect the change and repeat the request with the
same cookie. Check for 403 and confirm that the members handler recorded no second read.

Sign out with a credential to end the caller's session. Send `{ "everywhere": true }` to
`POST /api/v1/auth/signout` for global sign-out across the caller's sessions on the active backend.
Check a second browser. With WorkOS, run the revocation worker to finish provider cleanup.

<!-- role: next -->

- [Coordinate workflows, streams and triggers](/guides/jobs/sagas-streams-and-triggers/)
