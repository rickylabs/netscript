# Framework tour coverage

A chapter should let the reader change a decision and see what follows. A package reference
answers a different question. It shows what can be imported in this checkout.

## What runs in the browser

| Question | Try it | What to check |
| --- | --- | --- |
| Can one request be handled twice? | [Commands](index.html#commands) | Fail before commit, then retry. The handler runs twice. Lose the reply after commit and retry. It runs once. Check the receipt, audit and outbox in both cases. Publication happens later. |
| Can a cache entry cross regions? | [Query keys](index.html#keys) | Switch CH to FR and back. The SDK builds the keys. A local map counts distinct entries. |
| What can a signed-in customer do? | [Access control](index.html#auth) and [OpenAPI](index.html#api) | The order authorizer checks two fixture roles. The guest path and HTTP responses are illustrative. Download the generated schema and compare the operator requirement. |
| What coalesces on a cold cache? | [Singleflight](index.html#cache) | Change the number of unique keys in 100 calls. Count loader starts within one process. |
| Who controls tool access? | [Customer lookup](index.html#ai) | A request-scoped handler checks the owner. An extra customer argument fails validation. The display shows the registry’s direct output. |
| Does the tool result reach the customer? | [Agent loop](index.html#assistant) | Play once with two turns and once with one. The provider is scripted. The loop, step budget and tool dispatch run locally. |
| What if the model stops mid-update? | [Generative UI](index.html#surface) | The A2UI Express parser processes seven characters at a time. The tour draws a parcel using values from the surface store. Cut the next update. |
| Which data survives reconnect? | [Durable chat](index.html#chat) | Add a scan offline. Reconnect, request both fields and replay the last sequence. The Fresh adapter folds a local log. The host can see the bin. The model cannot. |
| Can a model call an app-only tool? | [MCP Apps](index.html#mcpapps) | Check the advertised tools and try each caller. The host checks visibility. The printer is an illustration. |
| When does the prompt need a skill? | [Skill loader](index.html#skills) | Match a tag and load one body from the local catalogue. Try a tag with no match. |
| What can a coding agent investigate? | [Run inspector](index.html#runs) | The MCP read handlers filter two sample spans, locate the matching log and report an unknown run. No worker is started or retried. |
| Will a plugin panel load? | [DevTools](index.html#console) | Change the panel's contract version. The host negotiates the family. This example stops before zone resolution and rendering. |
| Which device can read a push? | [Web Push](index.html#push) | Encrypt with a temporary subscription and try both private keys. No provider receives a message. This adapter is in the 0.0.12 preview. |
| Can the reservation expire twice? | [Sagas](index.html#saga) | The handlers decide when to compensate. An inventory release is a request to another service. |
| What gets retried? | [Jobs](index.html#jobs) | The retry calculation runs locally. The mail transport and clock are simulations. A lost acknowledgement can leave the outcome unknown. |

The distinction between the two order lookups matters when a tool returns `null`.
The lookup shows `dispatch().output`. In this checkout the agent loop’s registry adapter
uses the validated input as a fallback for a null output. The loop example runs with
the order owner and receives a status.

## What the page reconstructs

The [service split](index.html#orders) and [SDK type change](index.html#sdk) use checked excerpts.
The [three service layers](index.html#service) show where to use a preset, a builder or an adapter.
[Tracing](index.html#trace) replays a fixture. [Durable streams](index.html#streams) simulates
opaque offsets. [Triggers](index.html#triggers) illustrates the signature check.
[Plugins](index.html#plugin) uses a local plugin definition and secret handle.
[Notifications](index.html#notify) describes the 0.0.12 routing contract. Neither delivery nor
an email acknowledgement is implied.

[CLI plans](index.html#cli) compare four captured scaffold dry runs and a Fresh page with or
without a client island. The [theme builder](index.html#create) links to the published
`/create` endpoint. [Fresh UI](index.html#ui) shows four captures. The
[component browser](index.html#components) reads the registry's file targets and direct
dependencies. It never writes to an app. [Coding agents](index.html#agents) lists workspace
commands. The browser never executes shell commands.

## How to keep the inventory honest

[The package index](index.html#packages) is built from the manifests under `packages` and
`plugins`, including the nested CLI test workspace. Of the 48 manifests at this revision,
46 have manual references. The benchmark and CLI test workspaces stay internal. The generator
checks every documented slug and rejects unclassified packages. It reads export paths, presets,
components and blocks at build time. Version fields in unreleased manifests can lag a release.
Use the release tag when comparing shipped features.

References still carry most of the detail on provider setup and embeddings, LDAP, passwordless
login, SMTP and SMS recovery, data migrations, cron and file watchers, deployment, and Aspire.
The console example covers a plugin handshake. A full console session, an end-to-end model
stream with a real provider and a live database failover remain outside this offline tour.

The [benchmark](index.html#bench) keeps capabilities separate from timed code paths. A documented
integration can exist even when the measured app uses custom code. Check the version, evidence
and limitations on each expanded row. Only compare measurements from matching workloads,
cohorts, variants and CPU budgets.
