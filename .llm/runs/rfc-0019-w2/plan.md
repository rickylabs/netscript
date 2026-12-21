# W2 plan for #2792

Read the [research](research.md) and [W0 decisions](../rfc-0019-w0/research.md).
Target `next` only. Require an independent Plan-Gate PASS before implementation.

## Decisions

Use Archetype 2. The kernel owns ports and errors. This integration owns Drizzle policy,
without a driver pool, framework root, Prisma replacement, global registry or Effect layer.
Use named ESM exports on six paths. Each maps to a checked entry point.

| Import suffix | File | Responsibility |
| --- | --- | --- |
| root | `mod.ts` | `defineDbSpace`, space ordering, extension and view descriptors |
| `/dto` | `src/dto/mod.ts` | Server `crudSchemas`, wire codecs and `cursorPage` |
| `/hooks` | `src/hooks/mod.ts` | Four focused lifecycle contracts and ordered dispatch |
| `/telemetry` | `src/telemetry/mod.ts` | Physical Drizzle instrumentation, bounded metrics and flush |
| `/migrations` | `src/migrations/mod.ts` | `MigrationPort` implementation, hashes and PostgreSQL splitting |
| `/control-plane` | `src/control-plane/mod.ts` | Kit SDK, pull normalization, staging and typed emitters |

The browser imports `@database/dto`, a generated Zod-only module. It never imports any of
the six server paths. Keep the root free of Kit, telemetry and physical clients.
Use no internal `mod.ts`. Each barrel has at most 20 explicitly named exports.

### Import boundaries

The five folders `src/{dto,hooks,telemetry,migrations,control-plane}` mirror the five
public subpaths one to one. They group related exports so a consumer can load one
capability without pulling in the rest. Their `mod.ts` files only re-export names.
Inside these boundaries, use the roles and dependency direction of Doctrine 05.

- Domain holds pure descriptions and invariants. It imports no ORM or other layer.
  Ports consume domain types. Application code consumes domain and ports only.
  Technology adapters implement those ports without importing application code.
- The root exports `defineDbSpace` from `src/define-db-space.ts`. That module supplies
  the Drizzle implementation of `SchemaInspector` to `src/application/define-space.ts`.
  The inspector returns physical namespace, object and FK facts. Application validation
  uses those facts without importing Drizzle or an adapter.
- `src/application/create-migration-port.ts` accepts a `MigrationStore`. Only the injected
  store can lock, inspect, provision or write. Keep the deterministic SQL digest and
  lexer in domain so the application never reaches through a barrel or driver. W2
  injects the recording store from tests. W3 supplies a live implementation.
- `src/telemetry/instrument.ts` composes the physical hooks with a bounded telemetry sink.
  `src/control-plane/run-kit.ts` supplies a `KitRunner` from the Kit adapter to the
  staging operation. Only the adapter loads `drizzle-kit/cli`, dynamically. The DTO
  emitter consumes only the field description and pure validation rules through leaf
  imports. No direct, dynamic or transitive edge from `emit-dto.ts` to Kit, its adapter,
  the control-plane barrel or Drizzle. Verify these directions in `tests/graph_test.ts`.

### Space metadata

1. `defineDbSpace(id, options)` preserves schema inference and accepts bundled migrations,
   explicit dependencies, RLS metadata, views and extensions. Validate identifiers and
   copy and freeze configuration records. Keep Drizzle objects opaque. On composition,
   validate every space before sorting by dependency, breaking ties by ID. Reject cycles,
   duplicates, missing edges, undeclared cross-space foreign keys and namespace collisions.
   Support forward references. Compare declared ownership with physical table and FK
   metadata on PostgreSQL. A schema matches the space ID except for one explicitly
   adopted legacy public binding. Enforce the space prefix for MySQL, SQLite and Turso
   object names. Prefixes give naming isolation only.
2. `pgExtension` preserves typed columns, custom helpers, DTO, Kit filter, schema and
   version in one value. `generatesCreateExtension` is always false. Installation approval
   belongs to the target. Regular PostgreSQL views require security invoker. Record typed
   bindings, projection, source dependencies and tenant scope. Require a unique index for
   concurrent materialized refresh and deny direct tenant access to cross-tenant results.
   Keep existing and externally managed view bindings distinct from managed DDL.

### DTOs and seek order

- Accept the RFC `crudSchemas(table, { idSchema, entitySchema, createSchema, updateOmit })`
  shape. Return four schemas usable by `createCrudContract`. The create shape is the
  upper bound for update fields. Intersect the own keys marked true in `updateOmit`
  with own keys of `createSchema.shape` before calling Zod's `omit`. Already absent
  fields are harmless. Make the remaining fields optional and reject unknown keys.
  Keep the inferred update type aligned with this intersection. Never restore fields
  from the entity schema. Preserve field validation and leave the create schema intact.
  Exercise server derivation with real `drizzle-orm/zod`.
- One closed field description drives validation and emission. Support bounded strings,
  integer, boolean, UUID, nullability, ISO date and timestamp, precision/scale checked
  decimal strings, enums and explicit nested object and array schemas for JSONB. Require
  typed metadata for JSONB. Convert dates at the storage boundary and avoid number
  conversion for decimals. Reject unsupported shapes and unsafe property names. Quote
  values as data and validate emitted identifiers. No arbitrary source fragments or eval.
- `cursorPage` accepts ordered non-null columns ending in a unique tie breaker, one
  direction, a positive bounded integer limit and an optional cursor. Encode typed values
  with a version and order identity in canonical base64url. Reject bad encoding, oversized
  input, arity, type, null, direction and order mismatches. Use Drizzle SQL fragments for
  columns and bound parameters for values, with strict tuple < or > matching the order.
  Verify generated PostgreSQL query text and parameters. A cursor grants no access.

### Lifecycle and measurements

- Resolve registrations by name and `after` DAG. Synchronous `DbQueryInterceptor` runs
  `beforeQuery`, `afterQuery` and `onError` with no Promise on the hot path. Reject thenables
  and veto before execution. Async `DbConnectionObserver.onConnect`,
  `DbTransactionObserver.afterCommit/afterRollback` and
  `DbMigrationObserver.beforeMigrate/afterMigrate` run in order. Do not convert a committed
  result into a rollback or replay on observer failure. Never pass SQL, credentials or
  physical transaction handles to observers.
- Wrap the real `drizzle-orm/postgres/client/telemetry` hooks. Supply
  `otel({ tracer, captureText: false })` with a filtering tracer and intercept `collector()`.
  Reconstruct names, attributes, exceptions, status, logs and snapshots from registered
  metadata and bounded error codes only. Derive a parameter-free summary from operation
  and registered collection. Preserve per-operation parent context. Include database,
  namespace, collection, space, target, operation, RLS and transaction depth on spans.
  Reject raw statement, error, host, URI, tenant, actor and arbitrary label propagation.
- Implement W1 `DbTelemetryPort.snapshotMetrics`. Use `MeterPort` for operation duration,
  connection count, use time, pending requests, batch size and CDC lag per RFC section 6.
  Labels are limited to system, target, space, operation and error type. Release gauge
  callbacks and await `MeterPort.forceFlush()` once on shutdown, including concurrent calls.
  Exercise failure, success and overlapping requests with synthetic sentinels at every sink.

### Migrations and tooling

1. Implement W1 `plan`, `apply` and `verifyNoDrift`. Inject a target-bound storage adapter
   for lock, catalog and journal reads, extension preflight and atomic step execution.
   Use validated namespace-qualified step IDs, per-space `__ns_migrations` journals with
   ID, time and SQL digest, and deterministic dependency and journal order. Normalize
   CRLF to LF, hash UTF-8 using Web Crypto SHA-256 and encode lower-case hex. Use
   unambiguous ordered JSON tuples for the catalog and journal baseline and for the
   plan over target, baseline, space IDs and ordered steps. Include approved extension
   requirements and decisions in the binding. A plan supplies no SQL or paths.
2. Snapshot inputs before awaiting. Reject unknown targets, ambiguous selection,
   missing dependencies, divergent journals and invalid steps. Recompute all SQL hashes,
   the live baseline and complete plan under the target lock, including any separately
   supplied `expectedDigest` check. Reject tampering, cancellation or stale state before
   any write, including journal creation. Preflight all extensions for approval, version,
   schema, privileges and externally provisioned state before mutation. The adapter
   performs approved installs under migration owner with trusted search path and quoted
   identifiers. Commit each step with its journal update. Report only acknowledged IDs.
   On `db.tx.unknown_commit_outcome` stop, inspect durable state and require a fresh plan
   before resuming. Never retry an uncertain commit automatically.
3. PostgreSQL lexer recognizes top-level semicolons and Drizzle statement breakpoints.
   Preserve dollar tags, quoted identifiers, ordinary and escape strings, doubled
   delimiters, line comments and nested block comments. Reject unterminated input before
   executing the first statement. Use the shipped sagas migration unchanged as a fixture.
4. Only `/control-plane` can load `drizzle-kit/cli`. Wrap its six named operations with
   SDK types. Pass conflict resolution to `generate`, require explicit rename decisions,
   keep live calls explicit, bind PostgreSQL `schemaFilter` to one owned schema and
   block unsafe public pushes. Use temporary staging, structured results and redacted
   errors. No caller-supplied workspace writes. Exercise an actual offline Kit operation
   and all request mappings with a recording adapter.
5. Parse pulled TypeScript with `@babel/parser` and rewrite relative, extensionless
   import, re-export and literal dynamic import sources by source ranges. Preserve comments,
   package names, existing suffixes and string contents. Refuse unresolved paths or
   traversal outside the staged set. Type-check a normalized fixture. Emit deterministic
   `dto.ts`, `space.generated.ts` and `migrations.generated.ts` in memory with structural
   named rows, DTOs, annotated space descriptor, importable SQL journal and digests.
   Verify regeneration byte for byte, fail on drift and load generated modules from a
   separate consumer without relative SQL assets. W6 owns persistence and CLI verbs.

## Ordered commit slices

Paths below are relative to `packages/database-drizzle` unless rooted in the repository.
Each slice updates this run's `worklog.md` and `context-pack.md`. Start with types, then
the implementation and its tests. Update the member `deno.json` export map and explicit
`tasks.check` arguments in the same commit as each entry. Run
`deno task --cwd packages/database-drizzle check` and
`deno test --allow-all --unstable-kv packages/database-drizzle/tests/` before each
commit. All named tests below are part of that directory. Refresh the root `deno.lock`
with `deno install --frozen=false --entrypoint` on changed entries as needed. Verify
frozen resolution and review the lock delta against next. Retain other lanes' changes.

1. **Descriptors.** Member `deno.json`, `README.md`, `mod.ts`, `src/domain/{space,extension,view,order}.ts`,
   `src/define-db-space.ts`, `src/ports/schema-inspector.ts`,
   `src/adapters/drizzle-schema.ts`, `src/application/define-space.ts` and
   `tests/{space,view,extension}_test.ts`. Root `deno.json` and `deno.lock`, plus
   `docs/architecture/doctrine/{06-archetypes,10-codebase-verdict-and-handoff}.md`.
   Add the core row, refresh both inventories to 43 packages plus seven plugins at this
   base and preserve historical provenance. Test typed extension helpers, invocation
   policy, physical ownership, prefix checks, public adoption, FK, view and ordering
   failures against actual Drizzle schemas. Run `deno task arch:check` and review the new root.
2. **DTOs and cursor.** `src/dto/{mod,crud,wire,cursor}.ts`,
   `src/control-plane/emit-dto.ts`, `tests/{crud,cursor,wire,emit-dto}_test.ts` and
   `tests/verify-browser.ts`. Test protected fields, typed contract consumption, invalid
   JSON, dates and decimal boundaries, deterministic emission, duplicate sort values,
   reverse order, invalid cursors and query parameter binding. In `tests/crud_test.ts`
   reproduce the RFC orders case with Zod 4. Derive the insert schema with explicit
   metadata, omit `id`, `tenantId`, `status` and `createdAt`, then pass
   `updateOmit: { id: true, tenantId: true, createdAt: true }`. Force shape inspection
   and parsing. Only `totalCents` and `metadata` may be updated. Check each forbidden
   key separately. Also omit one present field in a mixed mask and test both inference
   and validation. Run the [production browser gate](#production-browser-gate).
3. **Hooks and telemetry.** `src/hooks/{mod,dispatch}.ts`,
   `src/telemetry/{mod,instrument,sanitize,metrics}.ts`, `src/ports/telemetry-sink.ts`,
   `src/adapters/drizzle-telemetry.ts`,
   `tests/{hooks,telemetry}_test.ts`. Test veto order, thenable refusal, async observers,
   overlapping spans, failure scrubbing across every sink, metric label bounds, aggregate
   counters and awaited flush with the actual upstream callbacks. Require zero leaks.
4. **Migration execution and Kit.** `src/ports/{migration-store,kit-runner}.ts`,
   `src/migrations/mod.ts`, `src/domain/{digest,split}.ts`,
   `src/application/create-migration-port.ts`, `src/adapters/drizzle-kit.ts`,
   `src/control-plane/{mod,run-kit,pull,emit,stage}.ts`,
   `src/testing/memory-migration-store.ts` and `tests/{migration,split,kit,pull,emit}_test.ts`.
   Prove zero writes on stale, tampered, denied and aborted plans, recheck under lock,
   durable journal and unknown-outcome behavior, coherent extensions and actual
   `plugins/sagas/database/command-outbox.migration.sql` block preservation.
   Exercise offline Kit, SDK argument routing, staged pull compilation and generated
   imports with no disk SQL. The recording store proves orchestration only.
5. **Consumption and inventory.** `README.md`, `tests/{verify-node,consumer}.ts`,
   `tests/{graph,manifest,declarations}_test.ts`. Add
   `docs/site/reference/database-drizzle/index.md`, link it from
   `docs/site/reference/database/index.md`, and register complete coverage without
   exceptions in `.llm/tools/docs/check-exports-drift.ts`. Run the complete gate set below.
   Regenerate through `deno task gen:assets-barrel`, `deno task gen:agent-docs-prose`,
   `deno task gen:mcp-export-corpus`, `deno task gen:publish-assets` and
   `deno run --allow-read --allow-write --allow-run=git .llm/tools/validation/aspire-surface-manifest.ts`.
   The corpus requires committed source. Follow this slice with a generated-only commit
   where needed. Review each changed file in `packages/cli/src/kernel/assets/{agent-docs,publish-assets}.generated.ts`,
   `packages/mcp/src/{infrastructure/docs/agent-docs-prose,infrastructure/export-surfaces/export-surface-corpus,publish-assets}.generated.ts`
   and `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv`. Reject unrelated drift.
   Require `deno task check:agent-docs-prose` on regenerated output as well as the
   other four generated carrier checks below.

## Production browser gate

Run `deno run --allow-all packages/database-drizzle/tests/verify-browser.ts` from the
repository root. This check exercises the W2 emitter on the current workspace.

1. Resolve the repository from `import.meta.url`. Require the root manifest and lock,
   `packages/fresh-runtime/deno.json`, and the tracked W0 `build-island.ts`, `fixture.ts`,
   fixture manifest, lock and DTO sources under `.llm/runs/rfc-0019-w0/`. Use the W0
   `executableTemp()` preflight and `inFixture()` to copy tracked inputs to private
   scratch. Leave W0 sources, receipt and integration pin intact.
2. In scratch replace only the illustrative emitted source construction in
   `dto-browser/build.ts` with the actual W2 output for the same bounded name field.
   Assert exactly one source match, identical emitted bytes and that the emitted variant
   executes. Retain the raw Zod control, derived negative control and browser oracles.
   Refuse any result where `selected.variant` is not `emitted`.
3. In the copied fixture directory run `deno run --quiet --config deno.json --frozen --cached-only --unstable-no-legacy-abort -A dto-browser/build.ts <runtime> <builder>`.
   Supply absolute real paths to `packages/fresh-runtime` and the W0 `build-island.ts`
   in that order. Preserve the inner frozen cached-only installs and Vite build from
   the runtime directory. Use the fixture's locked Playwright and its installed headless
   Chromium. Any missing input, unavailable cached graph, temp execution failure,
   browser launch failure, nonzero child exit or incomplete result fails the command.
4. Require successful production Fresh SSR and hydration, the same four validation
   outcomes, zero page errors and complete Vite manifest and client graph coverage.
   Compare each unique reachable JS chunk once including lazy imports. Require gzip
   delta ≤15,360 bytes vs control and zero forbidden imports. Exercise the richer
   generated DTO corpus separately. Clean up scratch, browser and server on all exits.

## JSR readiness and gates

- Apache-2.0, `@netscript/database-drizzle` at the workspace's exact `0.0.12`, no publish.
  Exact `jsr:@netscript/database@0.0.12` and `jsr:@netscript/telemetry@0.0.12` imports.
  Use npm-only `catalog:` for existing Zod and OTel API, new exact `drizzle-orm` and
  `drizzle-kit` 1.0.0-rc.6 and `@babel/parser` 7.29.9. Preserve root strict mode and
  `isolatedDeclarations: true`. No local lib overrides. Use explicit published file
  allowlist for README, manifest, root and shipped TS. Set `publish.exclude` to include
  `src/testing/**`, `tests/**`, `**/*_test.ts` and `**/*.test.ts`. Check the dry-run file
  list excludes `src/testing/memory-migration-store.ts`, other fixtures, scratch paths,
  handwritten SQL assets and secrets. No runtime file reads for migrations.
- F-1 to F-4, F-8, F-10 to F-12, F-14 to F-18. Require `deno task quality:gate`
  (`quality:scan` with root coverage and existing limits, then `arch:check`). Review
  size, helper reuse, imports, inheritance, test layout, naming, directory counts, logs,
  upstream exports, class placement and barrels. Verify no new findings. F-13 and CLI
  shape gates are inapplicable to the integration. Review generated diffs in their owners.
- F-5 to F-7. Require zero diagnostics from `deno task doc:lint --root packages/database-drizzle`
  and `deno task publish:dry-run --member packages/database-drizzle` on clean source.
  Also run `deno task publish:dry-run` for the entire workspace. The member wrapper
  leaves `catalog:` mappings intact. Only the workspace wrapper calls
  `materializeCatalogImports` for each member before checking the full sibling graph.
  In `tests/manifest_test.ts` apply that repository helper to the W2 member imports
  and real root catalog. Require exactly the five npm mappings above to expand to
  `npm:<name>@<catalog version>`, both JSR pins unchanged and no unresolved `catalog:`.
  Check manifests and lock remain unchanged after both simulations. Never invoke a
  real publish or preflight.
  Include `@module` docs, JSDoc on public symbols and working `@example` blocks. Enforce
  description ≤250 characters and README introduction ≤250 bytes. Verify all six mapped
  entries ship. Explicit named interfaces, return annotations and type-only imports keep
  inferred Drizzle tables and Zod internals out of declarations. Compile emitted types
  with isolated declarations. Require TS9010 for a deliberately leaked inferred table,
  and zero slow types or private references on the real surface. No exemptions.
- F-9 and F-21. Document permissions per path and Deno 2.9, Node 22/24 ESM runtime
  requirements. Run `deno task docs:copy packages/database-drizzle/README.md docs/site/reference/database-drizzle/index.md docs/site/reference/database/index.md`
  and the repository `deno task docs:copy`. No increased allowances. Run `deno task docs:links`,
  `deno task docs:exports-drift`, `deno task docs:tagline:check` and `deno task docs:accuracy`.
- F-19. Run the package check and tests above, plus
  `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root packages/database-drizzle --ext ts,tsx`
  and `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/database-drizzle --ext ts,tsx`.
  Verify `deno task deps:check`, `deno task check:agent-docs-prose`,
  `deno task check:assets-barrel`, `deno task check:mcp-export-corpus`,
  `deno task check:publish-assets` and `deno task check:aspire-version-parity`.
- Runtime and consumer. Traverse reachable `deno info --json --frozen` dependencies and
  reject missing resolutions, Kit outside the control plane, Effect, ORM in domain and
  server modules, Node, policy or SQL in generated DTOs. Repeat the production browser
  gate. Run `deno run --allow-all packages/database-drizzle/tests/verify-node.ts`.
  Test all six imports and shared behavior on Deno 2.9.8 and both exact Node versions
  22.24.0 and 24.20.0. Use an isolated external ESM consumer, staged source mappings
  for unpublished first-party modules and locked npm dependencies. Assert binary versions,
  refuse missing jobs and cover the emitted journal, typed DTOs, cursor, hooks, sanitizer,
  migration refusal and pull. This establishes local behavior. Remote JSR/OIDC evidence
  requires a published candidate in W10.
- Before merge run `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`,
  archive raw exits and case names, require an independent implementation PASS, all CI
  clear and zero unanswered threads on the actual head. No edits to release workflows.

## Risk register

| Risk | Mitigation |
| --- | --- |
| Unsafe namespace or altered SQL | Check the full graph and hashes under lock before writes. Inject late journal drift. |
| An upstream callback exposes raw failures | Enforce a positive metadata list and exercise failure sentinels at every sink. |
| Browser validation differs from the server | Use the same closed field descriptions and adversarial corpus, then build and hydrate. |
| Kit rewrites shared objects or leaks into runtime | Isolate the SDK, pin schema scope, reject shared pushes and verify transitive graphs. |
| Inference breaks JSR or Node | Assert an inferred negative control, named structural output and two exact Node runtimes. |
| A member dry run hides catalog drift | Check the expanded imports and run both member and workspace dry runs. |
| Repeated omissions invalidate an update schema | Intersect the mask with the create fields and parse the RFC case under Zod 4. |
| Concurrent dependency edits | Coordinate with #3190 and Docs, integrate clean next with the shared script and rerun affected gates. |

## Open-decision sweep

**Must resolve now.** All W2 decisions above are locked, including the schema filter,
browser alias, issuer boundary, migration binding, Kit isolation and telemetry policy.
There are no unresolved W2 choices.

**Safe to defer.** W3 supplies the physical PostgreSQL advisory lock, DDL adapter, extension
privileges, invoker verification and cancellation. W4 executes the refresh and CDC/cache
policy. W5 integrates plugin manifests, service identity and concurrent SQL tracing.
W6 routes and writes reviewed output through the CLI and verifies offline check timing.
W7 qualifies additional engines. W8 consumes the sanitized measurements. W9 removes
Prisma and closes the existing debt. W10 owns candidate pinning, remote JSR checks,
production runtime and benchmark gates. These use the W2 interfaces without changing
the W0 decisions. No stable-version or publication claim is authorized here.
