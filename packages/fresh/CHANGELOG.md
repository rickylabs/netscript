# Changelog

## Unreleased

- `createNetScriptStreamDB` accepts `fetch` for every read of the stream and keeps its recovery.
- The stream database handle has `onStatusChange(listener)` and `restart()`. A handle whose retry
  budget is used up keeps its collections and continues from the last consumed batch. For `failed` the
  listener also receives the error and whether `restart()` can help.
- Stream reads do not follow redirects. A redirect changes the status to `failed` without a retry.
- Failed long polls in a row have their own retry count. The status stays `retrying` until events
  arrive or a long poll completes.
- A stream that was deleted and created again with an earlier end changes the status to `failed`.
- Added `@netscript/fresh/query/ssr` for per-request loader caches, cancellation, and deadlines.
- The query snapshot now requires the `orpc-rpc-json-v2` codec. Regenerate stored snapshots with
  `dehydrateQueryClient` and register matching serializer handlers on both sides.
- `getIslandQueryClient` throws during server rendering. Use `useQueryClient` inside a provider.
- Island query callbacks receive the client, query key, abort signal and metadata.
