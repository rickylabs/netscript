# Changelog

## Unreleased

- Use oRPC JSON for TanStack Query hydration. Configure custom handlers through
  `@netscript/sdk/query-client/hydration`. Replace `path` and `queryPath` arrays with the
  string options `prefix` and `queryPrefix`. Clear persisted keys when upgrading.
- Resolve streamed queries on connection and live queries on their first event during server
  rendering. Reopen both on browser mount. Keep false, zero, empty strings and null in client keys.

- Add `transportPolicy.credentials`. `'include'` sends browser cookies to a service on another
  origin and keeps the answers out of the HTTP cache, GET deduplication and shared query caches.
- Add `createDirectQueryFactory()` for TanStack Query options of one signed-in user. It accepts
  `direct-only` clients, never uses the server cache and puts the caller's `scope` in every key.
- Apply `transportPolicy` and `resolveServiceUrl` in `defineServices()`. A service with `cookieJar`
  or `credentials: 'include'` keeps its client and is absent from `queries` and `queryUtils`.
- Keep the cache policy of a client on its nested parts, such as `client.rooms`. The cached query
  factories reject a part of a `direct-only` client, and its keys contain the declared partitions.

- Add `streams/collections` for control-committed TanStack DB entity sync over injected fetch.
- Add `streams/react` for React Native live-query subscriptions without the Fresh runtime.
- Preserve TanStack query-builder types, settle fatal stream preloads, expose hook errors, and
  refuse to restart a cleaned-up stream collection.
