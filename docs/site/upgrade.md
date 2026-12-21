---
layout: layouts/base.vto
title: Upgrade
description: Update Fresh apps, oRPC contracts, SDK error handling, charts and themes on the next channel.
---

# Upgrade

Start with the workspace changes that affect both ends of a request. Update the service and its
clients together, then rebuild the web app and check its generated files.

## oRPC v2 and Hono 5

On an oRPC contract, replace `.route({ method, path })` with
`.meta(routeMeta({ method, path }))`. Import `routeMeta` from
[`@netscript/contracts`](/reference/contracts/#base-contract). Keep the input and output schemas
on the procedure. The service builder still accepts `.route()` for custom HTTP handlers.
Check any middleware that imports Hono types against Hono 5.

For a client call wrapped in `safe()`, test `result.isSuccess` before reading `result.data`.
On failure, `result.isDefined` distinguishes errors declared by the contract. If you destructure
the tuple, its third element is the declared error value. Use
`[error, data, definedError, isSuccess]`. Test both a declared error and a failed connection
with the [SDK error handling guide](/services-sdk/how-to/handle-sdk-errors/).

## Fresh 3 web runtime

For a Fresh 2 dashboard, run `netscript ui:migrate fresh3 --project-root apps/dashboard --dry-run`.
Review the import and route changes, then repeat the command without `--dry-run`. Page routes
export `handlers`. Middleware keeps `handler`.

Build the app with Vite and start the Nitro server from `.output/server/index.mjs`. Check a page
request and an island interaction against that build. The
[Fresh runtime reference](/reference/fresh-runtime/) describes the server entry point.
[RFC 0017](https://github.com/rickylabs/netscript/blob/next/rfcs/0017-fresh3-unified-web-runtime.md)
describes the unified runtime.

If you store [query snapshots](/web-layer/query-bridge/#dehydrate-or-props), regenerate them
with `dehydrateQueryClient()` from `@netscript/fresh/query`. Fresh now requires the
`orpc-rpc-json-v2` codec. Register the same custom serializers on the server and in the island.

`getIslandQueryClient()` now throws on the server. During rendering, call `useQueryClient()`
inside `QueryIsland`. In a loader, create a client for each request with `createSsrQueryClient()`
from `@netscript/fresh/query/ssr`.

## Charts

Run `netscript ui:migrate charts --project-root apps/dashboard --dry-run`, then apply the reviewed
changes without `--dry-run`. The command adds [`@netscript/charts`](/reference/charts/) and
converts horizontal bars to `Ranking`, columns and single series to `OverTime`, and rings to
`Share`. Review the file and line for each call the command skipped. Keep the copied components
and stylesheets until you have moved their remaining callers.

## Theme Builder

Export a version 2 `ThemeDocument` from the [Theme Builder](/create/). Save it as `theme.json`
in the app and run `netscript ui:apply --preset theme.json` there. Review the generated changes
and check both color schemes. [Theme your app](/web-layer/how-to/theme-your-app/) explains how
the preset and your settings determine the tokens.

## Database migration status

[RFC 0019](https://github.com/rickylabs/netscript/blob/next/rfcs/0019-drizzle-v1-database-architecture.md)
plans the move from Prisma to Drizzle ORM v1 and Drizzle Kit v1. The database ports on this
branch are part of that work. Keep the Prisma schema and migration history for an existing
[Prisma workspace](/data-persistence/database/). The proposed adoption command is still under
development.
