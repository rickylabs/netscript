# `.llm/tools/harness-config/` (Temporary Bridge)

> **Bridge status:** This directory is a temporary bridge for `#2801` §1 (`harness.config.json`).
> Delete it once the `rickylabs/harness#846` JSON Schema and validator ship.

Strict loader, pure model-routing resolver, read-only viewer, and parity/guard tests for the root
[`harness.config.json`](../../../harness.config.json).

## Usage

```bash
deno task harness:config
deno task harness:config -- --role builder
deno task harness:config -- --task default
deno task harness:config -- --json
```

## Modules

- `harness-config.ts` — strict loader and validator for the root `harness.config.json` (rules 1–13)
  plus `resolveModelId` for `latest` globs.
- `model-routing.ts` — pure role/task/review selectors (`selectTask`, `eligibleModels`,
  `selectBuilder`, `selectFirstReviewer`, `selectFinalReviewer`, `reviewRoundDecision`,
  `mayBlockSolelyOn`).
- `routing-matrix.ts` — CLI viewer backing `deno task harness:config` and the generated summary in
  `.llm/harness/workflow/lane-policy.md`.
- `harness-config_test.ts`, `model-routing_test.ts`, `routing-policy-doc-parity_test.ts`,
  `no-hardcoded-volatile_test.ts` — schema/rules 1–13 tests, resolver tests, doc-parity check, and
  whole-repo rule 7 guard keeping model literals out of production code.

## Review-role semantics

The family check applies to every `review`-role dispatch, while iterative rounds and `finalReview`
are plain chain walks, matching `rickylabs/harness#847`.
