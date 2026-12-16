# RFC 0017 · #2806 · F-S1c-4 · installed Fresh runtime

The local branch `fix/fresh3-jsr-consumer-local` starts at
`01e62664146a12650c1020267650ccc48fb73563`. Implementation
`53dbd7bbb09c240c5520b2fd2857c2c1a43cbb86` has that single parent.
The change stays within the archetype 3 Fresh runtime build, its fixture and tests.
No new public entrypoint, root symbol, dependency, workspace lock change or architecture debt.
The router and rendering code remain with the integration owner.

## Reproduction

Deno 2.9.8 loaded `jsr:@netscript/fresh-runtime@0.0.11/vite` from an ephemeral
loopback registry in a separate temporary application. It served a package version
manifest with per-file SHA-256 checksums. The consumer used Deno's managed npm cache.
No registry credentials, workspace link or Vite resolution override were used.

- On the base, both the TypeScript source and unpacked JavaScript served over HTTP
  failed during Vite configuration. The error was `TypeError: The URL must be of scheme file`
  at `frameworkEntry` in `codegen.ts:11`. The package dry run printed
  `warning[unanalyzable-import-meta-resolve]` for `import.meta.resolve(target)`.
- With the entry fix and the base Nitro module served in isolation, the client and SSR
  compiled. The same scheme error then occurred in `vite:compile:before` at
  `nitro-preset.ts:51` when reading the notice.
- The corrected plugin keeps local file IDs. For HTTP(S), the plugin imports the generated
  entrypoints statically and verifies its installed graph with
  `deno install --cached-only --entrypoint --frozen` before querying the same entry
  with `deno info --json --frozen`. The latter command lacks a cached-only option.
  Only source bytes for this exact package URL prefix enter the in-memory map.
  Vite and Nitro receive matching IDs under `.fresh/runtime`. No runtime sources are
  written there. A cold origin failed with zero requests to a listening loopback server.
- Deno can rewrite the literal Preact and rou3 references at publication. The runtime
  resolver receives explicit `npm:` requests from JSR source or the consumer import map.
  Client export selection still runs through Vite. Both the versioned server renderer
  and a local alias targeting the virtual internal server were rejected.
- The notice constant follows the repository's JSR asset policy. The existing packed
  license test still checks all three upstream hashes. Local and registry builds
  compare both outputs with the original Markdown byte-for-byte.

## Repeat the consumer test

Run from the repository root with the workspace npm dependencies cached.

```sh
deno task test --frozen packages/fresh-runtime/tests/rou3-graph_test.ts
```

[The fixture](../../../packages/fresh-runtime/scripts/jsr-fixture.ts) models JSR's npm
rewrites for the TypeScript case. The second case serves the unchanged JavaScript from
`deno pack` and scopes its bare npm imports to the registry URL. Each run asserts requests
for the version metadata and the exported Vite entry. It shuts the registry down before
`deno run --cached-only --frozen -A build.ts` and checks the lock is unchanged. Both cases
rendered the title and counter island, resolved the boot entry and referenced assets,
bundled the browser branch of pkce-challenge, and indexed the public notice.

Separate probes also built direct HTTP TypeScript and a local unpacked file consumer.
The JSR source and packed file outputs each ran on ephemeral loopback ports with
`--unstable-no-legacy-abort`. Both returned HTTP 200 for a page containing `Value 42`
and the boot script and HTTP 200 for `/THIRD_PARTY_NOTICES.txt`. Each notice was 3,471
bytes with SHA-256 `0b59d66944c24ba45bd5c41f70bc325e283d88aa7baf377607ac4d91083de10c`.
All test listeners and standalone hosts stopped.

## Checks on the implementation

| Evidence | Result |
| --- | --- |
| [Runtime test receipt](test.json) | 53 passed, zero failed or ignored, including local Deno and Node presets |
| [Package dry run](publish-dry-run.json) | Exit 0, complete output, no resolver warning or slow-type error |
| [Quality gate](quality.json) | Exit 0 including dependency and architecture checks. The recorded stdout tail contains unrelated repository warnings. |
| [Check](check.json), [lint](lint.json), [format](fmt.json) | Scoped wrappers selected 54 TS files each, zero findings |

The package doctrine scan reported `FAIL=0 WARN=0 INFO=0`. The JSR audit still counts the
banner `Checking for slow types in the public API...` as one F-JSR-7 warning. The raw dry
run above is authoritative.

## Drift and limits

HTTP(S) builds require permission to execute the current Deno binary and read its cache.
The graph adapter uses Deno 2.9.8's JSON fields for local paths and source sizes.
The tests exercise local JSR protocol consumption. Public registry acceptance and
the later full generated-app browser suite remain separate. No publication, remote write,
CLI E2E, Docker or merge-readiness verdict. Git's automatic maintenance could not lock
two unrelated worktree refs after the implementation commit. The commit and its parent
were verified directly and those foreign worktrees were left untouched.
