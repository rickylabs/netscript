# RFC 0017 S4a · Fresh compatibility before cutover · #2809, #2803

Local branch `feat/fresh3-s4a-local` starts at the preserved
[managed exports tip](../2026-12-16-fresh3-s3d-browser-exports/worklog.md)
`01e62664146a12650c1020267650ccc48fb73563`. S4a is partial. The repository browser
gate is red. [Drift and browser controls](./drift.md) explain the unresolved dependency.

## Local changes in order

| Step | Single-parent commit | Scope |
| --- | --- | --- |
| 1 | `e231e2b51f9212ce4f137438fc1814dc441b95b8` | Native props, abort handling, route discovery and Vite watchers, regression tests |
| 1fix | `0eff8e5714b9f76203dfff09c3880e907f86db73` | Frozen simulated-browser peers, rendering sentinel, Vite documentation and regenerated MCP corpus |
| 2 | `dbaac9744dd41175aa5da803f5f934b542cbd038` | Compatibility imports, server factory, application and graph tests, regenerated MCP corpus |

Verified each parent, clean working tree and `git diff --check`. Review 1 and 1fix
together (16 paths), then 2 (24 paths, 26 with these records). Two paths recur in
both steps. The final diff contains 38 implementation and generated paths plus these
two records. No CLI, catalog, package manifests, tracked locks, browser fixtures or
runners changed. Full CLI runtime, Docker, host and release actions were outside scope.

## What changed and how it was tested

- Link props use native anchor attributes with the 15 RFC roles. The exact set is
  checked in both directions. The JSX test forwards `href`, role, target, download
  and explicit client navigation. Navigation still defaults to enabled.
- Common control props no longer claim `type`, `list` or `role`. Const generics on
  the interface, descriptor and merge helper keep the caller's literals. The empty
  default has no keys. JSX checks cover plain and overridden input, select and
  textarea. A numeric type fails the native input assignment predicate. Required,
  default value, field path and composed accessible descriptions survive the merge.
- Request cancellation now closes the consumer and cancels through the reader that
  owns the source lock. Pulls are demand driven. EOF, source failure, request abort
  and consumer cancellation detach the listener and release the lock. The built-in
  Suspense renderer receives its own abort signal. A rejected abort cleanup reaches
  `onError`. On the prior implementation the two immediate cases passed but a pending
  body read triggered `TypeError: Cannot cancel a locked ReadableStream` out of band.
  The seven stream cases now pass on both graphs, including actual Suspense.
- The old route implementation passed its 11 cases and failed the added one. The
  new test covers top-level and nested `.output` and `_fresh`, sidecar events, disk
  binding and the positive sibling `.output-preview`. The Vite hook ignores
  `**/.output/**` and preserves disabled watching.
- The server entry re-exports the exact runtime `createDefine`. A request through
  runtime middleware checks state and typed handlers. A second request uses the
  existing Fresh 2 application, with a separate check for a supplied app mounted at
  `/admin`. The focused server, invalidation and Query run passed 23 cases.
- Unique Query module specifiers went from 117 to 118. The only addition is
  `src/internal/fresh-compat.ts`. The test still inspects unlocked resolution for
  `node:` and now also rejects the Fresh 2 App or Fresh 3 runtime graph. The server
  graph went from 257 to 277 unique specifiers and includes the runtime root.

## Focused Preact matrix

Deno 2.9.8, TypeScript 6.0.3. Ran strict `deno check --unstable-kv`, `deno info --json`
and `deno test --unstable-kv --allow-read --allow-env` with separate configs, maps
and scratch locks. The checked files were `navigation/link.tsx`, `navigation/link_test.tsx`,
`form/control-props-element-assignability_test.tsx` and `form/field-descriptors/descriptor.ts`
under their respective application directories. Also checked and ran
`src/runtime/server/stream_test.ts` with the renderer stream subpath.

| Mapped Preact | Original native errors | Final native errors | Link and control tests | Stream tests |
| --- | --- | --- | --- | --- |
| 10.29.8 | 0 | 0 | 4 passed | 7 passed |
| 11.2.0 | 1 TS2694, 3 TS2322 | 0 | 4 passed | 7 passed |

The isolated compiler used Fresh's compiler options with `strict` enabled. Maps
resolved root and member imports, workspace exports to source URLs, catalog entries
from the root, `fresh/runtime`, `@orpc/contract` and exact Preact (including hooks,
compat, compat/server and both JSX runtime subpaths). The stream probe additionally
mapped `preact-render-to-string/stream` at the member's renderer range. Regenerated
only scratch lock copies, then ran cached-only and frozen. Inspected resolved
modules directly. Both graphs loaded renderer 6.8.3 with the matching Preact peer. This verifies
the focused native and streaming code. The primary Fresh member still uses Preact 10.

## Gates and retained failures

The first member test ran 378 passing cases and failed one simulated browser cache
case. The corrected run passed 379 with six steps. The final member passed 381 with
six steps. Step 1 formatting flagged the Vite README. The initial corpus check caught
the changed types. Refreshed it after each surface change. The final check reported
47 packages, 396 subpaths, 11,753 symbols and digest
`b6a9e6626952891817eda445f3abbf057c1965278f7719d473d39dce34692d40`.
The quality gate included dependency validation and emitted existing warnings.
The member publish dry run completed. Neither browser run passed.

Local raw receipts are under `.llm/tmp/gate-receipts/fresh3-s4a-<step>-<9-char-head>/`.
For each of the 17 invocations, recomputed SHA-256 of the gate contract's
`canonicalRequest`, compared requested and actual Git HEAD with the commit above,
checked the invocation ID, cwd, exit code and outcome, and rejected duplicate hashes.
The command column makes the member cwd explicit. Per-run probes and logs are under
`.llm/tmp/fresh3-s4a/`.

| Step | Command | Result | Receipt request hash |
| --- | --- | --- | --- |
| 1 | `deno task --cwd packages/fresh check` | PASS | `eda713f7257dcb33a1dc1837dd87182e2d3061331a0ecce3845916aa651f6ed9` |
| 1 | `deno task --cwd packages/fresh lint` | PASS | `9a4255fdec52a08fef077940ec5404affe0d6aa33ca34f685c6124732452d5fa` |
| 1 | `deno task --cwd packages/fresh fmt:check` | FAIL | `5804c4d70a4242637aa2f4f996990e50e70b63275683853af2dc3937abc8e258` |
| 1 | `deno task --cwd packages/fresh test` | FAIL | `481039cbaf1aabe4749c60c695974cce5715fbb9a6fcf036a023236de720de7e` |
| 1 | `deno task --cwd packages/fresh test:browser` | FAIL | `7ac9c640d918ce2d5969099cef6da5a5fe2e11fad0c5f964ca0bf43ed65424c9` |
| 1 | `deno task check:mcp-export-corpus` | FAIL | `14ca270b27dcdc499e15ac1c3c3e9c325d10059d21f7a5e6cf0f53f62050ec5a` |
| 1fix | `deno task --cwd packages/fresh fmt:check` | PASS | `22fbcf676c2acbf4e14ae0c19682f953691ffd1bb2615547b883fa01634551a4` |
| 1fix | `deno task --cwd packages/fresh test` | PASS | `09c863b96dfc0661b53abd2215c45d315557fea036602f71eeea80299756a59c` |
| 1fix | `deno task check:mcp-export-corpus` | PASS | `2eeb9def1cecf68b0776642fe4bb91b3b0e2894f669ff66dac11a6c32eaa348a` |
| 2 | `deno task --cwd packages/fresh check` | PASS | `0546d8a849369e9a5442d0cca7a79760ad1bf978be3b36ee673fa8db4dbb42f3` |
| 2 | `deno task --cwd packages/fresh lint` | PASS | `cf4e8c5338f6d759bbb5af4559d8cdeb229605d0d4d55e09f678ebbb603b069f` |
| 2 | `deno task --cwd packages/fresh fmt:check` | PASS | `a3ea982a5fc77a802e00aced488dad3713cc4a0093c7dd0ab712cadfc4402c0f` |
| 2 | `deno task --cwd packages/fresh test` | PASS | `2b176771042f2b63568babddffeab2b4bf35a1b704f1633a7b050ef4adaa52b5` |
| 2 | `deno task --cwd packages/fresh test:browser` | FAIL | `d74b3e421c40eb0fdf25521e4bcc564d6f0788e6157a4cd2ed8e54004a5622fb` |
| 2 | `deno task check:mcp-export-corpus` | PASS | `68388dbd0c4a7e1855270f1fe65a999cb69dc0b4d4295da46c5f7e75e807db53` |
| 2 | `deno task --cwd packages/fresh publish:dry-run` | PASS | `dee032dd59b7722cc474d376350cee87f3ae4f53d1233e36f70bedb94833cff3` |
| 2 | `deno task quality:gate` | PASS | `eac4898726a3b42ff1d98dfd6cb11e98e6410099e223601112098cf3a27fd57b` |

## Rollback and integration

Revert 2 first to restore direct Fresh 2 imports and the previous MCP surface.
Revert 1fix and 1 together to restore the prior descriptors, links, stream behavior,
route handling and original corpus. Rerun member checks and corpus verification.
There is no persisted state migration. The local branch preserves all earlier tips.
Keep S4b fixture consolidation, S4c registry and atomic catalog work, S4d navigation
and subsequent host work separately reviewable. No remote action or readiness verdict.
