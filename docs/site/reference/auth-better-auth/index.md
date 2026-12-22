---
layout: layouts/base.vto
title: "@netscript/auth-better-auth"
---

# `@netscript/auth-better-auth`

Better Auth integration, authenticator, and backend adapter for NetScript auth. Use it when Better
Auth is the identity layer behind your NetScript services.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/auth-better-auth` | `./mod.ts` | [Factories](#factories), [options and integration types](#options-and-integration-types) and [re-exported auth contracts](#re-exported-auth-contracts). |
| `@netscript/auth-better-auth/passwordless` | `./src/passwordless/mod.ts` | Hardened passwordless sign-in wrappers (`createNetscriptMagicLinkPlugin`, `createNetscriptEmailOtpPlugin`, `createNetscriptPhoneOtpPlugin`) over Layer 1 `@netscript/email` and `@netscript/sms` transports (RFC 0022). |

## Factories

| Symbol | Kind | Description |
| --- | --- | --- |
| `createNetscriptBetterAuth` | function | Create a NetScript-oriented Better Auth instance backed by a Drizzle space (`{ space }`) or legacy Prisma client (`{ prisma, provider }`). |
| `toBetterAuthDrizzleConfig` | function | Build a Better Auth Drizzle adapter configuration routed through `space.execute(...)`, aliasing `ns_auth` tables and merging optional extension spaces. |
| `betterAuthProvider` | function | Map a NetScript `DbDialect` to Better Auth's Drizzle adapter provider token (`'pg'`, `'mysql'`, `'sqlite'`). |
| `createBetterAuthBackend` | function | Create an `AuthBackendPort` adapter backed by Better Auth. |
| `createBetterAuthAuthenticator` | function | Create a Better Auth request authenticator. |

## Options and integration types

| Symbol | Kind | Description |
| --- | --- | --- |
| `NetscriptBetterAuthOptions` | type alias | Union of Drizzle space options (`NetscriptBetterAuthDrizzleOptions`) and legacy Prisma options for `createNetscriptBetterAuth`. |
| `NetscriptBetterAuthDrizzleOptions` | interface | Options for constructing Better Auth over a NetScript Drizzle space handle. |
| `BetterAuthDrizzleConfig` | interface | Resolved Drizzle instance, provider token, and merged table schema returned by `toBetterAuthDrizzleConfig`. |
| `BetterAuthSupportedProvider` | type alias | Better Auth Drizzle provider token (`'pg' | 'mysql' | 'sqlite'`). |
| `BetterAuthBackendOptions` | interface | Options for `createBetterAuthBackend`. |
| `BetterAuthAuthenticatorOptions` | interface | Options for `createBetterAuthAuthenticator`. |
| `BetterAuthProviderOptions` | interface | Provider descriptor options for Better Auth. |
| `BetterAuthInstance` | interface | Better Auth instance boundary consumed by this adapter. |
| `BetterAuthSessionPayload` | interface | Better Auth session payload shape. |
| `BetterAuthGetSessionInput` | type alias | Input accepted when looking up a Better Auth session. |
| `BetterAuthSessionLookupResponse` | type alias | Session lookup response returned by the adapter. |
| `BetterAuthPrismaClient` | type alias | Prisma client boundary accepted by the Better Auth integration. |
| `BetterAuthPrismaProvider` | type alias | Prisma provider value accepted by the integration. |

## Re-exported auth contracts

| Symbol | Kind | Description |
| --- | --- | --- |
| `AuthBackendPort` | interface | Backend adapter port implemented by `createBetterAuthBackend`. |
| `AuthenticatorPort` | interface | Authenticator port used by request authentication. |
| `AuthnRequest` | interface | Authentication request shape. |
| `Principal` | interface | Principal payload returned by authenticators. |
| `AuthBackendOperationUnsupportedError` | class | Error for unsupported upstream operations. |
| `InteractiveFlowPort` | interface | Interactive-flow port re-exported from the core auth package. |
