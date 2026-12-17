# RFC 0017 S3c-2 · native forms and remaining consumers · #2808 partial

Local `feat/fresh3-s3c-2-local` starts at S3c-1
`c90875b6bad9b1825a288bf5358858e4e1c9ab09`, after the shared navigation
branch and the S3b-2 base. 21 paths including 15 registry sources, two tests,
the generated registry and three records. No package, lock, catalog, CSS, host,
CI, release or shared CLI changes.

## Contracts

- Input keeps Preact's native input discriminants alongside the existing class,
  error and data attributes. It passes a complete InputHTMLAttributes value
  into JSX, defaulting only an absent type to text. This preserves list and
  role combinations. The OTP control owns its text type, while both editable
  secret call sites explicitly set password after their descriptor spread.
- FormField keeps its label association. Fieldsets, search, prompts, questionnaires
  and details use their own native attribute and event types. InputGroup keeps
  state-driven disabled behavior. RadioGroup keeps its named controls.
- The message scroller initializes its refresh ref to undefined. The three
  preference switches have explicit targeted input events. The time zone
  select keeps its native select event inference. No edits to Switch.
- Pagination consumes both spellings of tabIndex and the click handler before
  spreading attributes. Disabled destinations always get one tabindex of -1.
  Enabled destinations retain the caller's tab stop and handler. This resolves
  the [S3c-1 finding](../2026-12-16-fresh3-s3c-1/drift.md).

## Evidence

Used the [navigation step's exact graph setup](../2026-12-16-fresh3-s3c-nav/worklog.md)
at this implementation, with a frozen member on Preact 10.29.8 and an isolated
cached archive on 11.2.0. On both, active `deno info --json` records for
input-contract have one Preact including hooks and JSX runtime. The renderer
6.8.3 depends on that Preact. Both graphs use clsx 2.1.1. Tailwind-merge is
3.7.1 frozen and 3.7.3 isolated. Navigation-contract additionally resolves
signals 2.11.4 against the appropriate Preact, with signals-core 1.14.5
and 1.15.0 respectively on the S3c-1 inputs.

- All 13 declared exports pass together in each graph. All 48 range roots
  plus AnchorNav and its hook pass under the member lock. For 11, see the
  complete graph and per-dependency results in the drift record.
- Ran 57 tests per graph with type checking enabled. Suites were input-contract,
  native-controls, secret-field, key-value-editor, model-selector, prompt-input,
  search, navigation-contract, button-loading, button-contract, section-navigation,
  docs-primitives and resizable. The loading suite passed all eight tests again.
- Checked form destinations, input and fieldset association, default text, search,
  list/combobox, checkbox/switch, descriptor spreads, OTP sanitization, named
  radios, disabled actions, password fields, stored masks and secret submission.
- In isolated copies, both versions rejected each of eight invalid form/control
  uses. Each also rejected the eight invalid S3c-1 navigation cases checked
  against that step. Four additional type/list/role conflicts were rejected by
  11 and accepted by 10, consistent with the native declarations.
- Ran the stricter pagination test against the preceding commit on both
  versions. It failed on the extra tabindex in each case. The same test passes
  here with either caller spelling. Compared 56 typed SSR examples against
  S3c-1 using HTMLParser, checking element order, text and sorted attributes
  including duplicates. Exactly 18 disabled destinations lost an extra positive
  tabindex. All remaining markup matched on both graphs. These examples covered
  numbered and pager states, icon controls, a visible preview, 14 input variants,
  OTP, radios, search, secrets and key/value rows.
- Deno transpile with source maps off produced ten unchanged pairs out of 15.
  JS changed for input defaulting, two explicit password types, refresh ref
  initialization and pagination attribute ownership. No layout changes.

Additional static §4.2 checks ran here on the final implementation. Fresh UI
tokens, root publish assets and root workspace publish dry-run all passed.
The dry-run wrapper materialized its own throwaway copy and reported
`Success Dry run complete`. No builds were uploaded, tagged or published.

## Verified gates

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-ui check` | 0 | `977e43803722197d5d39f0c7f7aa260533f498c9cf0a164e69c4b7a830f2f9d2` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `7396e8801da0c3e9dd6b3f010e474072eca279859b1b26d88a3795c591fb0c5f` |
| `deno task --cwd packages/fresh-ui test` | 0 | `a2ec7de063e615b9dc66381d71496980f78314e5ec1993d6076cc1144a6669b4` |
| `deno task check:assets-barrel` | 0 | `184c2ec06687d7860c3e357a3df806e3050dbe34ac2a9b728373f4f21a765468` |
| `deno task check:mcp-export-corpus` | 0 | `e9fbd33b4937a9a2094b5b02b8449ca7d46facaefedce5ea52dd44cd34584726` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | 0 | `7085f85a442073692bc96a944a07306c79bafa0264feea3dc3fbe64e0a4a005c` |
| `deno task quality:gate` | 0 | `0b1368add49ae1436b637d43b1fff8e01856fcdd50aadd25d2f331ce18280705` |
| `deno task --cwd packages/fresh-ui tokens:check` | 0 | `4a963481b0c37bcaa6208d7196e719d9556cf4b25bfadeec4e2a9c4be2595dab` |
| `deno task check:publish-assets` | 0 | `4a9ee817d75edf680ced1c2e1f0a911bb295eaffb7b3be32149967c180be8637` |
| `deno task publish:dry-run` | 0 | `bd2d20f28cea2216bed9eca3b5cd1bd43f1b61d8737150af7f1c4b6b98a76e74` |

All 10 receipts above passed at implementation `ca8e23468cddd47b30a9f41f85e9a1710c59d70e`.
Recomputed each request hash with the repository's canonicalRequest and sha256
and verified both gitHead and actualGitHead against the implementation. Member
check and lint covered 492 files. The frozen member suite passed 1,098
tests with zero failures and zero ignores. Five lock regression tests passed.
Existing quality warnings are advisory. Standalone member `registry:embed:check`
and `deno fmt --check` passed for the registry and 17 edited TS/TSX files.

Regenerated with `deno task gen:assets-barrel` and
`deno task gen:mcp-export-corpus --allow-dirty`. Decoded all 226 entries in
`packages/fresh-ui/registry.generated.ts` and compared each with the source on
disk. Only the 15 edited registry source entries changed. The file SHA-256 is
`3c6e48842a51778eaf73b8adddccfe9035be37ffa58b0a10a1b40a03f3dd80ac`. Inner JSON and MCP
corpus were unchanged. MCP payload SHA-256 remained
`bf270c61d6b2a61ec7bd76e3b302f63d15e8059b945109696715988619c4d538`
(47 packages, 396 subpaths, 11,752 symbols). Both drift checks passed.

Local receipts live under `.llm/tmp/gate-receipts/fresh3-s3c-2-ca8e23468/` and
raw graph checks and test logs under `.llm/tmp/fresh3-s3c-2-ca8e23468/`,
indexed by `inputs.sha256`. See [drift](./drift.md) and [exact remaining
diagnostics](./residual.tsv). To undo this step, revert the implementation
with its generated asset after later dependent steps. No dependency migration
or remote changes. Remaining work on #2808 and #2803 stays open.
