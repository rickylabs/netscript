# @netscript/cli-e2e

Doctrine archetype: **6 - CLI / Tooling**.

This package owns NetScript CLI capability smoke suites. It is additive to the existing
`@netscript/cli` package and keeps `.llm/tools/e2e/scaffold-e2e-test.ts` as an independent
behavioral baseline while the product-grade suite matures.

## Quick Start

```bash
deno task e2e:cli suites
deno task e2e:cli
deno task e2e:cli run scaffold.service --format pretty
deno task e2e:cli run scaffold.plugins --format pretty
deno task e2e:cli run scaffold.runtime --cleanup --format pretty
deno task e2e:cli:prod --cleanup --format pretty
```

Programmatic use:

```ts
import { defineCliE2eSuite, SCAFFOLD } from '@netscript/cli-e2e';

const suite = defineCliE2eSuite()
  .withId(SCAFFOLD.PLUGIN)
  .withWorkspace((workspace) => workspace.withRepoRoot('.'))
  .withScaffold((scaffold) => scaffold.withOfficialPluginSuite())
  .build();
```

## Command Surface

| Command               | Purpose                                         |
| --------------------- | ----------------------------------------------- |
| _(no subcommand)_     | Run the full merge-readiness suite with cleanup |
| `suites`              | List built-in suites                            |
| `gates <suite>`       | List suite gates                                |
| `run <suite>`         | Run a complete suite                            |
| `gate <suite> <gate>` | Run one gate for debugging                      |

The bare `deno task e2e:cli` command runs `scaffold.runtime` with cleanup enabled. That full
merge-readiness scenario validates generated project scaffolding, official plugin addition, database
workflow, generated type checks, Aspire runtime boot, HTTP behavior checks, OTEL behavior, and
cleanup. The narrower `scaffold.plugins` suite stops after plugin scaffold and host-diagnostic
checks.

### Assistant starter

`scaffold.assistant` creates an assistant and runs setup. With SQLite it tests concurrent writes on
a copy of the seeded database before the app starts. The local test model needs no API key.
The suite follows a live answer across a reload, stops another answer and tries again. It approves
one note, refuses another, runs a planned task and checks for conflicting edits to a note. It also
checks that each person can open only their own chats, notes and tasks.

Set `ASSISTANT_BROWSER=1` to run the Chromium test in the same app, as CI does. It uses the
[same browser setup as the shop](../tests/showcase-ai/browser/README.md). It checks that a draft
survives a failed refresh of the saved answer and that the Stop button recovers from a failed request.

### Analytics starter

`scaffold.analytics` creates an analytics app and runs setup. With SQLite it also tests concurrent
writes on a copy of the seeded database before the app starts. It opens the sample reports, checks
that a person sees only their own workspaces, adds a site, sends events to it as a website does, and
waits until the report counts them.

### Finance starter

`scaffold.finance` creates the finance back office and runs setup. With SQLite it runs
`showcase/database/finance-database_test.ts.template` on a copy of the seeded database (verifying
transactional audit atomicity + rollback, append-only `audit_logs` triggers, `expenses` self-approval
`CHECK` constraint, 4-step Better Auth multi-provider continuity, concurrent CSV import retry
idempotency, and concurrent last-Owner locking). Against the running Aspire app it proves
multi-provider sign-in, invoices, expense approvals, custom roles, CSV import/retry/export, audit
log, and signed local webhook delivery. Set `FINANCE_BROWSER=1` to run the Chromium check across all
eight main screens in light and dark mode at desktop and 390 px widths.

### Shop starter

`scaffold.showcase` follows the documented steps of the `shop` starter in one pass: init, setup,
generated workspace check, Fresh production build, Aspire startup, seeded catalogue, fulfilment and
webhook actions, saved shipping state, saga timestamps and rendered stream activity. It also checks
the no-key Assistant page and anonymous denial on the private transcript prefix. The existing SQLite
CI job runs it after `scaffold.runtime.sqlite`, with its report in the same uploaded artifact.

```sh
deno task e2e:cli run scaffold.showcase --name my-shop --smoke-root .llm/tmp/showcase-gate --cleanup --format pretty
deno run -A packages/cli/e2e/src/adapters/showcase/packed-build.ts . .llm/tmp/showcase-gate/my-shop .llm/tmp/showcase-packed
```

The second command uses native Deno package tarballs, copies only the app-owned consumer files,
maps compiled JS/data exports and exact published plugin identities, and runs the unchanged
generated closure guard and production build. It rejects first-party import aliases that escape
the packed/published graph. Packed `package.json` identity/exports are projected into Deno metadata;
no source vendors or source-root marker are copied. Use a fresh output directory for each run.
This build proof complements the live recipe; it does not replace `scaffold.runtime`.

### Browser prerequisite for `scaffold.runtime`

The `behavior.app-reference` gate renders every canonical reference state in a real headless
Chromium browser at desktop and mobile viewports. It is fail-closed: a missing browser is a failed
prerequisite, never a skipped or passing browser verdict.

Automatic executable discovery supports Google Chrome or Chromium on Linux; Windows Chrome or Edge
in a native checkout and through WSL interop; and Chrome, Edge, or Chromium in their standard macOS
`/Applications` locations. Install one of those browsers before running `scaffold.runtime`.
Non-standard installation paths are intentionally not guessed; add an explicit supported candidate
with a focused probe test instead of treating a browserless run as evidence.

## Native desktop deployment

`deploy.desktop-native` packages the checked-in thin-client fixture through
`netscript deploy desktop package`, installs the generated Debian package with a real `dpkg`
transaction in a suite-owned alternate root, and launches the installed native runtime against
suite-owned remote-service and ephemeral-CA HTTPS release servers. The Linux leg is fail-closed:
update apply and failed-launch rollback must both complete for a `PASS` report.

Linux prerequisites are `dpkg`, `openssl`, `bsdiff`, and the native desktop GTK/WebKit libraries.
Run the exact one-pass gate from a native Linux filesystem (WSL paths under `/home`, never
`/mnt/c`):

```bash
deno task e2e:cli run deploy.desktop-native --cleanup --format pretty
```

The structured native report is written to `.llm/tmp/desktop-native-e2e/evidence.json`. A
host-inapplicable gate is `NOT_RUN`, not a pass. The current WSL execution reached the signed
manifest through ephemeral-CA TLS but failed in the packaged runtime because
`op_desktop_verify_ed25519` was unavailable; that recorded `FAIL` is the Linux verdict until the
consumed runtime/SDK seam is reconciled and the complete gate reruns green.

Owner-hosted Windows invocation (from an elevated Developer PowerShell in a native Windows clone):

```powershell
deno task e2e:cli run deploy.desktop-native --cleanup --format pretty
```

The Windows MSI/manual-update leg remains `NOT_RUN` until that owner-hosted command produces its
report. On macOS, use the same command from a native checkout with Xcode command-line tools and
`hdiutil`; the DMG leg is best effort and likewise remains `NOT_RUN` without a host report. Never
translate either unavailable host into a green checkbox.

`deno task e2e:cli:prod` runs the same `scaffold.runtime` suite in prod-local mode: the CLI
entrypoint is the local public binary (`packages/cli/bin/netscript.ts`), while generated workspaces
resolve `@netscript/*` dependencies from JSR via `--source jsr`. This mode requires no JSR publish
and no CLI install; it validates the branch's public CLI flow against already-published package
versions. Public plugin dispatch uses Deno's `x` subcommand, with permissions before the JSR
specifier. Published `jsr:@netscript/*` invocations also pass `--minimum-dependency-age=0`: release
E2E deliberately tests lockstep artifacts published seconds earlier, so Deno's default supply-chain
minimum-age window must not delay the production verdict by roughly 24 hours.

Version pinning. The generated project pins `jsr:@netscript/*@<CLI deno.json version>`. The suite is
green only when that version is already published on JSR. On `main`/alpha.4 -> published -> green.
On a version-bump branch (e.g. alpha.5 before publish) -> expected-pending until publish. Follow-up
idea: a `--package-version` override on the public `init` to target an explicit published version
(out of scope here).

#124 blind spot. Prod-local runs the public bin from LOCAL source (`file://`), so it does NOT
exercise the `https://` asset-read path and CANNOT catch the CLI-self-asset class (#124). That
remains covered exclusively by the published-CLI smoke (`e2e-cli-prod.yml`).

`gate <suite> <gate>` is a narrow debugging command. It does not automatically run prerequisite
gates, so dependent gates such as `database.init`, `database.generate`, runtime waits, and behavior
checks require an existing generated project via matching `--smoke-root` and `--name` options. CI
and requested PR checks should use
`deno task e2e:cli run scaffold.runtime --cleanup --format pretty` instead of invoking
`database.init` directly.

## Built-in Suites

| Suite                     | Coverage                                                   |
| ------------------------- | ---------------------------------------------------------- |
| `scaffold.service`        | init, generated service discovery, typecheck               |
| `scaffold.contracts`      | init, generated contract discovery, typecheck              |
| `scaffold.infrastructure` | init, database init/generate/seed, typecheck               |
| `scaffold.plugins`        | init, official plugins, registry generation, plugin doctor |
| `scaffold.runtime`        | full scaffold runtime behavior path                        |
| `scaffold.runtime.sqlite` | reduced-container sqlite runtime tier                      |
| `quickstart.walk`         | docs-site Quickstart flow against the published CLI        |
| `readme.quickstart`       | root README commands verbatim, once each, with receipts    |

### Structured Aspire evidence gates

Both `scaffold.runtime` and `scaffold.runtime.sqlite` include critical
`behavior.background-children-health` and `behavior.streams-health` gates after resource
convergence. The child probe resolves the declared HTTP endpoints for the exact logical resources
`workers`, `sagas`, and `triggers` through Aspire, then requires `/health` to serve HTTP 200 with
`state: ready`, `registryReady: true`, and `dependencyReady: true`. Streams must serve HTTP 200 with
`{ "ready": true }` at its resolved `/health/ready` endpoint. API health cannot substitute for child
health; prefix siblings such as `workers-api` or `postgres-cli` cannot satisfy a resource lookup. A
served 503, redirect, malformed payload, or false readiness fails immediately.

`tests/application/gates/background-children-health_test.ts` uses real loopback HTTP listeners and
the shared child-health monitor/response to prove each crash-looping child fails the critical gate.
`background-health-coverage_test.ts` checks both runtime tiers and deliberately removes the streams
probe to prove the coverage assertion fails. These focused controls prove the detector; the full
`scaffold.runtime --cleanup` receipt is still required to prove readiness on a clean scaffold,
durable-work behavior, and cleanup together. The probes run under service-owned processes and
require no phone or web session.

| Gate                       | Evidence contract                                                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preflight.aspire`         | `aspire doctor --format Json --non-interactive --nologo`; warnings remain in the child receipt, while `fail` and unknown statuses fail closed                  |
| `runtime.aspire-start`     | bounded `aspire describe --follow --format Json` NDJSON at `.netscript/e2e/aspire-describe.ndjson`; last-seen state and non-empty health reports must converge |
| `runtime.resource-command` | typed `<db>-cli` migration plus background-child restarts, followed by describe convergence; absent start evidence is an explicit skip receipt                 |
| `cleanup.aspire-stop`      | exact-AppHost graceful stop, cleanup-only force stop, then a Docker probe that fails on mount or DCP evidence path-contained by the generated project root     |

Durable receipts are written beneath `.llm/tmp/gate-receipts/<suite>/`. The runtime suites retain
both the receipt envelope and the doctor, start, resource-command, cleanup, and Docker-probe child
evidence.

`ASPIRE_CLI_START_TIMEOUT` is one budget for the whole describe-follow convergence, not a
per-resource allowance. It defaults to 300 seconds. The lease-backed Phase-B MSSQL tier sets it to
600 seconds because that tier converges more slowly.

The live Phase-A cleanup probe deliberately records `processes: []`; its process-name, argv, and
`ASPIRE_DCP_APPHOST_PATH` rules are fixture-proven only until Phase B captures live process
evidence. Likewise, a container with only Aspire's creator-process label remains unproven without
S7's stable PID/start-time registry identity.

## Required Permissions

The CLI entrypoint is intended to run with `--allow-all` because smoke tests create files, spawn
`deno`, `aspire`, and `docker`, and call local HTTP endpoints. Narrower permissions for the current
implementation are:

- `--allow-read`
- `--allow-write`
- `--allow-run`
- `--allow-env`
- `--allow-net`
- `--allow-sys`

## Docker Cleanup

After the run completes, the suite gracefully stops the exact generated AppHost and, only when
`--cleanup` is enabled, follows with `aspire stop --force --apphost <exact>`. It then records a
Docker probe and fails if Aspire mount-label or `ASPIRE_DCP_APPHOST_PATH` evidence resolves beneath
the generated project root, including `.data/<resource>` bind mounts. Absolute evidence beneath a
different root is foreign; evidence without an ownership path is unproven. Both are recorded and
left untouched. This mirrors S7's containment/env/argv rules pending S7's merge, but Phase A does
not claim S7's live process probe or creator-PID registry.
