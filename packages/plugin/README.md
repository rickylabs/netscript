# @netscript/plugin

[![JSR](https://jsr.io/badges/@netscript/plugin)](https://jsr.io/@netscript/plugin)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**The plugin authoring contract for NetScript: a fluent `definePlugin` builder producing type-safe
manifests that host tooling turns into runtime files, services, and Aspire resources.**

Every NetScript plugin (workers, sagas, triggers, streams, auth, AI, and yours) is at its core a
manifest: plain, validated data declaring what the plugin contributes to an app. This package is
where that contract lives. `definePlugin` gives authors a chainable, type-narrowing builder;
`inspectPlugin` and `verifyPlugin` give hosts and tests a way to interrogate any manifest without
executing it. If you are building a plugin or a tool that consumes plugins, this is the package you
build against.

Because manifests are data, the whole ecosystem stays inspectable: the CLI scaffolds from them,
Aspire wiring is generated from them, and marketplace tooling reads them, all without running
plugin code.

## Why authors use it

- **A builder that catches mistakes at compile time**: `definePlugin(name, version)` returns a
  chainable, type-narrowing `PluginBuilder`; `.build()` yields a schema-validated `PluginManifest`
  with typed `PluginError` classes for invalid or duplicate definitions.
- **A rich contribution vocabulary**: declare services, background processors, stream topics,
  database schemas, migrations, runtime-config topics, and telemetry as typed contribution axes.
- **Typed cross-plugin dependencies**: `.withDependencies({...})` registers sibling plugins by
  alias and threads a `DependencyContext` into contribution callbacks.
- **Inspection without execution**: `inspectPlugin` returns a JSON-stable report for a manifest,
  registry, or path target; `verifyPlugin` checks a manifest against declared expectations.
- **One service identity contract**: `Principal` and `ServiceHandlerContext` are owned by
  `@netscript/service`; the plugin root and `./service` entrypoint re-export those same types rather
  than defining plugin-local copies.
- **Focused subpaths for every consumer**: host tooling, CLI command groups, discovery, abstract
  bases, protocol, templates, and test fixtures each get their own entrypoint, so nobody imports
  more than they need.

## Architecture

```mermaid
flowchart LR
    A["Plugin author<br/>definePlugin(...).build()"] --> M["PluginManifest<br/>(validated data)"]
    M --> C["NetScript CLI<br/>install · sync · doctor"]
    M --> G["Generated wiring<br/>files · registries · Aspire"]
    M --> I["inspectPlugin / verifyPlugin<br/>(tests, tooling, marketplace)"]
```

## Install

```bash
deno add jsr:@netscript/plugin@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

```typescript
import { definePlugin, inspectPlugin } from '@netscript/plugin';

const plugin = definePlugin('@example/billing', '1.0.0')
  .withDescription('Billing service and invoice processor.')
  .withService({
    name: 'billing-api',
    entrypoint: 'services/api/main.ts',
  })
  .build();

console.log(inspectPlugin(plugin).summary);
```

Contribution methods such as `.withService(...)` accumulate plain data; `.build()` validates the
whole manifest at once, so a malformed contribution fails the build with a typed error rather than
surfacing later inside a host.

## Service identity types

Plugin authors can import service identity types from the plugin surface when a contribution names
them directly:

```ts
import type { Principal, ServiceHandlerContext } from '@netscript/plugin';

type BillingContext = ServiceHandlerContext<{ readonly tenantId: string }>;

function requirePrincipal(context: BillingContext): Principal {
  if (!context.principal) {
    throw new Error('authenticated principal required');
  }
  return context.principal;
}
```

These are re-exports of the public `@netscript/service` contracts. The service package remains the
owner, and `ServiceHandlerContext.principal` remains optional so unguarded handlers and existing
plugin services are unaffected. Narrow the principal in handlers that require identity; do not add a
second plugin-specific principal shape.

## Background child health

`@netscript/plugin/health` exports `ChildHealthState`, `ChildHealthSnapshot`, `ChildFatalError`,
`ChildHealthMonitor`, `CHILD_CRASH_LOOP_THRESHOLD`, `childHealthResponse`, and
`runChildHealthProcess`.

```ts
import { ChildHealthMonitor } from '@netscript/plugin/health';

const health = new ChildHealthMonitor();
health.registryLoaded();
health.dependenciesReady();
health.running();
console.log(health.snapshot().state); // ready
```

The closed state vocabulary is `starting | ready | degraded | crash-looping | stopped | failed`. The
payload also reports `registryReady`, `dependencyReady`, cumulative `restartCount`, and
`lastFatalError` (a fixed redacted message plus an epoch-millisecond timestamp, or `null`). Registry
readiness means the generated definitions were loaded and validated. Dependency readiness includes
runtime registration, startup checks, and listener failures, rather than a continuous
backing-service heartbeat.

By default, **three restarts within 60 seconds**, including the window boundary, latch
`crash-looping`. Recovery requires a full 60 seconds of uninterrupted running with both readiness
fields true; a brief retry cannot turn the child green. A new failure resets the clean window, and
clean shutdown reports `stopped`. Restart history retains at most the configured number of
timestamps. Health responses return HTTP 200 only for `ready` with both readiness fields true; all
other states return HTTP 503. Raw exception messages, stacks, credentials, and definition data never
enter this payload.

Generated sagas and triggers retain this history across process replacements in
`.data/child-health/sagas.json` and `.data/child-health/triggers.json`, relative to the background
service's working directory. The project already ignores `.data/`. The first boot does not count as
a restart. A recorded fatal failure counts on the next boot, including Deno watch reloads in the
same OS process. An unclean replacement with a different process identity also counts. Ordinary
healthy watch reloads and a restart after clean shutdown do not count. At the third restart in the
window, `/health` reports `crash-looping` and HTTP 503 during bootstrap and after brief successful
starts. A single failed boot followed by stable running stays `ready`.

Configure the threshold through the health monitor options and pass the same monitor to runtime and
process transport:

```ts
import { ChildHealthMonitor, runChildHealthProcess } from '@netscript/plugin/health';

const health = new ChildHealthMonitor(Date.now, {
  crashLoopThreshold: { restarts: 5, windowMs: 120_000 },
});
await runChildHealthProcess(
  async (monitor, signal) => {
    monitor.registryLoaded();
    monitor.dependenciesReady();
    monitor.running();
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener('abort', () => resolve(), { once: true });
    });
  },
  undefined,
  { health, restartHistoryPath: '.data/child-health/custom.json' },
);
```

Both threshold values must be positive; the restart count must be a safe integer and the window must
be finite. `TriggerHealthMonitor` accepts the same options as its second constructor argument. Each
history path has one process owner: replicas need separate paths on persistent local storage. The
service needs read/write access to the parent directory. `FileChildRestartHistory` atomically
replaces a versioned record, storing only process identity, failure status, bounded timestamps and
restart accounting. A missing record means first boot; corrupt, oversized or unwritable history
fails health closed. Storage loss resets process history, so ephemeral filesystems and distributed
replica detection are outside this local guarantee. Healthy polling reads memory; it does not read
the filesystem. A complete live ready window clears the stored latch; downtime never counts as
recovery. Workers retain their existing in-process listener restart budget and health behavior.

To extend storage, implement the synchronous `ChildRestartHistoryPort` and call
`health.trackProcess(history, processId)` before bootstrap. Synchronous writes ensure abrupt
termination cannot skip a pending accounting write. Read this section as the contributor entry
point, then run the generated-process regressions in `tests/health/generated-crash-loop_test.ts`.

Generated workers, triggers, and sagas glue starts the health listener before bootstrap. The
listener binds `127.0.0.1` by default. `PORT` selects the port; without it, the operating system
assigns an ephemeral port. Pass `ChildHealthProcessOptions.hostname: '0.0.0.0'` when container
health checks must reach the listener from another network namespace. Generated workers, sagas and
triggers forward `NETSCRIPT_CHILD_HEALTH_HOSTNAME` to that option, so a container launch can set it
to `0.0.0.0` without editing generated glue. Leave it unset for loopback probes, including the
generated Aspire executable launches.

On a stop signal, `runChildHealthProcess` gives work 30 seconds to drain and reserves five more
seconds for `onShutdown` resource callbacks and the health listener. `drainTimeoutMs` bounds the
whole shutdown (default `35_000`); `cleanupTimeoutMs` reserves part of that total (default
`min(5_000, drainTimeoutMs / 5)`). Every cleanup is attempted even if work or another cleanup hangs.
Generated roles close the shared KV/Redis connection with `closeKv()` and dispose database clients
actually acquired by the host bootstrap, without opening unused clients during shutdown.

Exit codes are `0` for a clean drain, `1` for a fatal runtime or cleanup failure, and `2` when work
or cleanup exceeds its deadline. Fatal bootstrap causes are logged to stderr and remain visible as
red health for one second before shutdown begins. `exitOnShutdown: false` leaves termination to an
embedding host: clean shutdown returns and failures reject with `PluginError`.

Under `deno run --watch`, the Deno watcher outlives `Deno.exit` and waits for a file change. Generated
Aspire hosts set `NETSCRIPT_WATCH_MODE=true` for watched children, so a stop signal ends the whole
process with `SIGKILL` once cleanup is finished, at the earliest one second after the signal. The
watcher sends the same signal before it reloads a changed file, and gives the running code 500
milliseconds. A child that still runs after one second was asked to stop, not to reload. Set the
variable yourself when you run a child with `--watch` under another process manager, and only
together with `--watch`: the signal replaces the exit codes above, and telemetry that is not exported
yet is lost. Aspire waits about 15 seconds for a stop, so a child that drains longer can still make
an Aspire restart fail.

The optional `PluginServiceContext.dispose` callback belongs to the host. The context factory
memoizes it but never closes lazy KV or database accessors implicitly. A service signal runs that
callback in the reserved cleanup phase. Manual service stop and external cancellation leave
process-owned disposal to the embedding host.

## Public surface

| Entry             | What it gives you                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`               | `definePlugin`, `PluginBuilder`, `inspectPlugin`, `verifyPlugin`, `Principal`, `ServiceHandlerContext`, the manifest schema, and the typed error classes |
| `./health`        | Background child state, bounded restart policy, and the child HTTP health transport                                                                      |
| `./adapter`       | The adapter seam deployable plugins expose and hosts drive                                                                                               |
| `./config`        | Configuration surfaces for host tooling                                                                                                                  |
| `./protocol`      | The `scaffold.plugin.json` installer manifest schema, the frontend pointer type, and its generate-time validator                                        |
| `./cli`           | Plugin CLI command-group plumbing and argument parsing                                                                                                   |
| `./sdk`           | Plugin discovery for external tooling                                                                                                                    |
| `./contract-base` | The base oRPC contract every plugin API contract extends                                                                                                 |
| `./abstracts`     | Abstract bases marking plugin extension points                                                                                                           |
| `./testing`       | Fixtures for exercising manifests and adapters in tests                                                                                                  |
| `./loader`        | The host-side plugin loader entrypoint                                                                                                                   |
| `./service`       | Plugin service composition plus the service-owned `Principal` and `ServiceHandlerContext` types                                                          |

The always-current symbol list is
[`deno doc jsr:@netscript/plugin@<version>`](https://jsr.io/@netscript/plugin/doc) (pin `<version>`
on the pre-release line, as above).

## Validate a root composition

Hosts compose many manifests. `validatePluginComposition` rejects duplicate plugin names, unknown
contribution keys, colliding contribution identities, and missing or version-mismatched
dependencies. It returns structured diagnostics instead of throwing. `createPluginHostBootstrap`,
the CLI host loader, and `netscript generate aspire` run the same check, so you do not need your own
axis allowlist.

```ts
import { definePlugin, validatePluginComposition } from '@netscript/plugin/config';

const result = validatePluginComposition([
  definePlugin('@example/a', '1.0.0').withService({ name: 'api', entrypoint: './a.ts' }).build(),
  definePlugin('@example/b', '1.0.0').withService({ name: 'api', entrypoint: './b.ts' }).build(),
]);

if (!result.ok) {
  for (const diagnostic of result.diagnostics) console.error(diagnostic.code, diagnostic.message);
}
```

**Breaking:** unknown contribution keys now fail validation; they are no longer ignored. Rename a
misspelled key to the documented one. The per-key identity and scope rules are listed in the
[plugin reference](https://rickylabs.github.io/netscript/reference/plugin/#root-composition-validation).

## Point to frontend contributions

A plugin that ships UI points at one package export with `.withFrontend()`. The pointer is exactly
`{ export, framework: 'fresh' }`; the pointed-to module default-exports its contribution envelopes,
and the host reads each envelope's contract family and major from that module when it generates
plugin output. The pointer never repeats them, so there is one place to change a contract major.

```ts
import { definePlugin } from '@netscript/plugin';

const plugin = definePlugin('@acme/plugin-crons', '1.0.0')
  .withFrontend({ export: './frontend', framework: 'fresh' })
  .build();
```

Declare the same pointer in `scaffold.plugin.json`:

```json
{
  "schemaVersion": 1,
  "name": "@acme/plugin-crons",
  "frontend": { "export": "./frontend", "framework": "fresh" }
}
```

`.withFrontend()` throws `PluginValidationError` for an unknown key, a framework other than
`fresh`, or an export that is absolute, escapes the package with `..`, or contains a backslash, NUL
byte, or percent-encoded delimiter. `netscript generate plugins` applies the same rules to the
manifest block through `validateFrontendPointerAtGenerateTime` (exported from
`@netscript/plugin/protocol`) and fails with the installation's name when the block is malformed.
`netscript plugin doctor` reports when a frontend module's contract family or major no longer
matches what `generate plugins` recorded.

The host loads the export through the installation that `netscript plugin install` records in the
installed `scaffold.plugin.json`, never through the project import map. A JSR installation loads
`jsr:<package>@<exact version>/<export>`, so the package's own export map applies. A local
installation loads the export declared in the package's `deno.json`, which must resolve inside the
package directory. A plugin installed before the host recorded installations fails generation with
a request to reinstall it (`netscript plugin install --name <name> …`). The generated cache and the
doctor checks are keyed by installation name, so one package installed under two names gets an
entry and a check for each.

The host reads the handshakes in a separate Deno process that runs with every permission denied
and writes neither the project lock nor the package directory. A JSR installation may read no
files. A local installation may read its own package directory, and its `deno.json` and export must
be regular files inside that directory. Deno permission lists are comma-separated, so a local
package whose path contains a comma is refused: move it and reinstall. The package's `deno.json`
applies while its module loads, including its import map and, for a workspace member, the
workspace configuration; its `vendor` setting is ignored. Those checks run before the process
starts, so they do not stop a link inside the package that points elsewhere or is swapped
afterwards, and a static import of a file outside the package needs no read permission. Treat a
local plugin as code you chose to run.

The project lock is selected as Deno selects it, from `deno.json` or, when that file is absent,
`deno.jsonc`. A lock that is a link, an invalid configuration, or a lock that cannot be read fails
the handshake read. A project without a lock, or with `"lock": false`, resolves into an empty
scratch lock.

## Installer manifest compatibility

`parsePluginManifest` keeps top-level keys it does not know. A host that ships this parser still
parses a manifest written for a newer host, and ignores an extra block such as `frontend` that it
does not understand. Hosts released before this parser read the top level strictly and reject the
whole manifest when it carries any unknown block, so a plugin that declares a new block needs a host
with the forward-compatible parser. `schemaVersion` stays `1` for these additive blocks and changes
only for a change a forward-compatible host cannot safely ignore. Every known block stays strict: an unknown key inside `capabilities`,
`scaffolder`, `provider`, `officialSource`, `linking`, `postScripts`, or `databaseRequirement` is
still a parse error.

## Extend SDK discovery

Each plugin owns its discovery declaration. Its generated control-plane module exports the factory
name and registry axis that `AstExtractor` reads from the same files it already walks:

```typescript
export const NETSCRIPT_CONTRIBUTION_BUILDERS = [
  { callee: 'defineChannelSync', axis: 'channel-syncs' },
] as const;
```

External tooling can also add a plugin's contribution factory to one discovery run without changing
source files:

```typescript
import { type AstExtractorOptions, startWalker } from '@netscript/plugin/sdk';

const options = {
  additionalBuilders: [
    { callee: 'defineChannelSync', axis: 'channel-syncs' },
  ],
} satisfies AstExtractorOptions;

const registries = await startWalker('.', options);
```

Official core packages publish factory-owned patterns at their `/discovery` subpath. The CLI
composes these patterns through `additionalBuilders` before walking any project; install and sync
render each plugin's control-plane declaration from the same metadata. The generic SDK contains no
plugin-specific factory table. Published core dependencies are not walked. Additional mappings are
snapshotted per extractor instance. Malformed identifiers, blank axes, conflicting declarations for
a callee, and a recognizable contribution factory call without a matching declaration throw a
`TypeError` instead of silently omitting contributions.

This changes the migration boundary for older scaffolded projects: re-run plugin sync or
update so each installed plugin's control-plane module receives its declaration before using
no-argument discovery. Updates validate the staged, regenerated modules, so older workers and
triggers installations can acquire their missing declarations during the update itself. Passing
`additionalBuilders` is the explicit compatibility path when regeneration is not available.

### Core-only hosts and schema maps

A host using the published `@netscript/plugin-sagas-core` in-process does not need a saga plugin
service. Put this literal declaration in a TypeScript module inside the walked project, for example
`discovery.ts` at the project root. It need not be imported by the application. Discovery reads
source text; it does not traverse published dependency imports to find metadata.

```typescript
export const NETSCRIPT_CONTRIBUTION_BUILDERS = [
  { callee: 'defineSaga', axis: 'sagas' },
  { callee: 'defineStreamSchema', axis: null },
] as const;
```

`defineSaga` produces an id-bearing definition for the `sagas` registry. `defineStreamSchema`
returns a collection schema map consumed by the durable stream producer; it has no contribution id.
`axis: null` explicitly declares a non-registry factory: discovery validates its declaration and
excludes its values before the id-based registry emitter. Do not invent a schema axis or an id. The
streams control-plane module now emits this exclusion during installation. Identical metadata from a
host and a control module is accepted; conflicting axes still fail. Tooling can also pass either
declaration through `additionalBuilders`.

The CLI supplies first-party metadata even for core-only hosts and older installed control modules.
Single-plugin updates succeed in either order: `plugin update streams` then `plugin update workers`,
or workers then streams. No bulk update or host workaround is required. Standalone SDK tooling still
passes the core package patterns through `additionalBuilders` or supplies literal declarations.
`plugin update` runs installation in an isolated copy of the project, then walks that updated tree
and resolves every registry emission before applying changes to the live project. New declarations
and contribution files participate in the same walk. An undeclared factory, malformed declaration,
or extraction/emission failure leaves existing files byte-identical and creates no installation
files in the live project. The temporary tree is removed on success or failure. This guarantee
covers discovery failures; applying files retains normal filesystem error behavior.

SDK compatibility: `ContributionBuilderPattern.axis` is now `string | null`; tooling reading this
property must narrow `axis !== null` before using it as a string.

## Permissions

- **Root `.`, `./abstracts`, `./config`, `./protocol`, `./contract-base`, `./testing`:** plain
  manifests, builders, and contracts requiring no Deno permissions.
- **`./loader`, `./scaffold`, `./cli`, `./adapter`:** require `--allow-read` and `--allow-write`
  for project files and generated artifacts.
- **`./service`, `./health`, `./sdk`:** require `--allow-env` and `--allow-net` for service
  listeners, health probes, and internal-credential headers.

## Docs

- **Plugin reference** (builder, contributions, and inspection):
  [rickylabs.github.io/netscript/reference/plugin/](https://rickylabs.github.io/netscript/reference/plugin/)
- **Orchestration & Runtime** (how manifests become running apps):
  [rickylabs.github.io/netscript/orchestration-runtime/](https://rickylabs.github.io/netscript/orchestration-runtime/)
- **How-to** (author a plugin):
  [rickylabs.github.io/netscript/how-to/author-a-plugin/](https://rickylabs.github.io/netscript/how-to/author-a-plugin/)
- **API docs on JSR**: [jsr.io/@netscript/plugin/doc](https://jsr.io/@netscript/plugin/doc)

## Compatibility

Manifests and the builder are plain TypeScript, importable in any TypeScript environment, including
Node.js and Bun via JSR's npm compatibility. The loader and CLI plumbing target
[the pinned workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env),
matching
the NetScript hosts that consume them.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

## Explicit service authentication

`createPluginService` requires `auth`. Guarded services pass native service-auth options; JavaScript
callers receive a `TypeError` for missing or ambiguous policies before a builder is constructed.
TypeScript callers must migrate their service configuration.

```ts
import { assemblePluginContractRouter, createPluginService } from '@netscript/plugin/service';
import { createAuthServiceAuthenticator } from '@netscript/plugin-auth/authenticator';
import { createContractAuthorizer } from '@netscript/service/auth';
import { mountPluginContract } from '@netscript/plugin/contract-base';
import { accessMeta, routeMeta, baseContract, SuccessSchema } from '@netscript/contracts';
import { implement } from '@orpc/server';

const contract = {
  list: baseContract.meta(routeMeta({ method: 'GET', path: '/reports' })).output(SuccessSchema)
    .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['reports:read'] } })),
};
const contractMount = { version: 'v1', namespace: 'reports' };
const implementation = implement(contract);
const router = assemblePluginContractRouter(implementation, {
  ...contractMount,
  handlers: { list: implementation.list.handler(() => ({ success: true })) },
});

const service = createPluginService(router, {
  name: 'reports',
  auth: {
    authn: {
      authenticator: createAuthServiceAuthenticator({ serviceName: 'auth', timeoutMs: 10_000 }),
    },
    authz: { authorizer: createContractAuthorizer(mountPluginContract(contract, contractMount)) },
  },
});
```

The contract must declare the required access metadata, and the plugin must declare its auth service
dependency. The builder resolves procedure policy across REST and RPC; do not infer a procedure's
required scope from the transport's HTTP method.

`contractMount` is the same `{ version, namespace }` value used to assemble the router.
`mountPluginContract` prefixes REST paths and nests RPC keys without changing the source contract,
its access metadata, or its errors. Passing the flat contract to the authorizer would deny mounted
requests because their paths differ. The generator exports one mount constant in `handlers.ts` and
shares it with the authorizer; preserve that single authority when adapting the scaffold.

For a deliberately public service, record the reason instead:

```ts
import { createPluginService } from '@netscript/plugin/service';

const service = createPluginService({}, {
  name: 'public-health',
  auth: { public: true, reason: 'Public health service without protected operations' },
});
```

Never combine public and guarded fields. Public reasons must be nonblank. Options pass through
unchanged: a custom nonempty `allowAnonymous` list replaces the native default. The builder's
built-in health routes remain public because they are registered before auth middleware; raw routes
are installed after it and follow the configured guards.

The workers, sagas, triggers and streams APIs resolve their policy with `resolvePluginApiAuth()`.
When the project enables the auth plugin, they require an active session or an internal credential
for that API unless `ApiPublicReason` in `appsettings.json` explicitly opens a plugin API, while
health routes stay public. Webhook ingress runs before the session guard, so each trigger's
`verifier` is its only check. Use `hmac-sha256` with a secret for any webhook you expose; `memory`
accepts every request. Without the auth plugin those APIs accept anonymous requests. The auth
service guards sign-out and session revocation and leaves its sign-in routes public.
