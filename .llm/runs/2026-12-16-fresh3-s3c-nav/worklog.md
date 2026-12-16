# RFC 0017 S3c · shared section navigation · #2808 partial

Local `fix/fresh3-s3c-nav-local` starts directly at S3b-2
`f7662222c46693eb871e4f9c88203a91a81b202a`. Six paths including the
registry, one test and three evidence files. Fresh UI remains the existing
archetype 4 DSL/Builder. Preserved all entrypoints, S3a and S3b probes,
catalogs, versions, lockfiles, CSS and the copied-component boundary.

The shared hook accepts an HTMLElement ref that can be null before attachment
and during cleanup. Its existing early return still handles an absent node.
Refresh starts at undefined, can store a scheduler and can return to undefined
on disposal. The existing AnchorNav ref already carries the correct inferred
type on both versions. Neither caller required changes.

The new test passes an unattached ref directly to the hook and checks that
controlled selection never reports a measurement in SSR. It renders an observed
AnchorNav, checks a native link to a percent-encoded fragment and verifies
that only its selected link carries aria-current. Both tests passed on each
graph. Against the pre-change Preact 11 source the test fails type checking
with four errors, including TS2345 at the direct hook call, the AnchorNav
call and the two existing refresh diagnostics. The repaired hook and AnchorNav
check together on both versions. All 13 declared package exports check together
in each graph.

## Reproduction and inputs

Used Deno 2.9.8 and TypeScript 6.0.3, and the isolated
[S3a archive procedure](../2026-12-16-fresh3-s3a/worklog.md) at the relevant
revisions. The checked-in member runs with `--frozen --lock=deno.lock`.
The temporary Preact 11 graph uses eight workspace packages, the existing
strict and isolatedDeclarations options, a member preact override to 11.2.0
and both preact-render-to-string ranges fixed to 6.8.3 in that copy alone.
Run `deno check --unstable-kv --cached-only` or `deno test --unstable-kv
--cached-only --allow-env --allow-read --allow-write --allow-run` with
the frozen member options or isolated `--no-lock`. Root lists and configs
are preserved with the logs. The all-source list has 324 .ts and .tsx files
under src and registry. Each diagnostic record uses relative file, line, column
and TypeScript code.

Active modules in `deno info --json` for the new regression resolve one
Preact, hooks and JSX runtime at 10.29.8 or 11.2.0 respectively. SSR 6.8.3
depends on that exact Preact. Both use clsx 2.1.1. The frozen graph uses
tailwind-merge 3.7.1 and cached isolation uses 3.7.3.

## Verified gates

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-ui check` | 0 | `68da2999fa467afa6d03bb1e58da99d469f566f81a9cbad7c30d495cfb25fa1d` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `c332db936592d64f08b65c9031e61a52e9e7c49f183e51093e85f6fbafee14b2` |
| `deno task --cwd packages/fresh-ui test` | 0 | `d3383f1a2d08c636f2baee30ed29f028aebfc8537ddb828718c225dab0046edb` |
| `deno task check:assets-barrel` | 0 | `16abde5b61cb310c9b75e0fef148b190d06b2649f50fff46393c1a7c9ba66677` |
| `deno task check:mcp-export-corpus` | 0 | `1c808767b3dfe21f67c6a9c9e61a48d28c4a1ee0d16fefad812242f4dce39cdb` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | 0 | `6d8ac26a8aaeee47d89146b5463a6b4dc9a7b04a495165d041a5cfea6a10d163` |
| `deno task quality:gate` | 0 | `171ae9ba15444679d0def44f5f48c7ca99573876b08206b7f2b809fb3d520215` |

The seven receipts above passed at implementation `0310df6cf2f0758ad79ee21ff9b1aa62bb901dca`.
Recomputed each request hash with the repository's canonicalRequest and sha256
and verified both gitHead and actualGitHead against the implementation. Member
check and lint covered 490 files. The frozen member suite passed 1,092
tests with zero failures and zero ignores. Five lock regression tests passed.
Existing quality warnings are advisory. Standalone member `registry:embed:check`
and `deno fmt --check` passed for the registry and 2 edited TS/TSX files.

Regenerated with `deno task gen:assets-barrel` and
`deno task gen:mcp-export-corpus --allow-dirty`. Decoded all 226 entries in
`packages/fresh-ui/registry.generated.ts` and compared each with the source on
disk. Only the 1 edited registry source entries changed. The file SHA-256 is
`804487e2f828548fb57df160af1762193765250b0ebee895a76f3b40ab0a797e`. Inner JSON and MCP
corpus were unchanged. MCP payload SHA-256 remained
`bf270c61d6b2a61ec7bd76e3b302f63d15e8059b945109696715988619c4d538`
(47 packages, 396 subpaths, 11,752 symbols). Both drift checks passed.

Local receipts live under `.llm/tmp/gate-receipts/fresh3-s3c-nav-0310df6cf/` and
raw graph checks and test logs under `.llm/tmp/fresh3-s3c-nav-0310df6cf/`,
indexed by `inputs.sha256`. See [drift](./drift.md) and [exact remaining
diagnostics](./residual.tsv). To undo this step, revert the implementation
with its generated asset after later dependent steps. No dependency migration
or remote changes. Remaining work on #2808 and #2803 stays open.
