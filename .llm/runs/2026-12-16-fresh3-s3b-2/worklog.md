# RFC 0017 S3b-2 · #2808 (partial) · 2026-12-16

## Stack and scope

Local `feat/fresh3-s3b-2-local` is based directly on the S3b-1 evidence tip
`c5046d7dcb8a5186630ddefb031a36e966fd989a`. The implementation is
`b45294ba130345dedccb522905884ff46028ccb9`. The [first step](../2026-12-16-fresh3-s3b-1/worklog.md)
records the integrated baseline and the reason for splitting S3b.
This step covers 24 paths. There are 18 UI sources, two tests, the generated
registry, this worklog, the exact residual list and one dependency correction
to the first worklog. No previous commit or branch was rewritten.

The second group has 21 roots. Calendar and calendar-date go with date-picker.
Checkbox, chips-input, control-props, dropzone and filter-form cover native
controls. Anchor-nav, carousel, chart, chart-block, code-block, command-palette,
context-menu, direction, donut, figure, file-path-chip, file-tree and flow-diagram
complete the range. Calendar-date, carousel, chart and command-palette needed
no local source changes. The 18th edit reserves CitationChip's role with the
other native control restrictions, following its button switch in S3b-1.

Top-level Preact attributes and events preserve element targets. Checkbox and
CitationChip own type and role. Dropzone uses label attributes. FilterForm now
types the native form attributes it already forwards, including onSubmit and
noValidate, while keeping its existing string fields and Fresh flag. The native
input descriptor represents the unspecified case and each possible type as
separate variants for Preact 11's discriminated JSX union. Runtime filtering,
including the existing string behavior for dynamic descriptor types, stays
unchanged. No input validation policy was added.

Transpiled all 18 edits against the integrated baseline using the same flags
as S3b-1. All emitted JS pairs are byte-identical. Across both steps, the
desktop status tags are the only emitted JS differences. No package boundary,
version, catalog, manifest, lock, CSS, fixture or host edits.

## Actual graph evidence

Deno 2.9.8 and TypeScript 6.0.3. Reused the [S3a archive setup](../2026-12-16-fresh3-s3a/worklog.md)
with the new SHAs. Kept prior probes intact. The actual member ran frozen
with its lock. The isolated copy ran cached with `--no-lock` and the same
compiler settings. Compared its registry and tests with the committed member.
Inspected `deno info --json` on button-contract, native-controls and alert-dialog,
using active module records and the corresponding npm dependency edges.

| Active dependency | Frozen | Isolated |
| --- | --- | --- |
| Preact, hooks and JSX runtime | 10.29.8 | 11.2.0 |
| preact-render-to-string | 6.8.3 | 6.8.3 |
| @preact/signals | 2.11.4 | 2.11.4 |
| @preact/signals-core | 1.14.5 | 1.15.0 |
| clsx | 2.1.1 | 2.1.1 |
| tailwind-merge | 3.7.1 | 3.7.3 |

The renderer and signals each resolve to the graph's single Preact instance.
The same Tailwind difference is visible in the original S3b-1 graph JSON. Its
first worklog incorrectly listed 3.7.3 for both. This evidence commit corrects
that statement. No pins changed.

### Checks and counterexamples

The 13 member exports pass together on both graphs. All 42 range roots pass on
10.29.8. The following are the complete Preact 11 results of
`deno check --unstable-kv --cached-only --no-lock` using the same root lists.

| Scope | Baseline | S3b-1 | S3b-2 |
| --- | ---: | ---: | ---: |
| First 21 roots and dependencies | 21 | 0 | 0 |
| Second 21 roots and dependencies | 42 | 41 | 7 |
| Combined 42 and dependencies | 62 | 41 | 7 |
| Locations inside the 42 roots | 56 in 34 files | 35 in 17 files | 1 in 1 file |
| All 324 sources | 141 in 86 files | 120 in 69 files | 86 in 53 files |

[Exact residuals](./residual.tsv) are a strict subset of the [S3b-1 list](../2026-12-16-fresh3-s3b-1/residual.tsv)
and [baseline](../2026-12-16-fresh3-s3b-1/baseline.tsv). Of 86, there are
67 TS2694, eight TS2322, six TS2554, three TS7006 and two TS2345. No new
code/location pair and no changes outside the range. All 39 roots independent
of the following three imports also pass together on 11.2.0.

| Root checked independently | Baseline → now | Exact remaining locations in the combined range check |
| --- | --- | --- |
| anchor-nav | 5 → 3 | TS2345 at anchor-nav.tsx:78:43 passes a nullable ref to `registry/lib/section-navigation.ts:84`. The shared hook also reports TS2554 at 98:19 and TS2322 at 230:7. |
| chart | 3 → 2 | TS2694 at skeleton.tsx:11:42 and 24:51. EmptyState is now clean. |
| command-palette | 2 → 2 | TS2694 at kbd.tsx:11:44 and spinner.tsx:16:41. |

The shared hook is outside the RFC component inventory. A follow-up must
address its nullable root and refresh ref together. No ref assertions, shims,
diagnostic suppression or edits to later components were used.

With the S3b-1 test flags, 50 tests in button-contract, desktop, citation-chip,
avatar, data-table, native-controls, chart-block, chips-input, code-block, donut
and dropzone passed on each graph. Another 22 passed on each in registry alert
and calendar-date plus contract desktop-controls, desktop-lifecycle and
data-table. Assertions include form handler identity, form and input association,
file acceptance, checkbox state, disabled date ranges, preserved navigation,
and direct native spreads with absent, email and number input types.

- In a throwaway archive replacing the descriptor variants with a single
  optional type produced exactly three TS2322 errors at the new native input
  spreads on 11. The unchanged test passes with the variants restored.
- Ten deliberately invalid JSX uses each produced TS2322 on both versions,
  covering missing link href, reset client navigation, submit href, link role,
  citation type and role, checkbox type and role, form checked and dropzone role.
- The separate button-loading suite passed eight on 10. Its 11 type check
  went from five diagnostics to two TS2694 at icon-button.tsx:26:9 and 38:9.
  Those belong to S3c. A standalone typed activation probe on both graphs
  verified that busy submits and disabled or busy links prevent cancelable
  clicks, while the idle submit and link call their handlers exactly once.

### Other diagnostics

The supplemental combined doc lint on 12 TS/TSX exports exited 1. The S3a,
S3b-1 and S3b-2 transcripts are identical, with 242 missing JSDoc and 104
private references (SHA-256 `9b2c538a52865f497e5ab883133de74e4b1dca2ca106ac2cf8e3adbd6ecdcd4f`).
Replayed both complete A2UI surface renderer and MCP Apps frame/policy test
modules on isolated 11 at the integrated baseline and this implementation.
Both runs exited 1 with 11 passed, 11 failed, seven `n.remove is not a function`
exceptions including two uncaught failures and four cancellations. The minimal
DOM fixture and browser work remain S3d. No full Preact 11 pass is claimed.

## Frozen member and repository gates

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task check:assets-barrel` | 0 | `745cf4815a9bac947ab50f6d6ede2d61dcfb1c296de1a6b77947eba03e5e3e69` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | 0 | `1901340973da0b47bff20b54ffa53f761c3b31d0c7001fca3899e0c4bc265bdd` |
| `deno task check:mcp-export-corpus` | 0 | `d48e872c52a04319cfb995af01d3cda53f1528178f8d62fa3c109ee6a0a574b9` |
| `deno task quality:gate` | 0 | `db83ef1dec845dc353295dd426a03ca23775a5176ef82b7ac8aadc8355a69263` |
| `deno task --cwd packages/fresh-ui check` | 0 | `7c0f8769132765c4215d7026a54445bb138a8e6b2cfa777ba763566a7a93bffe` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `f1b1a116be51eaf3a7a487500f0a8f4cd5847ff09a0e4c07d3937b0e5eeb0d82` |
| `deno task --cwd packages/fresh-ui test` | 0 | `88f1c78da4f74c6b4d11d9fbacde16e662fa4323a15e847afeabae82f6420971` |

All seven receipts identify the implementation SHA. Frozen member check
and lint covered 489 files each. The full suite passed 1,090 tests, zero
failures or ignores. All five lock regression tests passed. The quality gate
retains advisory warnings. The standalone member `registry:embed:check` and
`deno fmt --check` on 20 edited TS/TSX files also passed.

Ran `deno task gen:assets-barrel` and `deno task gen:mcp-export-corpus --allow-dirty`
before committing. Decoded all 226 registry entries and compared each to disk.
Exactly 18 entries differed from S3b-1. The new registry file SHA-256 is
`60e1ac6c43f68fb86e9c675f5686e795181f02722367a20b449cc28eaae14cf5`.
The inner JSON embedding stayed at
`dac0a3790968ce3909fea18fc667d0f241d5c4736006591b61860e275a145570`.
The unchanged MCP payload SHA-256 is
`bf270c61d6b2a61ec7bd76e3b302f63d15e8059b945109696715988619c4d538`
(47 packages, 396 subpaths and 11,752 symbols). Both checks found no drift.

Local inputs, raw output, counterexamples and active graphs are indexed in
`.llm/tmp/fresh3-s3b-2-b45294ba1/inputs.sha256`. Gate receipts are under
`.llm/tmp/gate-receipts/fresh3-s3b-2-b45294ba1/`. To roll back the second
step, revert its implementation including the generated file before undoing
S3b-1. No consumer migration is required. Both steps are local. The remote
head was last read as `86b6b59d089dfb8899c313d8839ed16da234242e`.
No pushes, runtime E2E, Docker, shared services or browser harness. S3c,
S3d and the S4 cutover remain separate. #2808 and #2803 remain open.
