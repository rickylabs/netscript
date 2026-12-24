---
layout: layouts/base.vto
title: Auth model
templateEngine: [vento, md]
order: 4
---

# Auth model

`@netscript/plugin-auth-core` defines authentication through `AuthBackendPort`, a typed backend
boundary with adapters for kv-oauth, WorkOS and better-auth. Identity providers stay outside that
boundary, and application code depends on the port rather than a provider-specific API.

See the [auth capability](/identity-access/auth/) for endpoints,
[Add authentication](/identity-access/how-to/add-authentication/) for setup, and
[`reference/service/`](/reference/service/) plus its auth adapter references for exported symbols.

{{ comp callout { type: "note", title: "Audit telemetry" } }}
An opt-in, redacted audit surface ships through <code>createAuthTelemetry</code> and is enabled when
a <code>subjectHashSalt</code> is configured. See
<a href="{{ "explain:observability" |> xref }}">Observability</a> for the audit surface and salt
requirement.
{{ /comp }}

## Provider-independent authentication {#the-seam-not-the-provider}

NetScript defines authentication at a typed boundary owned by the framework, as it does for
[contracts](/explanation/contracts/) and [plugins](/explanation/plugin-system/). Each concrete
provider is an adapter that implements this boundary. Application code depends on the port rather
than GitHub, WorkOS or better-auth directly. Selecting another registered backend changes
`NETSCRIPT_AUTH_BACKEND` or `auth.backend` without requiring application-code changes.

## `AuthBackendPort` and its sub-ports

The core package [`@netscript/plugin-auth-core`](/identity-access/auth/) defines one port,
**`AuthBackendPort`**, that every backend must satisfy. It is composed of small,
single-responsibility **sub-ports**, so a backend implements exactly the concerns it owns.

{{ comp.apiTable({
caption: "AuthBackendPort (from `@netscript/plugin-auth-core/ports`)",
rows: [
{ name: "name", type: "string", desc: "The backend's stable identifier: `kv-oauth`, `workos` or `better-auth`. The registry uses it to resolve the active backend." },
{ name: "providers", type: "AuthProviderRegistryPort", desc: "The set of identity providers this backend understands (GitHub, Google, Okta, …). Resolves a named provider to its OAuth/OIDC configuration." },
{ name: "sessions", type: "AuthSessionStorePort", desc: "Creates, reads, refreshes and revokes sessions. Non-interactive backends decline the mutation surface." },
{ name: "crypto", type: "AuthSessionCryptoPort", desc: "Signs and verifies the opaque session token. The default is a WebCrypto HMAC-SHA256 token (`createHmacSessionTokenCrypto`), an opaque string rather than a parsed JWT." },
{ name: "principalMapper", type: "AuthPrincipalMapperPort", desc: "Maps a backend-specific identity into the framework's neutral `Principal` shape, so the rest of the app never sees vendor types." },
{ name: "interactive?", type: "InteractiveFlowPort (optional)", desc: "The redirect-based sign-in flow: `signIn`, `handleCallback`, `getSessionId`, `signOut`. Optional; only a backend that drives its own OAuth redirect implements it." },
{ name: "authenticate(request)", type: "(AuthnRequest) => AuthnResult", desc: "The non-interactive verify step inherited from `AuthenticatorPort`: given a request (cookie/header), return a `Principal` or a typed failure." }
]
}) }}

Every member is a port, so a backend assembles four required sub-ports and one optional sub-port
rather than inheriting a session store, crypto scheme or flow. WorkOS uses its AuthKit sealed cookie
and omits `interactive`; kv-oauth provides a KV-backed session store and OAuth redirect. The optional
`interactive` member determines the capability matrix below: backends that own their redirect flow
provide it, while backends that delegate sign-in to a hosted page omit it.

## `Principal` and `AuthnResult`

[`@netscript/service`](/reference/service/) defines the neutral `Principal` and `AuthnResult` shapes
under `/auth`. The same authentication contract covers API keys, bearer tokens, trusted headers and
auth backends, so downstream code receives one `Principal` shape.

{{ comp.tabbedCode({ tabs: [
{
label: "The neutral shapes (@netscript/service/auth)",
lang: "ts",
code: "// A backend never returns vendor types to your app. It returns these.\n\n// Who the request is, in framework-neutral terms.\ninterface Principal {\n readonly subject: string; // stable user id\n readonly scheme: \"api-key\" | \"bearer\" | \"trusted-header\" | \"custom\";\n readonly claims: Readonly<Record<string, unknown>>;\n // ...\n}\n\n// The result of authenticating a request: success xor typed failure.\ntype AuthnResult =\n | { ok: true; principal: Principal; readonly setCookies?: readonly string[] }\n | { ok: false; reason: string };"
},
{
label: "What a backend produces",
lang: "ts",
code: "// Every OAuth/OIDC backend stamps its principals with scheme: \"custom\" —\n// distinguishing an interactively-authenticated user from an api-key or\n// bearer caller, while still flowing through the SAME AuthnResult seam.\n\nconst result: AuthnResult = {\n ok: true,\n principal: {\n subject: \"user_01H...\",\n scheme: \"custom\", // <- auth adapters always use \"custom\"\n claims: { email: \"a@b.dev\", provider: \"github\" },\n },\n setCookies: [\"__Host-ns_session=...; HttpOnly; Secure; SameSite=Lax\"],\n};"
}
] }) }}

The `principalMapper` sub-port is the only place where a backend's vendor identity touches NetScript
types. Service handlers, contract middleware and authorization checks receive a `Principal` with
`scheme: "custom"` and do not import WorkOS or kv-oauth types. Changing the backend preserves the
`Principal` shape.

## Auth backends {#three-backends}

The framework ships kv-oauth, WorkOS and better-auth backends. Each implements `AuthBackendPort` and
fills the optional `interactive` slot differently. Only kv-oauth provides the full interactive flow;
WorkOS and better-auth are non-interactive.

{{ comp.apiTable({
caption: "Auth backends and their capabilities",
rows: [
{ name: "@netscript/auth-kv-oauth", type: "interactive", desc: "Drives its own OAuth/OIDC redirect flow. Full `interactive` port (`signIn`/`handleCallback`/`signOut`), KV-backed sessions with real create/refresh/revoke, refresh-on-read, default cookie `__Host-ns_session`. The default backend. Provider presets: github, google, gitlab, discord, slack, spotify, facebook, twitter, plus tenant-based auth0, okta, awsCognito, azureAd, logto, clerk." },
{ name: "@netscript/auth-workos", type: "non-interactive", desc: "Delegates sign-in to WorkOS AuthKit's hosted flow; verifies a sealed cookie under `NETSCRIPT_AUTH_COOKIE_NAME` (direct plugin default `__Host-ns_session`, CLI WorkOS preset `wos-session`). NO `interactive` port. Subject-wide revocation uses a durable KV fence and service-owned WorkOS cleanup worker; session creation, explicit refresh, and revocation by opaque id remain unsupported." },
{ name: "@netscript/auth-better-auth", type: "non-interactive", desc: "Wraps a better-auth instance over Drizzle ORM v1 (`ns_auth` space); verifies its session. NO `interactive` port. Session creation and explicit refresh remain unsupported; session and subject revocation delegate to better-auth." }
]
}) }}

A hosted provider such as WorkOS owns the sign-in page and session issuance; NetScript verifies
those credentials.

{{ comp callout { type: "important", title: "Non-interactive backend verification" } }}
With WorkOS or better-auth, the runtime verifies existing sessions through the <code>session</code>,
<code>me</code> and <code>signout</code> endpoints. It does not drive sign-in redirects or create
sessions. Subject-wide signout works through a durable local fence and background upstream
revocation for WorkOS, and through the upstream API for better-auth. Calls to
<code>/api/v1/auth/signin</code> or <code>/api/v1/auth/callback</code> return a typed
<code>AUTH_PROVIDER_ERROR</code> (HTTP 502); unsupported creation or explicit refresh operations
throw <code>AuthBackendOperationUnsupportedError</code>. For redirect-based sign-in, use
<code>kv-oauth</code> or sign in client-side with your provider's SDK before verification.

<!-- caveat: arch-debt:seamless-auth-roadmap -->

{{ /comp }}

## Typed capability errors

A backend that cannot perform an operation exposed by its sub-port throws
`AuthBackendOperationUnsupportedError(name, op, reason)`. The error names the backend, operation and
reason instead of returning `undefined`, logging a warning or doing nothing. Other backend capability
failures in the framework follow the same typed boundary.

{{ comp.codeBlock({ lang: "ts", code: "// A non-interactive backend declining a session mutation. The error names\n// the backend, the operation, and the reason — you find out at the call site,\n// not three hops later from a malformed cookie.\n\nconst revoke = async (sessionId: string): Promise<void> => {\n throw new AuthBackendOperationUnsupportedError(\n \"workos\", // backend name\n \"sessions.revoke\", // the operation\n \"WorkOS AuthKit owns session lifecycle; revoke via the WorkOS dashboard or API.\",\n );\n};\n\n// At the service edge, the interactive endpoints translate the same boundary\n// into a typed HTTP error rather than a stack trace:\n// POST /api/v1/auth/signin -> AUTH_PROVIDER_ERROR (502)\n// POST /api/v1/auth/callback -> AUTH_PROVIDER_ERROR (502)" }) }}

A handler that supports interactive and hosted backends can branch on `backend.interactive` instead
of catching errors afterward. The optional port and typed error both express that the backend does
not own sign-in.

## Active backend selection {#one-active-backend}

The plugin [`@netscript/plugin-auth`](/identity-access/auth/) composes one active backend. It reads
`NETSCRIPT_AUTH_BACKEND` (or `auth.backend` in appsettings) and resolves it through a registry. Valid
values are `kv-oauth`, `workos` and `better-auth`; the default is `kv-oauth`. The plugin serves the
`auth-api` oRPC service on its assigned port, with six endpoints under `/api/v1/auth/`: `signin`,
`callback`, `signout`, `sessions/revoke`, `session` and `me`.

```text
                  NETSCRIPT_AUTH_BACKEND  (default: kv-oauth)
                               │
                               ▼
      ┌──────────────────────────────────────────────┐
      │  @netscript/plugin-auth  (auth-api)          │
      │  resolves ONE active backend from the registry│
      └──────────────────────────────────────────────┘
                               │  exactly one of:
      ┌────────────────────────┼─────────────────────────┐
      ▼                        ▼                          ▼
auth-kv-oauth            auth-workos              auth-better-auth
(interactive)            (non-interactive)        (non-interactive)
full redirect flow       verify wos-session       verify better-auth
KV sessions              hosted AuthKit           Drizzle-backed (ns_auth)
      │                        │                          │
      └────────────── all satisfy AuthBackendPort ────────┘
                               │
                               ▼
               Principal (scheme: "custom")  →  your app
```

The single-active-backend boundary is deliberate in v1. One authenticator answers at a time, giving
the application one `Principal` source, one session authority and one sign-in state to reason about.
Multi-backend identity synchronization, including cross-provider logout, account linking and
conflicting session lifetimes, requires a state orchestrator outside NetScript's core validation
layer.

{{ comp.apiTable({
caption: "Outside the single-active-backend boundary",
rows: [
{ name: "Multi-active routing", type: "Out of scope", desc: "Routing requests across multiple backends simultaneously is not supported. Use a single active backend configuration per deployment." },
{ name: "Cross-backend account linking", type: "Out of scope", desc: "Identity association between separate providers must be handled upstream; each adapter manages its own independent identities." },
{ name: "Global logout", type: "Out of scope", desc: "Session revocation is local to the active backend store. Cross-backend token revocation must be handled by the provider's management console." },
{ name: "Historical replay / session mirroring", type: "Out of scope", desc: "Synchronizing historical login logs or mirroring session state between backends is not supported." }
]
}) }}

<!-- caveat: arch-debt:auth-single-active-backend-boundary -->

## Generated browser topology

The generated Fresh app uses a backend for frontend (BFF). Installing auth emits app-origin signin,
callback, session, and signout routes backed by the auth plugin. A first-party HttpOnly cookie
carries the opaque session credential. The app reads it only on the server and supplies it to the
SDK bearer contribution for each guarded service call; the service verifies the bearer through the
remote auth authenticator. Browser JSON excludes session credentials, and credentialed calls use
direct-only caching.

The generated demo procedures declare `access: { authentication: 'none' }` and stay public on REST
and RPC. The generated service policy also leaves `/api/openapi.json` and `/api/docs` public for
discovery; other API routes require a bearer and a contract authorization decision. Authored
policies and routes remain authoritative. Background processing belongs to workers, sagas, and
triggers, using service identities.

Next: [Add authentication](/identity-access/how-to/add-authentication/) installs the plugin, picks a
backend, and covers the generated routes, local cookie behavior, and deployment limits.
