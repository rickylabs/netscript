# RFC 0017 S4c-3 · Retire the upstream initializer and complete catalog adoption

Local implementation for #2809 under #2803. See [gate evidence](./gates.md)
for commands, results, controls and evidence boundaries.

## Integration point

The existing checkout was clean at `b1318883dd41293a2eb92ffbb6cd220cc4cd1652`
on `feat/fresh3-s4c-2-frozen-local`. That tip and all prior branches remain.
Created `feat/fresh3-s4c3-local` directly at the requested
`2023088d6a841256fe6bb6d0840791192ea8baee`. Its parent is
`614601b47743fe0a6832449e4e4fb7d31ee97790`, built on
`58a485e18a5f56cf8465bc614b482b806b17aac1`. The automatic merge tree for
`58a485e18` and `b1318883d` was `fdc7b743ec87b5eb4e2013d717aa895762969952`.
The integration base differs from it only in the clean-clone README lock
(+83, −1,169). The coordinator integrated the earlier work as a single-parent
commit, so use the tree comparison when checking provenance.

Implementation `148d4f3ab1966bc5b8bc35bd9d80f3c8ddd031c8` has exactly
that base as parent. Tree `0a2ecb6acaea57977a9eca9d515c7b0df3d215e0`,
`git diff --binary 2023088d6 148d4f3ab` SHA-256
`0f56ac27d2171066431d09388c81e5be70b71f5a9417902c49b00fea2cde7a76`.
27 implementation paths, 131 insertions and 364 deletions. The separate
correction below is also required. The evidence-only
commit adds this run's worklog and gate ledger.

## Decisions and drift

- NetScript writes the Vite 8 app directly, including replacement of the
  root writer's member placeholder. Removed the unused plugin constant,
  subprocess, demo normalization and optional bare `fresh` import from the
  guarded-service probe. The owned runtime lookup still fails closed.
  A real disk test exercises non-CI, non-dry-run generation with external
  commands forbidden and recorded. It checks tracking, package identity,
  build/start tasks, dependency versions and the absence of upstream demo
  files. Restoring the old writer, adapter and matching catalog to scratch
  reproduced a swallowed attempt to run `deno run -Ar jsr:@fresh/init`.
- `ui:add` defaults to the scaffold catalog's Preact import even for a
  registry item without dependencies. The merge preserves an app's existing
  explicit mapping. The AI plugin defaults, copied UI contracts and SSR
  tools use ^11.2.0. Historical v1 registry bytes, synthetic version
  conflict tests and existing app override controls remain in place.
- The resource consumer imports top-level Preact attributes. Ordinary
  `Omit` collapsed the native input union and produced TS2322 on the input
  spread. Distributing the omission over each union member preserves the
  discriminant. The notice div accepts only status or alert. All generated
  route, partial, form, event, SSR and exact content assertions remain.
- Runtime catalog ownership now includes Vite, Preact and its optional SSR
  peer. Removed redundant Preact subpath overrides so Deno can expand the npm
  package alias. The renderer side-effect import remains. Only `rou3` stays
  scoped in the docs compiler, once per owner. The docs preview already
  expands the catalog and derives explicit subpaths from copied UI sources.
  Removing the three hardcoded Preact 10 mappings fixes the mixed graph.
- The RFC listed 20 paths. Seven more were necessary on this base. They
  cover the runtime manifest guard, the isolated producer's catalog
  entries, two frozen consumer locks, the non-CI app writer regression,
  live snippet expectations and the registry version-rewrite test.
  Both stable and canary test cases read the real registry and asserted an
  obsolete npm range. Changed only that assertion. No version or release
  implementation changed.
- The retired test still has a historical timing weight in the CI shard
  manifest. Runtime assignment uses discovered modules. Its exact-coverage
  test passed. Leave timing updates to the next measurement. CI is unchanged.

## Isolated producer correction

Apply `e31813cacd53df0ae3875bde0cc33544b8fb6155` after the implementation.
It touches only the producer-consumer type fixture and the runtime's test for isolated
catalogs. No shipped source, template, lock, or CLI/UI test input changed.
The combined change remains 27 paths before evidence (+155, −373).
The correction's tree is `22aedc63f6df83f470ea91aea28a5c9fc7f94788`.
The combined `git diff --binary 2023088d6 e31813cac` SHA-256 is
`6b349e70f4c53e948e4d7e092b6bc2a99b5e5a14824a21dee6a4b61bf5f17b31`.

The manifest test initially checked just the runtime's three new entries.
The producer's own Deno check failed because the resolver also follows
Fresh and Fresh UI workspace catalog imports. In scratch I converted the
producer's relative source aliases to their original file URLs. Each
new error named a single absent dependency. Adding just that dependency
from the root catalog produced the following sequence.

| Attempt | Absent entry |
| --- | --- |
| 0 | `@modelcontextprotocol/ext-apps` |
| 1 | `@preact/signals` |
| 2 | `@durable-streams/state` |
| 3 | `@durable-streams/client` |
| 4 | `@tanstack/preact-query` |
| 5 | `@tanstack/query-core` |
| 6 | `@tanstack/react-db` |
| 7 | Passed |

The corrected fixture retains its original relative paths and direct npm
imports. The guard now requires the complete set of catalog keys used by
the three Fresh manifests in all three fixtures. Both local stream type
fixtures must match every corresponding root range. Expo retains all
earlier exact runtime assertions and checks the presence of the remaining
app entries. An initial broader equality assertion found that Expo's own
Zod range is ^4.4.3 from `987c328c4` (#2244), independent of the workspace's
^4.6.7. Kept that app range and the historical root edge intact. Replaying
the final guard with the first implementation's producer config caught
`@durable-streams/state`. Both isolated type fixtures passed directly on
the correction. The workspace check alone did not cover this failure.

## Frozen consumers

`deno task deps:check:reference-locks` first rejected Expo. A separate
desktop probe failed on the same three obsolete overrides. Refreshed Expo
with `deno install --lock=deno.lock --frozen=false --entrypoint stream-react.fixture.ts`
from `resources/examples/expo-streams` and desktop with
`deno task deps:refresh:desktop-lock`. Both generated workspace records for
`jsr:@netscript/fresh-runtime@0.0.11` now list only `npm:rou3@1`. No
resolved version changed. The root, private UI and clean-clone README locks
passed unchanged. Retained historical `npm:zod@^4.6.5` → `4.6.7` in the
root lock. No cache purge, unlock of a required check or pin change to
the workspace catalog.

| Consumer | SHA-256 before | SHA-256 after |
| --- | --- | --- |
| `deno.lock` | `8e493c5ce4eddb54533b6f2b6cab48c12a96b7e1f5ddb74471b455b97a4f798f` | Same |
| `packages/fresh-ui/deno.lock` | `e6776ec76b9d2869b4682f1421778dd7c8c446736b8bca5716f18cf68d49be8f` | Same |
| `packages/cli/e2e/fixtures/desktop-native/deno.lock` | `86cf6a66d4fbef3b8f8fc9b12ef466d62891b28a9f5ce8dd52cbe5361ecf86de` | `58a16249d2dffe1af12d21e8ab043a4988aea538543fa58a577599473ddee182` |
| `packages/cli/e2e/fixtures/clean-clone-readme/deno.lock` | `7630d3629eea30f57245de53497cbde4ab7514d7cf44b02d279ae0f34f51a6c6` | Same |
| `resources/examples/expo-streams/deno.lock` | `ccf6dc32944469b6e0aada72154ea1b844d703ba284432f23bb35c93708c26dd` | `b356d539f77f057924f43c55464739eb0fb4cccc035962476f5f4c5afe56794a` |

Root and private UI resolve Preact 11.2.0 and renderer 6.8.3. The
independent README lock resolves 11.3.0 and 6.8.4. All three use Vite
8.4.1. Keep the README fixture's own frozen context when integrating.

## Integration and rollback

Coordinate CLI catalog and writer changes, generated carriers and the
desktop and Expo references with any parallel CLI work. Verify frozen
consumers again on the combined tree. Keep the S3d compatibility harness
and member task until S4d. The public navigation coordinator, public docs
and subsequent slices remain with the integration owner. No remote writes,
publication, Docker, live CLI runtime E2E, CI or protection changes.

Revert the fixture correction and implementation together or return
to the exact integration base. Unwind dependent work first if necessary.
Restore the adapter, CLI, catalog consumers, generator and two corresponding
lock records together. Regenerate any new scaffold used for verification
and rerun the four frozen reference checks. Preserve run evidence.

## Implementation paths

```text
.llm/tools/deps/bump-version-registry_test.ts
.llm/tools/docs/snippet-compiler_test.ts
.llm/tools/docs/snippet-workspace.ts
packages/cli/e2e/fixtures/desktop-native/deno.lock
packages/cli/e2e/src/application/gates/scaffold/probe-generated-guarded-service.ts
packages/cli/src/kernel/adapters/scaffold/fresh-adapter.ts
packages/cli/src/kernel/adapters/scaffold/tests/fresh-adapter_test.ts
packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts
packages/cli/src/kernel/application/scaffold/writers/write-init.ts
packages/cli/src/kernel/application/ui/registry-deno-json.ts
packages/cli/src/kernel/application/ui/registry-deno-json_test.ts
packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog.ts
packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog_test.ts
packages/cli/tests/fresh-runtime-scaffold_test.ts
packages/fresh-runtime/deno.json
packages/fresh-runtime/tests/doctrine-shape_test.ts
packages/fresh-ui/tests/contracts/utility-prose.ts
packages/fresh-ui/tests/registry/gaps-install.test.ts
packages/fresh-ui/tests/registry/secret-kv-chips-lock.test.ts
packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json
plugins/ai/src/adapter/plugin.ts
plugins/ai/src/adapter/resources/resources.test.ts
resources/examples/expo-streams/deno.lock
tools/docs-site/fresh-ui/generate.ts
tools/fresh-ui-browser/gap.deno.json
tools/fresh-ui-browser/render-variant-cases.mjs
tools/fresh-ui-browser/variant-parity.imports.json
```
