# Changelog

## Unreleased

- Added `@netscript/fresh/query/ssr` for per-request loader caches, cancellation, and deadlines.
- The query snapshot now requires the `orpc-rpc-json-v2` codec. Regenerate stored snapshots with
  `dehydrateQueryClient` and register matching serializer handlers on both sides.
- `getIslandQueryClient` throws during server rendering. Use `useQueryClient` inside a provider.
- Island query callbacks receive the client, query key, abort signal and metadata.
