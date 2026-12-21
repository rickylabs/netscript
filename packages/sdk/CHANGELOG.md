# Changelog

## Unreleased

- Use oRPC JSON for TanStack Query hydration. Configure custom handlers through
  `@netscript/sdk/query-client/hydration`. Replace `path` and `queryPath` arrays with the
  string options `prefix` and `queryPrefix`. Clear persisted keys when upgrading.
- Resolve streamed queries on connection and live queries on their first event during server
  rendering. Reopen both on browser mount. Keep false, zero, empty strings and null in client keys.

- Add `streams/collections` for control-committed TanStack DB entity sync over injected fetch.
- Add `streams/react` for React Native live-query subscriptions without the Fresh runtime.
- Preserve TanStack query-builder types, settle fatal stream preloads, expose hook errors, and
  refuse to restart a cleaned-up stream collection.
