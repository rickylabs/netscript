# RFC 0017 S4c-1 · Pre-cutover CLI and generated consumers

Local `feat/fresh3-s4c-1-local`, partial #2809 under #2803. Based directly on
`94dbb4180b2e0ac0b5534d244b3f8fdd4a7c4d4e`. The integrated object contains
patch-equivalent S4b commits.
`git cherry 94dbb4180 a661b090b b37037493` marked all three with a minus sign,
and the Fresh test trees match. The preserved local S4b tip
`a661b090b289758a750fae5fffa3e84e843be45e` is on its original branch. Its
merge base with this integration object is
`fca2efd9483f04d9b1cdae983c8d5a4655191240`.

| Step | SHA | Paths | Work |
| --- | --- | ---: | --- |
| registry | `f1becc0a49b71934d7337a4e4f00cef3aec5b16f` | 19 | App maps, CLI discovery, aliases, copy filters, closure, plugin mutation, staged consumer regression |
| quality | `8d40e92122fbba767d42672f4eb6c41c6477420d` | 2 | Edited-file lint and format corrections, separate from copier behavior |
| consumers | `686295766c4811eb1bbcb342ea3d678ad50de033` | 10 | Guarded-service and app-auth probes, showcase templates, embedded bytes, streams and packed copy |
| verified | `2d10b288b47c918ee6b69b3938746e39ed66fe2e` | 1 | Bind the flattened showcase consumer to the actual generated app toolchain |
| shell | `ae2ec95df9870b2c6e8c428339a317ceb775984c` | 6 | Preserve active host metadata, test both real head collectors, regenerate the embedded template |
| final | `8af6c15362725079e546364533aa55ac20e59e33` | 2 | Isolate the inherited generated UI signature refresh and digest |
| fixtures | `b1f78169f9cd2e7a67ef8a31f11daaa26ee158c0` | 13 | Use source catalogs in the temporary projects that link checkout code |
| member | `d3064d0b3ad80ac56ad299d39cf1895257a620ba` | 1 | Resolve the resource-slice test consumer relative to its module |

The 28 planned paths are present. The consumer regression, two showcase
adapters and two generated MCP carriers bring the implementation inventory
to 33 distinct paths. Fourteen test-only corrections from the first full
member run bring the total to 47, with 43 CLI files, two streams files and
two generated MCP files. The evidence follows separately. The [drift report](./drift.md)
records the initial failures,
rollout constraints and rollback.

## Markdown regression and generated workspace

The coordinator's integrated base log at
`/home/agent/projects/netscript/worktrees/fix-fresh3-s1a-stream-catalogs/.llm/tmp/fresh3-s3-client-fixes/fresh-ui-test.log`
has SHA-256 `008f3bfe8af76065316d56fd8fc850c3913f5432bad01b8a0c6439be680dd0e2`.
It reports 1,101 passes, one failure at `markdown-renderer.test.ts:161` and zero
ignored. The Vite SSR build could not resolve the runtime from the copied
Fresh server module.

At the registry commit, ran the full **unchanged** file from `packages/fresh-ui`
with `deno test --allow-read --allow-write --allow-run --allow-env --lock=deno.lock --frozen --unstable-kv tests/registry/markdown-renderer.test.ts`.
All three passed, including the real CLI init, Markdown installation, generated
island and route type check, production build and emitted `_fresh/server.js`
assertion. The file's Git blob remained
`99993685754628a4490388b2e6a25ac2b854e467`. This test checks a production build.
The separate showcase exercise covers mounted browser behavior. The coordinator owns the full UI rerun.

Inspected the generated project read-only while that test ran. Its workspace
contains `./packages/fresh-runtime`. All three dashboard targets exist and
match the copied package's exact export paths. The copied Fresh server still
re-exports `createDefine` from that package. The generated dashboard maps Fresh
via `^2.3.3`, Preact `^10.29.8` and Vite `7.3.8`. Its private local package
overrides remain unchanged. The runtime package itself retains its Preact
`^11.2.0` and Vite `8.4.1` declarations.

## Resolution proof

The committed `packages/cli/tests/fresh-runtime-scaffold_test.ts` exercises both
the injected public resolver and the kernel map, the separate local maintainer
resolver, generated member and release-age inventories, then loads the three
entry points and the Fresh server export with Deno frozen and cached-only.
The JSR case uses exact generated specifiers staged against matching checkout
members. Both cases assert module URLs, function identity for `createDefine`
and `Head`, and the presence of the Vite plugin factory. The generated verifier
also runs from a standalone workspace with its own exact canary JSR fragment.
These checks make no assumption that the runtime is published.

## Materialized app and staged JSR graph

At the `final` carrier commit, exercised the maintainer CLI in a fresh
temporary parent with `deno run --frozen --cached-only -A packages/cli/bin/netscript-dev.ts init staged-closure --path <parent> --app-name dashboard --db none --no-aspire --editor none --ci --yes --no-git --force`.
It generated 187 files and copied 37 packages. Ran the probes below in
`apps/dashboard`, first with the original local app, then using
`generateAppDenoJson({ projectName: 'staged-closure', appName: 'dashboard', importMode: 'jsr', jsrResolver: new JsrImportResolver() })`
as its complete app config. That emits `jsr:@netscript/fresh-runtime@0.0.11`,
`/runtime` and `/vite` alongside the exact Fresh package. Matching workspace
versions stage the JSR imports, so the resulting URLs point into the copied
packages. Both verifier runs report release 0.0.11 (local). The override-free
public case is separate.

| Probe under the local overrides | Local | Staged JSR |
| --- | --- | --- |
| `deno run --no-lock --cached-only --allow-read .netscript/verify-dependency-closure.ts` | Pass | Pass |
| `deno run --no-lock --cached-only -A probe.ts` with the same four imports, identities and URLs as the committed test | Pass | Pass |
| `deno check --no-lock --cached-only --unstable-kv current.ts main.ts vite.config.ts` importing the root, runtime components and Fresh server from current.ts | Pass | Pass |
| Same check on `probe.ts` including the Vite 8 export | 6 diagnostics | 6 diagnostics |
| Same check on only `export { fresh } from '@netscript/fresh-runtime/vite'` | Same 6 | Same 6 |

The deliberately broader check returned exit 1. The Vite 7 app does not use
the new Vite 8 plugin. Under its private overrides the plugin cannot pass
type checking. Full errors are TS2322 at `src/build/vite-plugin.ts:84:11`
(Rolldown environment options), TS2353 and TS2339 at `147:65,79` and
`167:9,23` (`kind`), and TS2322 at `src/client/islands.ts:24:9`
(Preact 10 ContainerNode requires `contains`). Do not switch only the plugin.
Recheck these exact probes and the cold install when S4c-2 removes the
private overrides. All materialization probes use temporary projects.
The inner no-lock probes exercise the generated consumer in isolation.
No source locks are modified.

## Repository validation

The root check at both the verified and member commits selected 5,120 files across 43 batches
and found zero diagnostics. The check of emitted samples selected 56 samples
from 42 artifact paths. Both attempts to run the member tests via the
gate wrapper ended with shell exit 143 before the 30-minute timeout. The
first ran for around seven minutes at the verified commit, the second
for around 19 minutes at the `final` carrier commit. Each file is still marked
`RUNNING`, without a terminal verdict. Both process trees exited. The
read-only leak checks found only unproven ownership, left untouched.
The Docker daemon was unavailable. No cleanup was applied.

### Frozen focused tests

Ran with Deno 2.9.8, `deno test --unstable-kv --frozen --allow-all` from
the checkout root. The scratch directory and Chrome for Testing 159.0.8154.6
were scoped to child processes. Restored the existing seven-package browser
tool under `tools/fresh-ui-browser` using `npm ci --offline --no-audit --no-fund --ignore-scripts`
with its checked-in lock.

- `packages/cli/e2e/{src,tests}/application/gates/scaffold` passed all 182
  cases and three steps in 5m41s across 45 test modules. This includes a
  native guarded service, both auth installation orders with database and
  memory, an actual sign-in and next guarded read, a deliberately stripped
  Secure cookie, and the production immutable client URL test. Frozen-lock
  failures in the drift controls are expected assertions.
- `packages/cli/tests/showcase-ai/showcase_ai_test.ts`,
  `packages/cli/tests/showcase-ai/browser/showcase_ai_browser.ts` and
  `plugins/streams/src/adapter/resources/resources.test.ts` passed all 10
  outer tests in 25 seconds. The generated showcase checked 16 files,
  linted and formatted 17 and passed all 21 inner tests. The mounted
  browser completed 10 steps with no reported errors and exact-offset
  resume. Two threads, reload, Markdown, live tool output and authentication
  and origin failures were exercised. The showcase suite uses the existing
  test chat provider, with real transport and browser interactions.
- The registry and consumer subset passed 48 cases and 30 steps. From
  `packages/cli` its nine file arguments were
  `src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts`,
  `src/kernel/templates/workspace/dependency-closure-verifier_test.ts`,
  `src/maintainer/adapters/packages-copier_test.ts`,
  `src/kernel/templates/app/generators-config_test.ts`,
  `src/public/adapters/jsr-import-resolver_test.ts`,
  `src/kernel/constants/scaffold/scaffold-workspace-packages_test.ts`,
  `src/kernel/adapters/plugin/workspace-mutator_test.ts`,
  `src/kernel/adapters/scaffold/tests/import-resolver_test.ts` and
  `tests/fresh-runtime-scaffold_test.ts`. The initial subset, before adding
  the title test, passed 47 cases and 30 steps.
- Repeated all three unchanged Markdown tests at the `final` carrier
  commit. The production-build case passed in 41 seconds. The full file
  took 45 seconds.

### Two additional public staging controls

Generated an independent project with `packages/cli/bin/netscript.ts` using
the same init arguments. Its package manifest had no overrides. The public
app's mapping matched the app generator plus the three UI-installed npm
aliases (`highlight.js`, `tailwind-merge` and `clsx`). The first comparison
had omitted those additional aliases. Verified all map keys before staging.

1. **Source members linked into the project.** At `8af6c1536`, copied the
   37 packages with the real maintainer copier into that public project
   and verified its app config and private manifest were unchanged. All
   four entry points resolved to the copied versions, retained function
   identity and passed both execution and the direct type check. The
   current main entry and server consumer passed too. This also reproduces
   the known S1a public-then-local hybrid limit. Checking the app Vite
   config first in a new project or after loading the exports gave TS2769
   at 12:29. The Vite 7 app saw Tailwind with Vite 8.4.1 and Prefresh 2
   with Preact 11.3.0. `deno task build` completed client and SSR under
   **Vite 8.4.1** in that hybrid, so that is a negative control for the
   pre-cutover toolchain. Only a generated local app gets the S1a overrides.
   The product does not create this hybrid in a normal init.
2. **Source members staged outside the project.** At `d3064d0b3`, used
   the same public app with the copied packages in a sibling directory
   without adding them to its workspace. Compared the exact JSR keys with
   the source manifests, then projected those exports and per-member scopes
   into the temporary import maps. Vite config, closure, all four imports,
   identity and production build passed. The dashboard resolved Preact
   10.29.8 and Vite 7.3.8. Both build banners printed Vite 7.3.8 and
   `_fresh/server.js` was present. The staged graph still contains the
   runtime's separate Preact 11 and Prefresh 2 bound to that peer. The raw
   external TSX source probe produced nine TS2875 diagnostics about
   `preact/jsx-runtime`. Expanding the staged Preact subpath maps or adding
   a matching JSX runtime alias at the temporary root did not clear them.
   Retain this result as a staging limit. It is separate from the committed
   local and exact workspace-JSR checks and the unaltered Markdown build.

Neither setup contacted a published runtime or created a registry endpoint.
Keep the real JSR transport and browser acceptance in S4d. No consumer source
or release catalog workaround was added for the controls.

### Member fixture recovery

Ran all 20 files with failures in a separate external temporary project area
with noninteractive output, using `deno test --unstable-kv --frozen --allow-all`
from `packages/cli`. The test inputs were the 14 files changed by the
`fixtures` and `member` commits, plus the two run-tool files, quality runner,
resource help, Fresh dev-banner and webhook-adoption files. Passed 129 cases
and 53 steps in 5m11s on the combined working tree immediately before the
two commits. This included every failure, with no filters. The unchanged
webhook adoption and both listener cases passed again. The captured output
has SHA-256 `4ed1d87dd224d5bb208e46f4fcf5edd96b3a028488ce7aec786cf8d0390ca8bf`.

### Complete CLI member rerun and remaining limits

At `d3064d0b3ad80ac56ad299d39cf1895257a620ba` ran
`deno task --cwd packages/cli test` with noninteractive input and captured
output. The temporary child projects used an external `TMPDIR` on the same
filesystem as the Deno cache. Both CLI member runs set the browser executable
to the local Chrome for Testing headless shell. The complete rerun passed
**2,836 tests and 727 steps**, with zero failures and three ignored tests, in
38m20s across 463 files. The three Garnet persistence tests are opt-in
(`NETSCRIPT_TEST_GARNET_DOCKER`). No Docker backend was started. The emitted
lock-drift messages are deliberate failures exercised by the negative
controls. The direct log SHA-256 is
`369257f20c3ca4cd3d223c7de7b78830b051f3954c3e0d0b4d7f0679aae80d12`.
The direct test command was used after the two interrupted wrapper attempts.
The [receipt ledger](./gates.md) records all 13 passing gates on this
commit and distinguishes direct logs from gate receipts.

As an extra check on the same commit, packed Fresh and the runtime with
`deno pack --allow-dirty --output <archive>` in their member directories,
without a slow-types exemption. The isolated public-project probe outside
the workspace used the real packed JS exports, package identities and
the remaining 35 source packages as local dependencies. Both archives
were produced. All four imports executed and resolved to the packed
`.js` files. The standalone generated closure verifier and Vite 7.3.8
client and SSR build succeeded. The app mapped Preact 10.29.8 and emitted
`_fresh/server.js`.

The JS export projection did not establish TypeScript package readiness.
`deno pack` reported 38 and 23 module-level declaration warnings for Fresh
and its runtime respectively. The check through direct JS export paths
reported TS2558 in `main.ts:16` and `utils.ts:13` for the erased generics
and TS2769 at `vite.config.ts:12` for a widened string-valued `enforce`.
This map looks up the JS files directly, outside native npm conditional
type selection. It cannot stand in for the JSR resolver or the later
publication test. No runtime package or consumer was modified to suppress
these findings.

### Integration

The local Drizzle tip compared was
`f9b5cfec01fa186bc0a4df80daf046c7d81e2a38`, based on
`e39d5eb60b90d7bbd59422ff5204988584f60179`. Comparing the sorted paths
of its 146-file diff with these 47 implementation paths found zero shared
files. Recheck the CLI paths and the generated assets at integration.
The root catalog, all workspace manifests, app toolchain settings,
dependency locks and release files have no diff. See [drift](./drift.md)
for the order of rollback and remaining cutover work.

The following is the complete implementation inventory from
`git diff --name-only 94dbb4180 d3064d0b3`, SHA-256
`c5105ae31342e5a8e57519debfadf6b682671778a9e13c35336696a17f4ad031`.

```text
packages/cli/e2e/src/adapters/showcase/packed-build.ts
packages/cli/e2e/src/application/gates/scaffold/generated-guarded-service_test.ts
packages/cli/e2e/src/application/gates/scaffold/probe-generated-guarded-service.ts
packages/cli/e2e/tests/application/gates/scaffold/generated-browser-auth-policy_test.ts
packages/cli/src/kernel/adapters/config/project-config-loader_test.ts
packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler_test.ts
packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts
packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts
packages/cli/src/kernel/adapters/scaffold/import-resolver.ts
packages/cli/src/kernel/adapters/service/workspace-mutator_test.ts
packages/cli/src/kernel/adapters/showcase/scaffold-showcase.ts
packages/cli/src/kernel/adapters/showcase/showcase-files.ts
packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts
packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts
packages/cli/src/kernel/assets/embedded.generated.ts
packages/cli/src/kernel/assets/showcase/ai/app/NorthwindChat.tsx.template
packages/cli/src/kernel/assets/showcase/ai/app/page.tsx.template
packages/cli/src/kernel/constants/jsr-specifiers.ts
packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts
packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts
packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure.ts
packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts
packages/cli/src/kernel/templates/app/generators-config_test.ts
packages/cli/src/kernel/templates/aspire/generate-apphost-deno-json_test.ts
packages/cli/src/kernel/templates/aspire/helpers/tests/aspire-compat-health-checks_test.ts
packages/cli/src/kernel/templates/aspire/helpers/tests/generated-helpers-compile_test.ts
packages/cli/src/kernel/templates/aspire/helpers/tests/generators-config-infra_test.ts
packages/cli/src/kernel/templates/workspace/aspire-cli-task_test.ts
packages/cli/src/kernel/templates/workspace/dependency-closure-verifier.ts
packages/cli/src/kernel/templates/workspace/dependency-closure-verifier_test.ts
packages/cli/src/maintainer/adapters/local-import-resolver.ts
packages/cli/src/maintainer/adapters/packages-copier.ts
packages/cli/src/maintainer/adapters/packages-copier_test.ts
packages/cli/src/maintainer/adapters/plugin-file-collector.ts
packages/cli/src/public/adapters/jsr-import-resolver.ts
packages/cli/src/public/adapters/jsr-import-resolver_test.ts
packages/cli/src/public/features/generate/aspire/aspire-check-command_test.ts
packages/cli/src/public/features/generate/aspire/aspire-lifecycle-check-command_test.ts
packages/cli/src/public/features/generate/aspire/generate-aspire_test.ts
packages/cli/src/public/features/generate/plugins/installed-runtime-registry-integration_test.ts
packages/cli/src/public/features/plugins/doctor/diagnostics/doctor-plugin-registry-drift_test.ts
packages/cli/tests/fresh-runtime-scaffold_test.ts
packages/cli/tests/showcase-ai/fixture.ts
packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts
packages/mcp/src/publish-assets.generated.ts
plugins/streams/src/adapter/resources/consumer/consumer.stub.ts
plugins/streams/src/adapter/resources/resources.test.ts
```
