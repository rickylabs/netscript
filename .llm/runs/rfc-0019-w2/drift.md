# Decisions and drift

The frozen RFC describes stable Drizzle v1. W0 qualified the RC.6 preview for work on
`next`. Use exact preview pins. Keep the workspace version aligned with its current
members. No preview or stable publication is authorized.

The RFC's pagination prose names the package. Issue 2792 and the RFC's final review
place `cursorPage` alongside `crudSchemas` on `@netscript/database-drizzle/dto`.
Keep both there and avoid duplicate root exports. The application browser alias
`@database/dto` continues to resolve only to emitted Zod.

## Slice 1

Standalone doc lint rejected a reference to the kernel's private-to-this-entry
`DbDialect`. The space contract now names the five supported engines explicitly.
PGlite is still gated. No doc exception or kernel change was needed.

Adding the workspace member required mirroring four npm catalog entries in the Expo
standalone reference and refreshing the Expo and desktop lock records for the two
JSR dependencies. The Fresh UI private lock refresh also normalized npm peer graph
keys without upgrading existing package versions. The root lock now records the
optional Drizzle peers of Better Auth. The runtime graph check must distinguish
resolved module imports from workspace-wide peer metadata. The existing OpenTelemetry
and TanStack peer warnings remain. See [scope](supervisor.md) for the commands and paths.

The original `orderSpaces<T>` result promised to preserve extra caller fields, which
would also preserve mutable accessors. The result now exposes validated
`DbSpaceDescriptor<T['schema']>` snapshots with the original schema inference.
The view graph checks declared sources. Only a live adapter can prove catalog
dependencies and grants, including a tenant filter over a shared materialized view.

## Slice 2

- Zod 4 defaults on a partial object can populate fields that the client omitted.
  Test for absence before applying each original field validator. A strict patch
  accepts only the remaining create keys, including when create has a catchall.
- Deno doc reported 12 private type references for annotations naming npm declaration
  types directly. The API now describes patch and wire validation structurally and
  uses the published constructor types for Drizzle and Zod inputs and SQL outputs.
  The patch retains the input and output markers for Zod inference and CRUD contracts.
  No lint exclusion, additional dependency or upstream re-export was added.
- The RFC example orders table declares a composite key on tenant and ID. Its
  two-column pagination sketch assumes a single fixed tenant. The generic helper
  has no trusted tenant predicate. Use `[orders.createdAt, orders.tenantId, orders.id]`
  for that table. A separately unique ID permits the shorter order. The helper
  requires a primary key or unique constraint in the supplied order and rejects
  a final key that leaves ties. A cursor does not establish access.
- Date-backed PostgreSQL timestamps with more than three fractional digits sort and
  seek at millisecond precision. PostgreSQL otherwise compares microseconds that the
  previous page's JavaScript Date lost. Use `timestamp({ precision: 3 })` for a
  direct index-compatible timestamp comparison. The cursor format is version 1,
  with at most eight ordering columns, 4,096 base64url characters and 1,000 rows
  per page. The PostgreSQL implementation accepts native integer numbers, text,
  varchar, UUID and Date timestamps. Other types and dialects require explicit
  binding and parity coverage before expansion.
- The DTO wire format uses plain JSON objects and arrays with explicit descriptions.
  Encode date-only values from UTC midnight, timestamps at UTC millisecond precision,
  and decimal strings without rounding. Dates inside JSON stay strings. The field
  tree accepts at most 512 fields and 16 levels.

## Slice 3

- RC.6's PostgreSQL client fires the start callback when writing a queued task.
  Reading the ambient parent in that callback can select another request.
  Bind one plugin per exclusively reserved connection and capture the parent
  before dispatch. A completion token belongs to one plugin and can be consumed
  once. The binding rejects overlapping reservations on a single connection.
  A caller must await its physical operation. Unbound housekeeping produces
  no application telemetry. Do not install one shared binding across a pool.
  W3 must enforce reservation and cancellation lifetimes. W5 still owns
  concurrent request attribution through the complete service.
- The initial public annotations leaked private sibling types through Deno doc.
  The public API keeps the published meter factory's getMeter signature and
  an explicit synchronous or asynchronous forceFlush. The internal recorder
  takes MeterPort and returns the kernel's QueryMetricsSnapshot. Tests assign
  the result to DbTelemetryPort. The full OpenTelemetry exception contract
  permits numeric codes that NetScript's Tracer does not accept. Restrict the
  span interface to the string name and message the sanitizer actually emits.
  Exercise both tracer implementations without casting.
- SQLSTATE 42501 alone cannot establish that a tenant policy caused a
  privilege refusal. Record db.policy.denied for that class. Only use a
  specific RLS classification when the adapter has additional evidence.
  Report unknown failures as unknown. Do not copy unrecognized codes.

### Direct pool queries

A workspace integration check on `2ec455f4b` exposed TS2741 for a callback
returning RC.6 `PoolQuery`. That lazy query implements `PromiseLike` and
lacks `Promise`'s `Symbol.toStringTag`. The adapter awaits its work and
requires only `PromiseLike<T>`. Preserve the resolved `Promise<T>` and
inferred row type. This applies to physical queries only. A query interceptor
still must return synchronously.

Checking documentation examples with `deno test --doc --no-run` separately
caught TS7030 in a veto example. Return undefined on the allowed branch.
The example now follows the same strict compiler options as the consumer.

## Slice 4

### Kit SDK decisions and filter scope

RC.6 declares `PushOptions.hints?: Hint[]` in `drizzle-kit/cli`. The runtime
`pushParams` schema in `chunks/errors-CwHut8V4.js` accepts only optional
strings. With `dialect: 'postgresql'`, a valid schema module, one
`schemaFilter: 'isolated'` and a URL, both `hints: []` and an array with
one explicit table rename returned `missing_required_params_error`. The
offline reproducer `slice4/s4-push-rc6.ts` in the W2 evidence archive uses
the preflight fixture and denies network access. The original live probe
also failed with the empty array before creating a table.

Omit hints entirely for push and reject them in its input contract. Never
coerce the array to a string, retry with force, substitute table filters or
fall back to public. Use generate for explicit create and rename decisions.
An offline real Kit test requires `missing_hints`, supplies one decision
and checks the emitted rename. Kit exposes `fixConflicts` on generate,
which we pass only to a private copy of the migration tree. The live filter
on push and pull is a single string in this SDK. The caller authenticates
with a role scoped to that namespace. W6 must enforce its confirmation
policy before live operations.

### Module resolution

A temporary schema with an ordinary PostgreSQL import worked under the
W0 Deno fixture. Node failed to locate the ORM from scratch. Linking
`node_modules` there worked in Node but the workspace Deno graph still
refused an unmapped bare import. Resolve literal root, `pg-core`, `sql`
and `relations` imports through the package with parser offsets. An early
dynamic `import.meta.resolve` produced a JSR warning, so each resolution
now has a literal argument that the publisher can rewrite. There are no
module links in the stage. Schema source remains trusted executable code.
The emitter returns ESM text and leaves all persistence to W6.

### What the migration evidence covers

The store contract assigns exclusive lock lifetime, catalog snapshots,
privileged extension installation and atomic step plus journal commit
to the physical adapter. W2 uses a recording store for orchestration. It
rejects direct transaction control and extension-management statements
in bundles. The lexer assumes PostgreSQL standard-conforming strings.
It does not parse function bodies or establish trust in arbitrary SQL.
The unknown-commit latch lives on the port instance and a fresh plan
must cover the affected selection. W3 owns real storage and recovery
across process boundaries.

### Shared DTO documentation

Re-exporting `WireField` and `WireFields` directly from both entries
passed doc lint, but the combined Deno documentation replaced their DTO
declarations with references without descriptions. The control plane
now derives its field map from the documented `wireCodec` parameter
on the same Zod-only leaf. `WireField` stays on `/dto`. This preserves
a single definition of the field grammar and avoids importing the
server DTO barrel in the emitter. Check both entry points individually
and compare the decoded MCP rows against the preceding slice.

## Slice 5

The README points to the repository Deno pin. A literal `2.9` tripped
R-COPY-VERSION. The current toolchain is Deno 2.9.8. The standalone
consumer also verifies Node 22.24.0 and 24.20.0. It uses a disposable
module tree with the reachable npm records from the workspace lock and
explicit ESM mappings for the local packages. Each runtime gets a separate
directory for generated files. These checks do not exercise a registry install.

The site reference lives outside the member import map. Importing
`drizzle-orm/pg-core` there failed a direct Markdown example check.
The reference now accepts the application's schema modules. The member
README keeps both real Drizzle examples. All four blocks run in Deno.

The additional repository README structure check flags only
`packages/bench/README.md` for a missing install section on this tree.
It matches the integrated base and falls outside W2. The Drizzle README
passes the same checker. The repository fence ratchet passes with five
type diagnostics in four other READMEs (Prisma MySQL, SDK, service and
auth plugin). All three Drizzle README examples pass separately.
Formatting the updated export checker wrapped the existing charts
reason without changing its text or policy.

## CI inventory and Explorer integration

The package and plugin doctrine counts 50 top-level units, including
`packages/bench`. The quality scan also sees `packages/cli/e2e`. Both
are private, leaving 49 publishable packages. The docs snippet compiler
includes those two private members and `apps/docs`, so it sees 52.
The catalog grew by three entries for the parser, ORM and Kit. Keep
these regression tests alongside the two doctrine tests when adding
another package.

PR #3200 replaced the old Explorer layouts with a single network.
Preserve the new design and register the Drizzle position once. The
browser test follows every node's card and links. It also checks the
Drizzle node's reference URL directly, relative to the preview mount.

## Sealed graph replay

The W0 receipt hashes the original graph test, its implementation and
inventory reader. Editing the old assumption in place would invalidate
the archived evidence. The root test selector now excludes only that
module from direct execution. CI discovers the W2 [graph test](graph_test.ts)
in its place. It verifies the receipt and source hashes and materializes
only the 48 names and 423 export paths captured in W0. Placeholder files
satisfy the inventory reader's existence checks. The subprocess runs the
original five tests against that surface using the frozen lock. A nonzero
exit, missing report, failure, ignored test or unexpected count fails the
bridge. No archived W0 input or observation changed. These unit tests cover the historical inventory.
Registry publication remains a separate W10 gate.

A second test exercises the real workspace, checks all six core paths
and compares the candidate list to the exact union of live and missing
members. It repeats the nonmutation and deterministic ordering checks
with zero through six candidates present. The test-only selector leaves
the deployable package graph and dependency pins unchanged.
