# NetScript 0.0.12 Technical Presentation

## Interactive tour

Open [the landing page](index.html) from a local checkout. The pages share the
fonts in `docs/site/assets/fonts` and the Northwind captures in this directory.
The prototype runs without a server. Documentation links open the published manual.

### Interactive examples

[Coverage and limitations](coverage.md) lists what runs, what the tour simulates and which
topics still rely on references. The [package index](index.html#packages) follows the workspace
manifests. The [Fresh UI browser](index.html#components) reads the registry.

Start with the [agent loop](index.html#assistant). Set a one-turn limit and check whether the
customer gets an answer. In [commands](index.html#commands), lose the response after the commit.
Repeat the request and inspect the handler count. The [editable motion studies](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=78-3147)
cover both experiments.

On the landing page, switch from **In process** to **HTTP** and compare the last
four lines of the client call. Hover over a symbol or tap it for its TypeScript
signature. With a keyboard, focus a code block and use the left and right arrow
keys. Escape closes the tooltip. Copy acts on the displayed file.

[Stock reservation](index.html#saga) runs the saga handlers locally. Play
compresses the 15-minute deadline into 15 seconds. Pay before expiry, then
reset and let the timer run out. The demo records the cancellation and requests
a stock release. It has no connection to an inventory system.

[Tracing](index.html#trace) replays an illustrative trace at a slower speed.
Pause at the response marker and select the risk task. The timestamps come
from [the example spans](brand/spans.json). They are independent of the
benchmark measurements.

[AI tools](index.html#ai) calls the local tool registry with a fixture session.
Compare another customer's order with a missing order. Try passing a customer
ID in the arguments to see the strict schema reject it. No model call is needed.

[Access control](index.html#auth) runs the contract authorizer for signed-in
roles. Expand OpenAPI to inspect the response fields and download the
[generated document](tour/orders.openapi.json).

[Receipt delivery](index.html#jobs) uses the worker package’s retry calculation.
Send a receipt, let the first two attempts fail, then select **Accept mail**.
The clock and mail transport are simulated. The browser sends no email.

[Stream replay](index.html#streams) simulates a consumer with a saved offset.
Send 43 and disconnect after it arrives. Send 44 and 45 while offline.
Reconnect, then repeat with **Save 43** before disconnecting. Watch which
update the browser receives first. The numbers stand in for opaque offsets.

For receipt delivery and stream replay, **Watch example** plays the five
[Figma Motion timelines](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=51-3147).
The browser draws the same vector layers and plays the same keyframes from
[sequence.js](brand/sequence.js). Reduced motion starts on a paused frame.

The design file also includes editable studies for
[tracing](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=69-3147),
[the tool call](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=70-3147)
and [payment expiry](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=71-3147).
Figma shows payment at six minutes. In the browser you choose when to pay.

### Earlier glass prototype

Open the [original walkthrough](tour/index.html) to inspect the full annotated source.

Select **In process**, **HTTP**, **Background jobs** or **Event driven** under
the N. The glass layers open as the order service splits into separate processes.
The motion control pauses the canvas. The page respects reduced motion.

Hover over `get` in [the SDK call](tour/index.html#code) to see the required
`region` and the return type. On a phone, tap the symbol. With a keyboard, focus
the example, step through symbols with the left and right arrows and press Escape
to close the tooltip. Copy preserves the original line breaks.

The examples are read-only. The build asks the TypeScript language service for
Quick Info using declarations from this workspace. The [example context](../../tools/docs-site/tour/context.ts)
supplies partial types for the application router, mailer, components and model
provider. The browser receives the syntax ranges, signatures and descriptions.

In [checkout](tour/index.html#workflow), switch between payment and expiry.
The highlighted handler follows the selected event. The compensation in this
example marks an order cancelled. An inventory service would have to release the
stock. Select a row in the [trace](tour/index.html#inspect) to inspect its time
range. The eight spans illustrate a request and the work that follows it.

The [browser examples](../../tools/docs-site/tour/examples.ts) use fixed fixtures.
The tool registry filters orders by session. The authorizer checks the caller’s
role. The checkout buttons call saga handlers with payment or timeout messages.
The cache starts 100 reads against a controlled loader. The page illustrates
queueing, webhook delivery, stream replay, plugin installation and job retries.
No external services run.

The [OpenAPI document](tour/orders.openapi.json) comes from the order confirmation
contract. The generator makes an in-memory request to the service’s spec handler.

### Benchmarks

[Charts](index.html#bench) opens on throughput and p99 latency at 64 connections.
Choose a point, a row or a framework from the menu. Farther right means more
correct responses per second. Lower means a shorter wait at the 99th percentile.
Both axes are logarithmic. Switch workloads to see each point move on the same
scale. The [Figma study](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=102-3147)
lets you switch between 1, 2 and 4 vCPUs on [desktop](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=102-3160)
and [mobile](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=102-3518).

**Best of two** selects the run with more correct responses per second
at 64 connections. All other measurements come from that run. **Median** shows
the midpoint of each pair instead. The ranges cover both runs. Where available,
the separate startup experiment reports 30 cold and 30 warm starts.

Select **req/s** or **p99** to see how a stack scales. Move across
the plot or select a CPU label. Each series uses its own measured points.
A missing observation breaks the line. The orange square marks NetScript 0.0.11.
The violet diamond and dashed line mark **NetScript Next**.
Upcoming in 0.1.0 (RFC 0019 + oRPC v2 + Hono spike — preview, not shipped yet).
The screening on 16 December covers 13 builds in two workloads at three CPU
budgets. It does not measure 0.0.12. The **ORM** view includes Express with
Prisma and Gin with GORM. **Plain SQL** shows
the driver implementations separately.

Select **Full application** and **Code** to compare the source for the 11
frameworks and the NetScript preview. **Application** counts application lines
including ORM schemas. **Breakdown** adds configuration, build scripts and
scaffold files. The label always counts the visible segments. Both views keep
the same scale. The [Figma prototype](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=131-3987)
shows the switch on desktop and mobile.

Select a framework in **CPU time**, **Startup** or **Images**
to read its values and trial ranges. Each chart uses one scale for every build
it shows. In **Images**, the area of a square
represents the size in MiB. The outer square includes shared services.

In **List**, expand an implementation to inspect its latency distribution,
CPU use during and after the request window, fixed-rate checks, cold and warm
starts or image footprint. Keep the same CPU budget when switching views.
The entries appear alphabetically. These exploratory runs measure each application
with its listed data layer. Two runs do not establish a ranking.

At 50 and 200 requests per second, at most 1% of responses may take over 100 ms.
**Fixed rates** shows both runs side by side. All 156 main trials passed at 50
requests/s. At 200 requests/s, 17 missed. Select a row to see which trial
missed and whether the load generator or infrastructure was under pressure. The 64-connection test has no
latency cutoff. **Capacity** is the highest scheduled rate that passed the
latency and correctness checks.

Each December result requires two counted runs at the same CPU budget and
workload. The importer checks the selected receipts and excludes smoke tests
and faulty runs. Both Spring Boot runs must warm up for at least five minutes.
The chart flags continued warm-up at one vCPU and the infrastructure limit
at four vCPUs on the database routes.

The [2 December recovery study](../site/comparisons/enterprise-recovery.page.ts)
covers queue restarts, stream replay and saga compensation. Its HTTP probes and
deployment footprints used different builds and stay separate from the charts.

[Capacity](tour/benchmarks.html#tests), [joined reads](tour/benchmarks.html#join)
and [deployment](tour/benchmarks.html#build) use separate historical workloads.
The [comparison](tour/benchmarks.html#paired) shows the provider of each feature
in each test implementation. Choose a row in the matrix to inspect it beside NetScript.

The importer accepts only protocol 2.2.0 and the specified PostgreSQL workloads.
It groups results by workload, cohort, CPU budget, variant and evidence stage.
The report stores preview results separately. Charts
overlay Next on default builds from the same cohort and evidence stage.

### Rebuild and verify

Run from the repository root. Keep the frozen index, checkpoint and audit
outside the repository. The importer verifies all three SHA-256 hashes before
writing public fields. It matches both trials, their ranges and the selected
throughput and p99. The audit supplies fixed-rate misses and probe details.
The report excludes memory measurements, private paths and receipt identifiers.
The optional `--capabilities` file refreshes the
[capability review](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=79-3147).
Use `--code-size` to refresh the source counts. Omit either file to keep its
checked-in data. Append `--check` to verify the output without writing it.

```sh
deno run --no-config --no-lock -A tools/docs-site/tour/build-editor.mjs
deno run --frozen --allow-env --allow-write=docs/presentation/tour/orders.openapi.json tools/docs-site/tour/order-spec.ts
deno run --frozen --allow-read --allow-write=docs/presentation/tour/benchmarks.html,docs/site/comparisons/_pg18.json,docs/presentation/brand/results.js tools/docs-site/pg18-report.ts /path/to/frozen-index.json --checkpoint=/path/to/major-verified.json --audit=/path/to/major-audit.json --capabilities=/path/to/capabilities/matrix.json --code-size=/path/to/code-size/code-size.json
deno test --frozen --unstable-kv --allow-read=docs/presentation,docs/site/comparisons docs/presentation/tour
deno run --frozen --allow-read=docs --allow-write=NetScript-review.html,Benchmark.html tools/docs-site/tour/build-offline.ts NetScript-review.html Benchmark.html
```

The generated browser bundle uses the same service authorizer as the server.
To refresh [the CLI fixture](brand/scaffold.json), run the public binary with
`init order-desk --yes --dry-run --db postgres` and repeat with `--db none`.
Run both commands again with `--no-aspire`. Record the file count, then the directory count.
The [Scalar capture](assets/orders-scalar.png) uses the generated order document, the
service's bundled Scalar runtime, a 1290 × 760 viewport and a local example origin.

Keep [the dependency notices](tour/editor-notices.txt) with the tour.

### Design references

The [current website](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=40-1561)
and [interactive benchmarks](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=102-3147)
share the NetScript brand file. The earlier 1 vCPU study includes
[application costs](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=66-3147)
and [run details](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26?node-id=58-3274).
See the [review tasks](interaction-design.md) for
the intended interaction and the limits of the examples. The earlier
[landing frame](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr?node-id=944-3027)
supplies the foundation for the code samples.

The [workflow](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr?node-id=982-2330)
keeps the original saga, receipt job and Python task. The service tabs preserve
the CRUD contract, rate limit, Fresh form and directory adapter. The SDK splits
the bearer contribution and query setup across two tabs. The tool checks the
signed-in customer and the cache uses a separate key for each account. The
[trace](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr?node-id=968-1759)
uses the operation order and timeline from the design.

The earlier charts use a static snapshot of [the comparison data](../site/comparisons/_benchmarks-data.ts).
For total deployment sizes, sum the unique image byte counts from the pinned
[footprint files](https://github.com/rickylabs/laravel-framework-benchmarking-2026/tree/8956a0abea5a55dec77768ad5c40d03fbc254448/results/enterprise/footprint)
before converting to decimal MB. Add the reported shared infrastructure idle RAM
to the deployment idle RAM. Check the run ID and the conformance results before
updating the chart. For current screening results, verify the workload, release track, cohort,
CPU budget and evidence in [the importer](../../tools/docs-site/pg18-report.ts).

## Keynote

This directory holds the canonical 22-slide presentation for NetScript `0.0.12`:

- `netscript-keynote.pdf`: Rendered 1920x1080 22-page PDF.
- `deck.html`: Self-contained HTML/SVG source using relative paths to `../site/assets/fonts/` and `./assets/`.
- `assets/`: Cropped PNG captures of the shipped Northwind Orders showcase across four design languages (`Studio Utility`, `Cupertino`, `Fluent UI`, and `Tonal`).

## Slide order

1. Cover: NetScript 0.0.12
2. The Gap in TypeScript
3. Northwind Showcase
4. Shared Schemas from Service to Page
5. Typed SDK Clients and Stampede-Proof Caching
6. OpenAPI, Interactive Scalar Docs, and Standard Schema
7. Four Native Design Languages, Same Codebase
8. Authentication and Active Directory
9. Typed Jobs, Polyglot Tasks, and Workflows
10. Durable Sagas
11. Real-Time SSE Streams with Replay and Authorization
12. Webhooks, Schedules, File Watches, and Notifications (0.0.12)
13. Plugins Contributing Backend and UI
14. In-Process AI Models, Tools, and Bounded Agent Loops
15. A2UI v1.0 Generative Interfaces and Sandboxed MCP Apps
16. Workspace Tooling for Coding Agents (26-Tool MCP)
17. Local Stack Topology and End-to-End Traces
18. Built-in Operational Guarantees
19. Three-Layer Architecture (Builders, Factories, Narrow Ports)
20. Web Standards, Swappable Ports, and Existing Infrastructure
21. Response Time, Throughput and Deployment Footprint
22. CLI, Deployment, and Release Roadmap (`0.0.12` -> `0.1.0` -> `0.2.0`)

## Sources of truth

- Design language: `docs/design-system/themes/studio/DESIGN.md`
- Architecture doctrine: `docs/architecture/doctrine/`
- Historical benchmarks use `docs/site/comparisons/_benchmarks-data.ts`. The paired feature matrix uses the PG18 index described above.
- Showcase UI captures: `docs/site/assets/design-system/`
- Interactive TypeScript excerpts use the application types in `tools/docs-site/tour/context.ts`. The deck contains shorter excerpts.
