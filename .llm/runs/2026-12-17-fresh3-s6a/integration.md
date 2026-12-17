# RFC 0017 · S6a integration on protected next

This record extends [the builder worklog](worklog.md) and [the original gate ledger](gates.md).
The integration includes the rest of S4, S5 and S6a on `922f679c2`. See the adjacent
[S4d](../2026-12-17-fresh3-s4d-resolvers/acceptance.md) and
[S5](../2026-12-17-fresh3-s5/review-corrections.md) records for their respective review boundaries.

## Provenance

- The five initial S6a commits through `d1c4b4c43` started on `636e7c5b3`. Replaying them on
  `2f68c7365` retained service isolation, request tracing and browser corrections. The resulting
  `9c6a8be74` tree equals the clean three-way merge tree `4458f0fdb40751fadaf3493951e57759d1b99e2e`.
- The independent review of `b6f6c9d1b` exposed public app discovery, workdir ownership and
  runtime isolation failures. By `b179b0ab7` the recheck confirmed the seven original findings
  resolved. It also identified stale Aspire inventory and six prohibited inline imports in the
  S5 fixture. These red results are included in [the integration gate ledger](integration-gates.tsv).
- The complete builder implementation is `a79f71c02`. Against its clean merge with S5,
  `b179b0ab7` has 11 additional paths covering Aspire inventory, SDK, telemetry, database diagnostics
  and Vite file watching. `6b0964b7e` carries the builder's two evidence files from `0a22b7c1c`.
  The five maintained locks have the same bytes as S5. The S4 cutover changed those locks and
  removed the approved, isolated Preact compatibility lock.
- The integration used Deno 2.9.8, Node 24.20.0 and Aspire 17.0.0. Browser tests used Chrome for
  Testing with a process-local library path. A separate temporary root without ancestor manifests
  or node_modules prevented host dependency discovery.

## Additional corrections and controls

- `b6f6c9d1b` and `653eeae9a` keep SDK discovery and telemetry from falling back to the Deno
  process shim. Deleting Deno before first access to the lazy process property exposed a separate
  failure. Cold Deno, Node and browser-like window controls cover the corrected paths. The SDK
  passed 233 tests and 101 steps. The telemetry member's existing signal test needs to launch
  Deno, so `c43328e4e` grants only that executable. All 81 telemetry tests passed.
- `e7cc7b42c` keeps database startup diagnostics available on Node. Direct probes covered SQLite,
  a reachable TCP endpoint, a refusal and connection cleanup.
- Two Fresh browser runs failed during overlapping consumer installs. Vite observed updates inside
  Deno's shared npm cache, reloaded the server and registered Signals hooks twice. The concurrent
  install control reproduced HTTP 500 and a cycle error. `a66a2ca05` ignores the actual Deno cache
  in development, preserves existing exclusions and disabled watchers, and leaves app files live.
  The same overlapping install and a subsequent real edit returned updated HTTP 200 responses.
- `101b4b9ce` regenerated the maintained Aspire inventory for the public deploy test. Both scan
  phases and all 32 scanner tests passed. `63c24294e` shares the test dependencies between the
  direct and compiled service fixtures and uses the existing server dependency. Lint then passed
  all 3,699 selected files. The next gate exposed the fixture's separate formatting defaults.
- The original runtime attempt at `2c0c03083` used a remote Docker endpoint whose published ports
  were unavailable to local Aspire. A local Unix socket allowed the documented project workflow to
  complete. At `b179b0ab7` the suite passed 23 steps including cleanup and failed the design gate.
  After plugin installation, the new imports in the generated tree were missing from its earlier
  lock. Following the generated README install restored the frozen production build. The next
  negative control exposed a stale match against the whole route ignore expression.
- `b260e5e7c` reconciles the generated workspace from its existing lock once. It then freezes
  the clean, deliberately contaminated and restored builds, comparing the lock after each one.
  Only the design group is removed for the control, keeping helper file exclusions. The actual
  generated project rejected the planted route and passed both clean builds, lint and formatting.
  Frozen mutation and missing-lock rejection remained in place. All 21 focused probes passed.

- `07b294dfe` aligns the isolated fixture with the root formatter. The root CI task then ran
  cleanly, including the consumer code that the previous fixture-only command missed.
- At `b260e5e7c` the integrated dev server returned HTTP 500. Vite 8 cached its decision to
  externalize `@orpc/client` by bare name when loading the app. The linked SDK lives outside
  the app's dependency tree. Exempting only the client exposed the same issue for its contract
  dependency. `22db832e0` keeps bare imports on the Deno resolver in serve mode, preserving
  the production build rules, explicit externals and built-ins. The expanded regression
  reproduced the error on the earlier resolver. One loaded run exceeded the route deadline.
  The identical case passed solo and passed again in 27 seconds on `22db832e0`.
- At `22db832e0`, Aspire started with the linked SDK and the app and all service probes reached
  readiness. The credential surface check then found Prisma Studio had exited with
  `spawn xdg-open ENOENT`. The headless retry used `BROWSER=none` and the executable
  `xdg-open` 1.2.1 from the already installed `open@11.0.4` package on PATH, following the
  earlier S1a setup. This changed only the runner environment. The suite still verifies the
  Studio process and redaction, and launches its own browser for browser assertions.

### Dev hydration and served island evidence

The headless run on `22db832e0` reached the island gate. All seven client module requests
succeeded, including the route-local `PeopleIsland.tsx`, but the Fresh 2 probe searched only
for a named comment. The generated Fresh 3 page pairs the numbered marker with the entry at
that position in the boot array.

Restarting the same generated AppHost also exposed a browser failure independent of the
marker parser. The server rendered the query result. Both the hydration and refetch probes
then found an empty Query cache. Chromium reported an exception in the first sidebar island.
Vite served optimized hooks and Signals alongside a direct Preact core, so the hook and the
renderer observed different options objects. The new generated dev case reproduced the same
exception before the correction. It exercises the reviewed lock and the live project exercised
its own resolved Preact 11.3.0.

- `a35b3adda` uses Vite's resolver for Preact core in the dev client, preserving the direct
  fallback, SSR and build resolution. The local generated browser case now exercises a real
  dev server and the production build, checking shared Signals, a click, deferred form submission,
  navigation, browser errors and lock identity. The packed consumer still runs in production.
- `4465cfc84` checks the exact generated module import and alias, the boot array index and call,
  the paired marker around the query result and the served bundle itself. The check inspects the
  serialized script as text without evaluating it. The Fresh 2 checks remain for older projects.
  Both new tests failed before this change. All four tests passed after it, including mismatched
  imports, missing and duplicate markers, wrong index, missing boot call and unrelated modules.
- In the live project, marker 3 mapped to the People component. Chrome hydrated the real
  query cache and invalidation triggered exactly one successful list refetch. The focused
  restart stopped its AppHost. One persisted PostgreSQL container remained, with its mount
  under the generated project's database path. The ownership report and teardown preview
  confirmed ownership before scoped teardown. A second report found zero owned resources.
  The Docker inventory and the project's lock bytes matched the initial snapshots.

### Installed JSR development and repeated components

- The review of `4465cfc84` identified separate Preact instances when the Vite optimizer
  skipped virtual JSR entries, plus a missed marker after devalue reused a component.
  The local report `review-group-4465cfc84.md` has SHA-256
  `1e7e8845ce61b2cc6d963fa865e8f93d59b3da63ec271691580d31c14bfef664`.
- Running the existing packed project in dev first exposed a CommonJS startup error.
  Anchoring package metadata lookup on the resolved file fixed that error when the plugin
  itself used an HTTPS URL. The browser next received 404s for its virtual entry modules.
  Client dev now maps root-relative URLs to installed runtime sources and registered
  islands. Vite's scanner skips virtual modules it cannot read from disk.
- Excluding Preact from dependency optimization keeps core, hooks, JSX and compat on one
  ESM instance. A Vite middleware-mode regression resolves late subpaths against virtual
  boot in a cache-only project and checks preservation of consumer exclusions. Both local
  and packed projects exercise the on-disk or virtual boot extension, SSR, hydration, defer
  and navigation with a running dev server and again with production output. The registry
  proxy is offline after installation. The fixture still compares the lock after each stage.
- The repeated-component control failed before the probe counted devalue parameters in
  the boot array. All five probe tests then passed. Matching the People import still requires
  the actual alias and a unique, correctly indexed marker. No page script is evaluated.

## Integrated checks

| Commit | Executed checks | Result |
| --- | --- | --- |
| `b179b0ab7` | Standalone unified Deno, unified Node, split Node and compiled host | 4 passed |
| `b179b0ab7` | Unified service invariance and direct mounts | 6 passed |
| `b179b0ab7` | Focused regression and deploy groups | 184 passed with 314 steps and 27 passed with 43 steps |
| `b179b0ab7` | Runtime tests, runtime Chromium, Fresh Chromium and live Vite reload | 72, 27, 14 and 1 passed |
| `b260e5e7c` | Fresh, telemetry and S5 replay | 390, 81 and 6 passed |
| `b260e5e7c` | Service check, quality gate, all four carriers and release preflight | Passed |
| `b260e5e7c` | Frozen Fresh UI check, lint and tests | 493 files and 1,102 tests passed |
| `b260e5e7c` | Static CLI service, contracts, plugins and clean-clone README | 9, 5 and 18 passed, README check passed |
| `22db832e0` | CI quality, both Aspire phases, repository quality, four carriers and release preflight | Passed, 5,143 files in 43 type-check batches |
| `22db832e0` | Fresh Chromium, runtime Chromium and Vite live reload | 14, 27 and 1 passed |
| `22db832e0` | Runtime check, lint, format, tests and publish dry run | Passed, 72 tests |
| `22db832e0` | CLI member | 2,854 passed, 724 steps, zero failures, three opt-in Garnet tests ignored |
| `4465cfc84` | Fresh, runtime, Fresh Chromium, runtime Chromium and live Vite | 390, 72, 14, 27 and 1 passed |
| `4465cfc84` | CI quality, Aspire, repository quality, four carriers, runtime checks and release preflight | Passed |
| `4465cfc84` | CLI member | 2,856 passed, 724 steps, zero failures, three opt-in Garnet tests ignored |
| `4465cfc84` | Live `scaffold.runtime` | 124 passed, zero failures, zero skips, teardown verified |
| `08014774c` | Fresh, Fresh Chromium, runtime Chromium, live Vite | 390, 14, 27 and 1 passed |
| `08014774c` | CI quality, both Aspire phases, quality gate, four carriers and release preflight | Passed |
| `08014774c` | Runtime check, lint, format and publish dry run | Passed |
| `08014774c` | Runtime tests | 72 passed, one file-length failure |
| `08014774c` | CLI member | 2,857 passed, 724 steps, zero failures, three opt-in Garnet tests ignored |
| `08014774c` | Live `scaffold.runtime` | 124 passed, zero failures, zero skips, teardown verified |
| `8008e28b6` | Runtime check, lint, format, tests and publish dry run | Passed, 73 tests |
| `8008e28b6` | CI quality, both Aspire phases, quality gate, all four carriers and release preflight | Passed |
| `8008e28b6` | Fresh, Fresh Chromium, runtime Chromium and Vite live reload | 390, 14, 27 and 1 passed |
| `8008e28b6` | CLI member | 2,856 passed, 724 steps, one plugin doctor failure, three opt-in Garnet tests ignored |
| `8008e28b6` | Live `scaffold.runtime` | 124 passed, zero failures, zero skips, teardown verified |

The new test registration at `08014774c` brought the router graph suite to 501 lines
by the member's count. Removing one blank line between adjacent test registrations
restored compliance. A first scratch attempt missed the Chromium library wrapper and
could not load libcups. With the wrapper all 73 tests passed in the source archive and
again in the checkout.

The independent recheck at `08014774c` confirmed both previous fixes, the file-length
failure and a gap in Vite's dependency scanner. The local report `review-group-08014774c.md`
has SHA-256 `da02d30a0bcabe6f69d845447da4743853e7b11e8b01da5c405f8a5c57006ec6`.
Adding a direct `IS_BROWSER` import from `@netscript/fresh-runtime/runtime` to the generated
client reproduced an unloadable virtual entry even though hydration still worked. The
test now rejects Vite's scan failure diagnostic and verifies that the browser reads
`IS_BROWSER` as true. At `8008e28b6` the resolver applies one rule for scanned virtual
IDs across direct imports, graph edges, relative imports and registered island URLs.
The scanner can skip virtual sources while retaining physical files and real request IDs.
The same local and packed suites both passed with no scan failure.

The three-file correction was committed in the existing `fix-fresh3-s1a-stream-catalogs`
checkout on a separate local branch to preserve the in-flight `08014774c` runs. The
`8008e28b6` receipts reference this checkout and were collected under the main integration
log directory. There are no CLI source or lock changes in that delta.

## CLI controls and operational evidence

- The `8008e28b6` CLI member run overlapped the Aspire E2E run. The plugin doctor
  contribution test expected only the sample mount in the failure summary. Its real
  `aspire ps` hit the five-second deadline and the summary listed `workspace, sample-dt`.
  The quarantine diagnostic for the unsupported DevTools version was present. Both the
  isolated test (one pass) and the plugin auth, dispatch and doctor group (425 passes,
  11 steps) passed unchanged on that commit. The latter repeated the original temporary
  root and scheduling priority. The entire plugin doctor directory matches the base.
  No timeout, assertion or test selection changed. The full CLI result remains a failed
  run with a successful targeted replay. The prior full run at `08014774c` passed and
  none of the three files changed after that run are in the CLI.

- The checkout run at `b179b0ab7` had 2,851 passes, 3 failures on the remote Docker endpoint
  and 3 ignored. The local daemon replay passed all six affected tests. The final checkout
  used the working Unix socket throughout, Chrome for Testing and Node 24. The local Playwright
  CLI ran with the Chromium process sandbox disabled. Browser iframe restrictions stayed intact.
- An extra run on the `b260e5e7c` archive with the fixture formatting from `07b294dfe`
  reported 2,843 passes, 11 failures and 3 ignored. The archive lived under a mixed-case
  directory on a case-sensitive filesystem. The local installer lowercases its source lookup
  path. The unmodified source root was discoverable, and the normalized one was missing.
  The same auth installation failed in an archive of `922f679c2`. All five affected files
  passed together (15 tests) in a lowercase archive of `07b294dfe`. The source lookup helper
  is unchanged by this PR. This limitation remains for contributors using mixed-case paths.
- The live command was `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` with
  JSON and NDJSON reporting. The [attempt ledger](runtime-attempts.tsv) includes failed runs
  and separate step lists for [the first green run](runtime-4465cfc84.tsv),
  [the packed app correction](runtime-08014774c.tsv) and [the final scanner correction](runtime-8008e28b6.tsv).
  For each
  attempt the coordinator checked the starting and ending Git SHA, paired start and end events,
  step totals, cleanup result and identical Docker inventories. The leak reports included only
  entries of unproven ownership. None of those resources were modified.
- The integration ledger verifies 102 canonical request hashes across both coordinator
  checkouts, including 95 passes and seven failures. It checks the execution SHA, command and
  exit code and rehashes all 178 untruncated output streams. Truncated tails do not provide
  enough bytes to verify a full stream. [Direct log hashes](transcripts.sha256) use
  `previous/` for the `fix-fresh3-s1a-stream-catalogs` checkout and `integration/` for
  `feat-fresh3-nitro`, both relative to `.llm/tmp/fresh3-s6a-integration/`. Raw CLI reports
  and logs stay outside Git.

## Review and boundaries

Independent review passed on the initial grouped implementation range
`922f679c28cbab7a3f162457c2253e93402e1320..22db832e01d61c7a7ba529943b22d67b05c36ef3`.
The review covered 64 commits and 253 files, with no blocking findings. The local report
`review-group-22db832e0.md` has SHA-256
`f8dce223a879b0195f0a8c5eed39b8f5992f5a6eb81978697192941c76b37988`.
The review identified a remaining risk when nested npm importers depend on different versions
of the same library. The existing package lookup order can prefer the app's mapping over
the nested dependency. The reviewed cases passed. The live reload test also remains sensitive
to high concurrent load.

Independent IMPL-EVAL passed on the complete range
`922f679c28cbab7a3f162457c2253e93402e1320..8008e28b67e04e49f0afb5b89e700f7f1c4c76e4`.
The reviewer exercised source and packed JSR formats with and without a local npm tree,
checked direct browser imports and server-only boundaries, verified physical dependency
discovery, and found no remaining blockers. The local report `review-group-8008e28b6.md`
has SHA-256 `f6be7c1a24323bcf91ed41b8cbf092d71e68bd0556ba1e9bc9e656d65214ca03`.
The router graph test is at the 500-line limit. The next expansion needs a separate file.
Windows path separators in virtual scan IDs and more direct non-JavaScript response tests
remain follow-up items. The CLI and live Aspire results in this ledger were collected by
the coordinator. The review covers implementation only.

The standalone Fresh documentation task still reports 50 existing diagnostics. The Deno Deploy
unstable API check covers configuration and the entrypoint and can miss calls in generated
chunks. Custom deployment roots require the matching Nitro marker. The generated browser tests
used a packed JSR proxy. No public registry release, deployment or canary was performed.
The project upgrade command and later RFC slices remain separate.

The Drizzle comparisons at `f9b5cfec0` and `b2deb54de` had no common changed paths and clean merge trees.
Recheck after either branch moves. Keep the cutover together on rollback, including the
reviewed reference locks, CLI templates and generated carriers. Revert the grouped squash
as one change if it has landed on `next`. Hosted checks and review threads remain separate
merge gates.
