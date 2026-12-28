# Changelog

## Unreleased

- `createNetScriptStreamDB` accepts `fetch` for every read of the stream and keeps its recovery.
- The stream database handle has `onStatusChange(listener)` and `restart()`. A handle whose retry
  budget is used up keeps its collections and continues from the last consumed batch.
- Stream reads do not follow redirects. A redirect changes the status to `failed`.
- After an outage of a quiet stream the status is `live` with the first answered read.
- A stream that was deleted and created again with an earlier end changes the status to `failed`.
- Added `@netscript/fresh/query/ssr` for per-request loader caches, cancellation, and deadlines.
- The query snapshot now requires the `orpc-rpc-json-v2` codec. Regenerate stored snapshots with
  `dehydrateQueryClient` and register matching serializer handlers on both sides.
- `getIslandQueryClient` throws during server rendering. Use `useQueryClient` inside a provider.
- Island query callbacks receive the client, query key, abort signal and metadata.
