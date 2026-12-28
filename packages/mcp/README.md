# @netscript/mcp

[![JSR](https://jsr.io/badges/@netscript/mcp)](https://jsr.io/@netscript/mcp)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**The Model Context Protocol server for NetScript: 35 token-bounded tools for app health, correlated
debugging, governed Drizzle database workflows, telemetry, CLI diagnostics, docs guidance, and
first-party export discovery over stdio.**

Point Claude Code or VS Code at a running NetScript app and the agent can ask _"is the app
healthy?"_, _"why did the last import job fail?"_, and _"what is slowing down `checkout`?"_ and
get compact, structured answers instead of raw logs. It can correlate one execution's spans, logs,
and outcome by id; rank the queries hammering your database; and trigger allowlisted CLI commands
through a default-deny policy. One command, `netscript agent init`, wires all of it into your
agent host.

Generic observability tooling hands an agent raw spans and log lines and lets it burn its context
window re-deriving structure the framework already knows. `@netscript/mcp` answers in NetScript's
own vocabulary (jobs, sagas, triggers, streams, services) and bounds every result server-side, so
the agent gets percentiles, error rates, and ranked operations rather than the spans they were
computed from. It reads the same OpenTelemetry data the Aspire dashboard shows you, and complements
Aspire's own MCP server: Aspire speaks resources and containers; this server speaks your app.

## Why agents like it

- **35 token-bounded tools**: every successful result is capped server-side (50 array items, 2,000
  characters per string) before it reaches the model, with 12 KiB cursor-paged exemptions for
  `get_doc`, `db_plan`, `db_export_ddl`, and `db_pull`; the analytics tools never return raw spans.
- **Framework-semantic trace intelligence**: tools classify telemetry into `worker`, `saga`,
  `trigger`, `stream`, and `service` domains and correlate whole executions by id, because they
  understand the `netscript.*` attribute conventions the framework emits.
- **Three-tier default-deny command policy**: `execute_command` and all governed database tools
  share one `allow` / `confirm` / `deny` policy: read-only inspection is allowed, mutating DB verbs
  require a single-use HMAC-SHA256 `SignedCommandApproval` bound to
  `(principal, physicalTarget,
  environment, command, argsDigest, artifactHash)`, and destructive
  commands (`deploy`, `init`, `marketplace`, `db reset`, `db push`, `db studio`, `plugin remove`,
  `ui:remove`) are denied.
- **One-command install**: `netscript agent init` detects your agent host, writes the MCP
  configuration, and installs the matching NetScript skills.
- **Matched agent surface**: `netscript agent init` writes host configuration pinned to your
  installed CLI version and installs the skills that ship with that same release, so the tool
  catalog the agent sees comes from the release it runs.
- **Intent-aware guidance**: `find_guidance` accepts the task in the caller's words and returns a
  bounded, ordered set of section citations and cited code excerpts.
- **Credential-free operation access**: service-operation list and schema results include a bounded
  access summary derived from OpenAPI, never a principal, token, cookie, or credential.
- **Zero npm MCP SDK**: a minimal newline-delimited JSON-RPC transport keeps the dependency graph
  lean and the lockfile stable.

## Architecture

```mermaid
flowchart LR
    A["Agent host<br/>(Claude Code, VS Code, ...)"] <-- "JSON-RPC / stdio" --> S["netscript agent mcp<br/>35 tools · bounded results"]
    S --> T["Telemetry endpoint<br/>(OTLP read model)"]
    S --> D["Docs corpus<br/>(public Markdown)"]
    S --> E["Export corpus<br/>(pinned deno doc JSON)"]
    S --> P["Command policy<br/>(default-deny allowlist)"]
    T --> R["Running NetScript app"]
    P --> C["netscript CLI"]
    C --> R
```

The server is one third of the NetScript agent surface: the CLI is the hands, the skills are the
playbook, and MCP is the eyes. It deliberately wraps the CLI rather than reimplementing it:
`list_commands` reflects the live command tree, and `execute_command` shells the CLI through the
policy gate. MCP exists for what a shell cannot cheaply give an agent: bounded aggregation,
cross-domain diagnostics, and documentation lookup.

### CLI executor identity

Both command tools return an `executor` identity with `mode`, `version`, and the resolved fixed
command prefix, so the agent can see which CLI it is driving.

- **CLI-hosted server (`netscript agent mcp`)**: re-enters the hosting CLI. Script and
  global-install runs use the current Deno executable plus the running main module; compiled
  installs execute the current binary directly. No JSR CLI is downloaded.
- **Standalone server (`deno x jsr:@netscript/mcp@<version>/cli`)**: has no host CLI, so the MCP
  release intentionally selects `jsr:@netscript/cli@<MCP_PACKAGE_VERSION>` as its compatible child
  and reports `mode: "standalone"`. This is an explicit MCP-owned compatibility policy, not a claim
  that publish-asset generation compares the two package versions.

`list_commands` is receipt-exempt because catalog enumeration diagnoses no project resource.
`execute_command` accepts an optional `resource` (default `project`) and replaces that resource's
diagnostic receipt on every attempt: exit zero writes `exitStatus: 0`; policy denial, timeout,
adapter failure, or a non-zero child exit writes `exitStatus: 1`.

## Install

Most users never import this package. Install the server into a project with the CLI:

```bash
netscript agent init
```

That detects your agent host (from project markers, then the invoking environment, defaulting to
Claude Code) and writes `.mcp.json` (Claude Code), `.vscode/mcp.json` (VS Code), and/or
`opencode.json` (OpenCode) pointing at `netscript agent mcp`, and installs the NetScript skills
shipped with your CLI release. The command prints which source decided the host. Use
`--host claude|vscode|opencode|all` to choose explicitly.

Skills have one authoritative home in `.agents/skills/`. Claude Code receives only the discovery
bridge `.claude/skills/repo-skills/SKILL.md` and a root `CLAUDE.md` import of `@AGENTS.md`; existing
Claude instructions are preserved and the import is added once. Aspire workflow skills use the
standard `.agents/skills/` location too. Existing legacy mirrors and custom Claude skills are
preserved untouched.

To embed the server in your own host process, add it as a library:

```bash
deno add jsr:@netscript/mcp@<version>
```

To run the standalone stdio entrypoint directly when integrating another MCP host:

```bash
deno x -A jsr:@netscript/mcp@<version>/cli
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line, and `netscript agent init` writes the correct pinned form for you.

## Quick example

Before unfamiliar NetScript API or architecture work, call `find_guidance` with the task you intend
to complete and follow its ordered citations. Use `search_docs` for literal lookup and `get_doc` for
faithful retrieval of a known document or section; check `mode` and use `full: true` with
`nextCursor` for exact retrieval of complete text.

**1. Wire up an agent host.** From a NetScript project root:

```bash
$ netscript agent init --with-docs
Installed NetScript agent integration for claude, vscode.
```

The generated `.mcp.json` runs the server for this project, equivalent to:

```json
{
  "mcpServers": {
    "netscript": {
      "command": "deno",
      "args": [
        "run",
        "-A",
        "jsr:@netscript/cli@<version>",
        "agent",
        "mcp",
        "--project-root",
        "<project-root>",
        "--docs-root",
        "<project-root>/.netscript/docs"
      ]
    }
  }
}
```

**2. Ask the agent.** With the app started, the agent turns questions into bounded tool calls:

> **You:** Is the app healthy? Anything in the docs about telemetry?
>
> **Agent:** calls `get_app_status` →
> `{"status": "…", "counts": {…}, "domains": [{"domain": "worker", …}, …]}` (a health verdict with
> per-domain summaries, not a span dump). Calls `search_docs {"query": "telemetry"}` →
> `{"count": 1, "matches": [{"slug": "pages/observability/telemetry", "title": "Telemetry", "snippet": "…", "score": 35}]}`,
> then `get_doc` with the winning slug to read just the section it needs.

## Telemetry binding and sample evidence

The three status/performance tools bind to the server's project, selected with
`netscript agent mcp --project-root <project-root>`. On each call they select that project's exact
`aspire/apphost.mts` from `aspire ps`, then read the supported dashboard telemetry API. Start that
AppHost before requesting telemetry. Discovery runs once per call, so a later start or restart is
seen without restarting MCP.

Explicit dashboard configuration takes precedence: `--endpoint` (or the composition's `endpoint`),
then `NETSCRIPT_TELEMETRY_ENDPOINT`, then `ASPIRE_DASHBOARD_PORT`. The port variable is an explicit
HTTP dashboard override. Use a full endpoint for HTTPS. An endpoint may contain a dashboard login
URL; its token is exchanged privately for an API key using Aspire's supported authentication API.
Invalid overrides fail instead of selecting another dashboard. These three tools have no
conventional dashboard fallback.

Every response carries `provenance`: the requested inclusive `window`, selected span `sampleCount`,
optional `logCount`, `servingRevision` (the serving MCP package version), and any observed
`serviceRevisions` from `service.version`. A deployment commit is reported only if the service
emitted it. The span `totalCount`, `returnedCount`, acquisition `observedRange`, `limit` and
`sourceTruncated` describe the bounded snapshot before local window filtering. Resource counts
describe the dashboard's telemetry emitter inventory; plugin runtime health is separate.

`provenance.state` distinguishes `ready`, `no_data`, `partial`, `unbound` and `unavailable`. A wrong
project returns `telemetry_unbound` with a project/AppHost selection hint. Query, authentication and
malformed-response failures return `telemetry_unavailable`. An unknown or ambiguous service filter
returns `telemetry_unknown_service`, with a service/replica-name hint. Failure sample counts are
`null`; these errors contain no latency statistics. Successful empty performance windows return
`telemetry_no_data`, and an empty capped selection returns `telemetry_partial`. Incomplete service
spans return `telemetry_no_completed_samples`. App status retains plugin health with a warning and
diagnostic for empty or partial telemetry.

Performance statistics use completed spans: the top-level analysis `sampleCount` counts completed
service spans or DB/KV operations, while `provenance.sampleCount` counts all spans selected in the
window. A partial snapshot remains partial even when it contains samples. The default window is 15
minutes; `sinceUnixMs` can widen it. Status's `limit` caps each source read (default 100); analysis
reads at most 1,000 spans and its `limit` bounds the returned operation list.

Native metrics and histogram streams are **visible only in the dashboard Metrics view** through this
integration. The [supported dashboard read API](https://aspire.dev/dashboard/apis/) exposes
resources, spans, traces and logs. The latency percentiles above are calculated from sampled spans;
they are not queries of native histogram buckets. The capability is reported as
`nativeMetrics: "dashboard_only"`.

Credentials, dashboard URLs, configuration values and raw transport errors remain inside the
adapter. To extend acquisition, start at `src/ports/telemetry-snapshot-port.ts`; explicit query-port
flow injections retain their existing contract and identify their evidence as `injected_query`.

## Tool catalog

| Tool                          | Required input                 | Bounded result                                                                                    |
| ----------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------- |
| `get_app_status`              | —                              | Health verdict, counts, per-domain summaries                                                      |
| `list_runs`                   | —                              | Recent executions filtered by domain, status, service, time                                       |
| `get_run`                     | `id`                           | One correlated execution with bounded spans and logs                                              |
| `get_recent_errors`           | —                              | Recent errors grouped by service and domain                                                       |
| `get_last_job_result`         | —                              | The latest matching job outcome                                                                   |
| `analyze_service_performance` | `service`                      | Duration percentiles, throughput, error rate                                                      |
| `analyze_db_bottlenecks`      | —                              | Ranked database and KV operations, optional runtime meter metrics, and Drizzle remediation advice |
| `doctor`                      | —                              | Telemetry, Aspire, wiring, and plugin checks; suggested fixes on problems                         |
| `search_docs`                 | `query`                        | Ranked public-document matches with snippets                                                      |
| `list_docs`                   | —                              | Public-document summaries                                                                         |
| `get_doc`                     | `slug`                         | Faithful document/section extraction or complete cursor-paged text                                |
| `find_export`                 | `symbol`                       | Exact symbol locations as package and export subpath                                              |
| `list_package_exports`        | `package`                      | Paginated declarations grouped by export subpath                                                  |
| `get_export`                  | `symbol`                       | One bounded declaration signature and JSDoc block                                                 |
| `search_exports`              | `query`                        | Ranked partial-name and declaration-shape matches                                                 |
| `list_commands`               | —                              | Live CLI descriptors plus resolved executor mode, version, and command                            |
| `execute_command`             | `command`; `resource` optional | Executor identity, status, exit code, duration, and sanitized bounded output tail                 |
| `record_drift`                | `resource`, `summary`          | Evidence-gated drift entry appended to project drift log                                          |
| `db_inspect_spaces`           | —                              | Static inventory of configured Drizzle targets and spaces without credentials                     |
| `db_plan`                     | —                              | Read-only migration plan, `planHash`, `physicalTarget`, and 12 KiB cursor-paged SQL               |
| `db_check`                    | —                              | Read-only schema, snapshot, and migration drift diagnostics                                       |
| `db_export_ddl`               | —                              | Sanitized workspace migration DDL delivered in 12 KiB cursor-paged slices                         |
| `db_generate`                 | `approval`                     | Approval-gated Drizzle migration generation bound to workspace inputs                             |
| `db_migrate`                  | `approval`                     | Approval-gated migration apply pinned to `physicalTarget` and `planHash`                          |
| `db_pull`                     | `action`                       | Confined scratch staging with 12 KiB cursor-paged diff review and hash-pinned install             |
| `list_api_services`           | —                              | Discovered services, live spec status, source outcomes, and operation counts                      |
| `list_service_operations`     | `service`                      | Bounded OpenAPI operation rows, optional `access`, and honest truncation metadata                 |
| `get_operation_schema`        | `service`, `operation`         | Request, response, and error views, optional `access`, and access-aware curl guidance             |

A top-level input/result field overview for every tool is on the
[MCP reference](https://rickylabs.github.io/netscript/reference/mcp/); the complete Standard Schema
contracts are published as `TOOL_INPUT_SCHEMAS` / `TOOL_OUTPUT_SCHEMAS` and returned by the live
`tools/list`.

### Operation access summaries

Both `list_service_operations` rows and `get_operation_schema` results use the same optional access
shape:

```json
{
  "authentication": "required",
  "securitySchemes": ["bearerAuth"],
  "scopes": ["catalog:read"],
  "roles": ["reader"]
}
```

`authentication` is `none`, `optional`, or `required`. Each string list is bounded to 50 items and
each value to 2,000 characters by the published output schema. The summary is deliberately
credential-free: it reports only declared scheme names, scopes, and roles and never solicits or
echoes a credential.

The projection preserves four distinct states:

| OpenAPI operation                                                       | MCP result                                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| No own `security` field                                                 | `access` is absent                                                       |
| `security: []`                                                          | `authentication: 'none'`, with empty schemes and scopes                  |
| `security: [{}, { bearerAuth: [] }]`                                    | `authentication: 'optional'`                                             |
| `security: [{ bearerAuth: ['catalog:read'] }]` plus `x-netscript-roles` | `authentication: 'required'` with the declared scheme, scopes, and roles |

`get_operation_schema` also emits distinct curl guidance for all four states. Required operations
show an explicit `Authorization: Bearer <credential>` placeholder; undeclared operations retain the
generic unauthenticated caveat. The tool never places a real credential into its result.

## Record drift

`record_drift` is an evidence-gated mutating tool that records verified architecture or runtime
drift into `.netscript/agent/drift.jsonl`.

- **Required evidence**: Requires a fresh successful diagnostic receipt (timestamped within 15
  minutes, `exitStatus: 0`) for the target resource. Receipts are automatically produced when
  calling `doctor`, telemetry/API-introspection tools,
  `netscript plugin doctor --resource
  <resource>`, or a successful `execute_command` carrying the
  same `resource`.
- **Target & Scope**: The `resource` argument targets a specific plugin, service, or `'project'`.
  Receipts live at `.netscript/agent/diagnostics/<resource>.json`.
- **Mutation behavior**: Appends a single JSON line to `.netscript/agent/drift.jsonl` under the
  project root containing `timestamp`, `resource`, `summary`, optional `details`, and the attached
  evidence receipt.
- **Failure modes**: If no receipt exists, if the receipt is older than 15 minutes, or if the
  receipt recorded a non-zero exit status, `record_drift` refuses with structured error code
  `diagnostic_evidence_required`.
- **Dry-run / Preview**: Inspecting receipts or running `doctor` / telemetry tools previews current
  diagnostic state without mutating `drift.jsonl`.

## Embedding as a library

To run the public stdio composition from your own Deno entrypoint:

```ts
import { runMcpStdioServer } from '@netscript/mcp/cli';

await runMcpStdioServer({
  projectRoot: Deno.cwd(),
  // Options beat environment, which beats an indexable .netscript/docs project bundle.
  docsRoot: Deno.env.get('NETSCRIPT_DOCS_ROOT'),
});
```

`runMcpStdioServer` owns the newline-delimited stdio transport. It shuts down when the host closes
stdin or terminates the process; callers do not need to reach into an internal transport API.

## Public surface

Three entrypoints carry the package:

| Entry                  | What it gives you                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `.`                    | Tool contracts and schemas, the tool registry, protocol runner, service endpoint directory ports, and default adapters |
| `./cli`                | The executable composition plus every export from `.`, including the service endpoint directory surface                |
| `./openapi-projection` | Pure OpenAPI operation indexing and schema projections, with no discovery, filesystem, network, or runtime work        |

The projection subpath accepts an already-loaded OpenAPI document. It keeps discovery and I/O at the
caller's boundary:

```ts
import { indexOpenApiOperations } from '@netscript/mcp/openapi-projection';

declare const openApiDocument: unknown;

const index = indexOpenApiOperations(openApiDocument);
```

Every tool flow depends on a port interface, so embedders and tests supply their own adapters and
assert against the published schemas. The always-current symbol list is
[`deno doc jsr:@netscript/mcp@<version>`](https://jsr.io/@netscript/mcp/doc) (pin `<version>` on the
pre-release line, as above).

The four export tools use a distinct generated corpus, not the Markdown docs corpus. Its payload is
derived from `deno doc --json` for every publishable first-party export map and pinned by
framework version, SHA-256, compressed/uncompressed byte sizes, and exact package/subpath/symbol
counts. `EmbeddedExportSurfaceCorpus` verifies those values lazily and performs no project or docs
filesystem reads.

### Discover service OpenAPI endpoints

Embedders can compose the four discovery sources and bounded network probe without importing an
OpenAPI projection layer:

```ts
import { createServiceEndpointDirectory } from '@netscript/mcp';

const endpoints = createServiceEndpointDirectory({
  projectRoot: Deno.cwd(),
});

const { entries, sources } = await endpoints.list();
```

The effective per-service precedence is `override > aspire-cli > run-manifest > appsettings`. Every
source remains visible as `used`, `absent`, or `failed`; a failed Aspire CLI query or a stale
manifest is never rendered as healthy absence. The Aspire adapter brackets its machine-readable
`describe` query with `ps` snapshots: the exact real AppHost path must belong to the project, its
process identity must remain stable across the read, and any executable resource working directory
must remain inside that same real project root. For executable services, the adapter prefers the
allocated target `PORT` from the described resource environment over a fixed proxy URL; this keeps
discovery live when a stale foreign process occupies the requested proxy port. CLI absence, non-zero
exit, identity drift, and partial JSON are distinct failed source rows. Benign CLI banners,
trailers, and casing changes are accepted without weakening those checks. The manifest at
`.netscript/run/endpoints.json` is eligible only when its real project root and `runId` match the
supplied current run. `appHostPath` defaults to `./aspire/apphost.mts`; override it when the active
AppHost lives elsewhere. Supply `expectedRunId` only when the host owns the current AppHost run
token; without that identity proof, a present run manifest is reported as failed and does not
contribute endpoints.

Explicit operator endpoints and exclusions live only in the S5-owned subsection of
`.netscript/agent-mcp.json`; sibling settings are ignored:

```json
{
  "introspection": {
    "serviceEndpoints": {
      "orders": "https://orders.example.test"
    },
    "excludeServices": ["internal-admin"]
  }
}
```

Exclusions are applied before network access. Other rows report `running`, `not_running`,
`spec_unavailable`, or `identity_mismatch`; parsed OpenAPI is retained as opaque JSON for a later
consumer. Probes do not send credentials or follow redirects. A 401/403 explains how to expose only
the OpenAPI route anonymously or supply a reachable public spec URL. A running service must return
JSON containing its selected service name, for example `{ "service": "orders" }`, from its selected
base path; this second request prevents a reused port from being mistaken for the intended service.

The default library composition needs `--allow-read` for carriers and real-path checks,
`--allow-run` for `aspire ps` plus `aspire describe`, and `--allow-net` for bounded spec/identity
requests. Tests and custom hosts can replace every source and the probe through
`ServiceEndpointDirectoryOptions`.

## Faithful document retrieval

`get_doc({ slug })` returns `contractVersion: 2` and a fidelity `mode`: `verbatim` when the
JSON-escaped UTF-8 content fits 12 KiB, or `extract` for larger documents. Extraction selects whole
fences, command lines and config-key lines first (cheapest first), heading lines second, sentences
containing inline code or links third, and plain first sentences last. Selected spans retain their
source order. It includes the whole-document navigation outline even when `content` is scoped to a
section, and omitted-block/character counts. Partially omitted paragraphs count as omitted blocks. A
snippet or sentence that cannot fit is omitted whole.

Use `get_doc({ slug, full: true })` for complete source text. Repeat with the returned `nextCursor`
as `cursor`, the same slug/section, and `full: true` until no cursor remains. Concatenate each
`content` page in order. Cursors bind the canonical document and section to a SHA-256 digest;
`invalid_doc_cursor` means restart retrieval. Full pages preserve exact body bytes and Unicode;
front matter is metadata, and named sections retain the existing trimmed-body convention.

The generic 2,000-character/50-item truncation policy does not apply to `get_doc`. Its complete MCP
response remains bounded at 64 KiB. Oversized metadata returns an explicit error suggesting full
mode. Sources above 4 Mi UTF-16 characters are skipped during indexing; retrieving one returns
`doc_too_large` naming its slug. The accepted corpus remains available, without silent truncation.
Run `deno task --cwd packages/mcp benchmark:docs` for the offline docs-corpus benchmark, or append
`--embedded` for the release fallback. Metrics include all-document and extract-only lexical content
ratios, independently inventoried fence/command/config/link retention, missing-material fallback
proxies, latency, and exact full reconstruction against the previous truncation baseline. Observed
agent filesystem fallback is a separate optional receipt.

## Configuration at a glance

- **Telemetry endpoint discovery** (tools and `doctor`): explicit `--endpoint`, then
  `NETSCRIPT_TELEMETRY_ENDPOINT`, then `ASPIRE_DASHBOARD_PORT`, then the running AppHost reported by
  `aspire ps --format Json`, then `http://localhost:18888`.
- **Docs corpus**: explicit `--docs-root <path>`, then `NETSCRIPT_DOCS_ROOT`, then an indexable
  `<projectRoot>/.netscript/docs`, then the bounded generated release fallback.
  `agent init
  --with-docs` writes the installed root into every generated host command.
  `list_docs.corpus` reports `kind`, resolved `root` (or `null`), and total `documentCount`.
- **Service endpoint discovery** (library surface): `.netscript/agent-mcp.json` override, then the
  Aspire CLI machine-readable query, then an identity-bound run manifest, then
  `aspire/appsettings.json`; lower-priority disagreements remain visible as conflicts.
- **Command policy**: the shipped default uses three tiers (`allow`, `confirm`, `deny`). It allows
  `db list|plan|check|status|doctor`, `db sync status`, `plugin db emit --verify`, `generate`,
  `contract`, `service list`, `plugin install|list|sync|doctor`, and
  `ui:add|ui:init|ui:list|ui:update`; requires signed human approval (`confirm`) for
  `db add|remove|generate|migrate|deploy|pull|seed|resolve|dto-emit|adopt|sync` and
  `plugin db emit`; and denies `deploy`, `init`, `marketplace`, `db reset`, `db push`, `db studio`,
  `plugin remove`, and `ui:remove` (plus unmatched legacy commands such as `db init` and
  `db introspect`). Legacy pre-Drizzle workspaces should run `netscript db adopt` to migrate to
  Drizzle before using governed migration tools.

The full flag reference, policy table, and composition options are on the docs site.

## Permissions

- **`./openapi-projection` and `./docs`:** run in memory and require no Deno permissions.
- **Root `.` (default service-endpoint directory and telemetry/DB adapters) and `./cli`:** require
  `--allow-env` (telemetry and docs environment variables), `--allow-net` (OTLP dashboard and
  service OpenAPI probes), `--allow-read` (workspace config, `.netscript/docs`, receipts, and
  carrier files), `--allow-write` (diagnostic receipts, `drift.jsonl`, and confined DB pull
  staging), and `--allow-run` (`aspire ps`, `aspire describe`, and allowlisted `netscript` CLI
  subcommands). Custom hosts can inject ports to avoid ambient permissions.

## Docs

- **MCP reference** (the 35-tool field overview, policy, and exports):
  [rickylabs.github.io/netscript/reference/mcp/](https://rickylabs.github.io/netscript/reference/mcp/)
- **Agent tooling** (install, flags, troubleshooting, CLI × skills × MCP):
  [rickylabs.github.io/netscript/capabilities/agent-tooling/](https://rickylabs.github.io/netscript/capabilities/agent-tooling/)
- **API docs on JSR**: [jsr.io/@netscript/mcp/doc](https://jsr.io/@netscript/mcp/doc)

## Compatibility

The **server** requires
[the pinned workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
(both entrypoints use `Deno.*` APIs); Node.js and Bun are not
supported as server runtimes. The **client** side is unconstrained: any MCP-capable host (Claude
Code, VS Code, and others) only has to spawn the process and speak JSON-RPC over stdio. The
`netscript` binary grants the server's runtime permissions at its edge. The server returns
telemetry summaries, public documentation, generated export metadata, and bounded, sanitized
database schema DDL or staged pull diffs wrapped as untrusted data; it never returns arbitrary
application source, environment-variable values, credentials, or secrets.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

## Build a theme

`list_themes` returns a `themes` array of editable documents. Pass a document, a built-in ID or an
`ns2_` code as `base` to `build_theme`. For example, to change two settings on Studio Cloud, call
`build_theme` with this input.

```json
{ "base": "studio-cloud", "settings": { "primary": "#0f7a5a", "icons": "sharp" } }
```

Save the returned `document` as JSON, use `code` with `--preset`, or open `previewUrl` to edit the
result. Both tools work without an app. The preview carries the document in the URL fragment. Anyone
with the link can read it. The tools return complete results within the 64 KiB response limit.

## UI registry discovery

`list_registry_items` returns item metadata with `limit` (at most 20) and `offset`;
`search_registry_items` adds a required `query`. Both return `items`, `total` and an optional
`nextOffset`. `view_registry_item` accepts `name` and returns a portable item with copy bytes. The
standalone server uses the embedded Fresh UI registry without a network request. Hosts can inject
`McpCliOptions.uiRegistryCatalog` for a selected app's registries.

`get_registry_add_command` accepts a name, `@namespace/name`, or HTTP(S) item URL and returns
`{command: "netscript", args: ["ui:add", name]}`. It does not execute the command. Pass the
arguments directly to a process API after reviewing the installation; never join them into shell
text.

Registry metadata uses the server's normal output bounds. Views preserve exact file contents and
fail with `tool_result_too_large` when the complete JSON-RPC response exceeds 64 KiB. Use
`netscript ui:view <name>` for larger items.

### Shared release documentation

`@netscript/mcp/docs` exposes the complete generated Markdown page corpus and its verified
`decodeAgentDocsPages` decoder. The CLI installs these same pages for offline documentation.
`get_doc` accepts slugs with or without `pages/` and a trailing `/index`; release tool results
include a `citation` with the exact `frameworkVersion` and corpus `sha256`. An empty literal
`search_docs` result explicitly reports low confidence and no documented seam, directing API queries
to `find_export` or `search_exports`.
