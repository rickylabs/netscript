# Research for RFC 0019 W2, 2026-12-21

## Baseline

At 15:01 UTC `git ls-remote origin refs/heads/main refs/heads/next` returned
`9cd73eeaafcd14cb9bad7bbb2cfabea0b1e6896a` and `c419fdbefb9d370bbff2481fe8024efdbeaadafb`.
Only next is a target. Compared with main, next adds the seven W1 sources under
`packages/database/src/{contracts,ports,runtime}`. [W1](../rfc-0019-w1/worklog.md)
merged in #3194 and provides the contracts needed by [#2792](https://github.com/rickylabs/netscript/issues/2792).
`deno task --cwd packages/database check` passed on the baseline tree. The W2 package
does not exist yet. Doctrine 06 and 10 count 42 packages and seven plugins. AP-17 and
AP-3 remain assigned to W9. The pinned Harness config validated. The iterative reviewer
chain begins with Helium, the owner's required reviewer for subsequent passes.

Use [RFC 0019](../../../rfcs/0019-drizzle-v1-database-architecture.md), the
[W0 decisions](../rfc-0019-w0/research.md) and
[measured W0 receipt](../rfc-0019-w0/reruns/48733c8531c5611d60513eaee41349df1039ae5ae1e3c0be851ef4997c16005c.json).
W0's derived browser DTO reached 111,277 gzip bytes and 63 forbidden entries.
Pure Zod reached 28,555 against a 28,561 control, hydrated and had zero forbidden entries.
This measures one bounded string. W2 must test the product emitter and richer field types.
Kit's table filter attempted a sibling enum drop in public. The isolated schema control
succeeded. Shared-schema writes stay blocked. W0's transaction decision restricts physical
transaction management to the port. No driver handles enter the hook or descriptor API.

## Reproduced before planning

The local archive `/home/agent/projects/netscript/artifacts/2026-12-21-drizzle-w2`
contains `README.md`, `preflight.sha256` and inputs and results in `preflight/`.
`sha256sum -c ../preflight.sha256` there passed all six items. In an isolated copy of
the frozen W0 fixture graph, run `deno run --frozen --cached-only --no-prompt --allow-read --allow-env --allow-sys api-smoke.mjs`
and `node api-smoke.mjs`, then repeat with `kit.mjs`. Deno 2.9.8, Node 22.24.0 and
24.20.0 agreed on the following observations for ORM and Kit 1.0.0-rc.6.

- Numeric (8,2) accepted malformed text and rejected a number. Timestamp rejected an ISO
  string. Enum validation rejected an invalid member. Default JSON insert accepted an
  empty object that failed the explicit metadata schema. Separate storage and wire codecs
  and require runtime JSON validation.
- Even with captureText off, the stock tracer received raw exception and status data.
  The collector received SQL and the error. Both adapters need filtered sinks.
- `drizzle-kit/cli` exposes `check`, `exportSql`, `generate`, `pull`, `push` and `up`.
  This proves import shape only. No W2 implementation, live execution or CI verdict follows.
- W0 pinned the OpenTelemetry API at 1.9.0. The workspace uses its existing ^1.10.0 catalog
  entry. Repeat the adapter tests under the actual workspace resolution.

## Integration points

- `packages/database/src/ports/{kernel,operations}.ts` defines the immutable plan fields,
  `MigrationPort` and the aggregate telemetry snapshot. `packages/database/src/contracts/error.ts`
  already maps stale plans, digest mismatch and unknown commit outcomes.
- `deno doc --filter MeterPort packages/telemetry/mod.ts` confirms a synchronous or async
  `forceFlush`. `deno doc --filter createCrudContract packages/contracts/crud.ts` and
  `packages/contracts/crud/create-crud-contract.ts` require schema values for the entity,
  create, update and ID. The create schema is the caller's allowlist.
- `packages/database/scripts/plugin-migrations.ts` uses UTF-8 and normalized CRLF for SQL
  digests. Preserve that invariant. The shipped sagas SQL has an actual procedural block.
- The root workspace glob discovers new packages. Root catalog pins for ORM and Kit are
  absent. Root lock already resolves `@babel/parser` 7.29.9. The shared Deno files and
  generated MCP assets overlap #3190. Coordinate the refresh through the external handoff.
  The release graph will require a coordinated candidate version in a later release step.

## First review follow-up, 2026-12-21

The two remote baselines above were unchanged at 15:11 UTC. The first plan review
identified an overlapping Zod exclusion in the RFC orders example. I reproduced it
with RC.6 `createInsertSchema` and Zod 4.6.7 using the same frozen fixture as above.
Omitting `id`, `tenantId`, `status` and `createdAt` left `totalCents` and `metadata`.
Passing the RFC update mask to a second `omit` and inspecting the partial shape
threw `Unrecognized key: "id"` on Deno 2.9.8 and Node 22.24.0 and 24.20.0. The extra
Node 26.8.2 observation came from the scratch directory's default executable. Pin
the absolute Node binaries because a directory change can change the active version.
The archive's `overlap/` folder has `rc6-overlap.mjs`, `observed.jsonl` and `SHA256SUMS`.
Repeat with the same preflight commands and verify with `sha256sum --check SHA256SUMS`.

I checked the two publication paths in `.llm/tools/release/publish-workspace.ts`.
`publishMemberDryRun` prepares a throwaway root but does not expand catalog entries.
`publishWorkspaceInPlace` iterates over the members and materializes imports for
the workspace dry run. The existing catalog isolation test passed with
`deno test --frozen --cached-only --allow-read --allow-write .llm/tools/release/publish-workspace_test.ts --filter 'publish dry-run isolates catalog'`.
The test uses a recording runner. W2 must still pass both actual dry runs.

Baseline `deno task quality:gate` exited zero. The scan had no findings and seven
existing allowances. The architecture scan reported existing warnings. W0's
`executableTemp()` and `inFixture()` succeeded with frozen cached-only Playwright.
Headless Chromium launched at 153.0.8010.12. From `packages/fresh-runtime`,
`deno check --cached-only --frozen --unstable-kv ../../.llm/runs/rfc-0019-w0/build-island.ts`
passed. These checks establish the tooling inputs only. W2 must measure the emitted
module in the production build.
