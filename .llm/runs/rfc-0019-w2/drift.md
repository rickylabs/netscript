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
