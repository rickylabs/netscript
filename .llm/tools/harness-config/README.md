# `.llm/tools/harness-config/`

> **Validation & shim status:** `harness.config.json` validation is owned by Harness's
> `harness-config validate` at the commit pinned by `NETSCRIPT_HARNESS_REF` in
> [`.github/toolchain.env`](../../../.github/toolchain.env), invoked via
> `deno task harness:config:validate` and enforced in CI (`.github/workflows/ci.yml` `quality` job).
> The read-only viewer (`routing-matrix.ts` + `harness-config.ts`) remains a thin viewer-only shim
> until `rickylabs/harness#849` ships `harness-config resolve --role/--task --json`.

Validator wrapper, viewer-only shim, doc-parity test, and whole-repo rule 7 guard for the root
[`harness.config.json`](../../../harness.config.json).

## Usage

```bash
deno task harness:config:validate
deno task harness:config:validate -- --json
deno task harness:config
deno task harness:config -- --role builder
deno task harness:config -- --task default
deno task harness:config -- --json
```

## Modules

- `validate.ts` — runs Harness's `harness-config validate` from source at `NETSCRIPT_HARNESS_REF`
  (`.github/toolchain.env`), caching the shallow checkout under `.llm/tmp/harness-src/<sha>/` and
  backing `deno task harness:config:validate`.
- `harness-config.ts` — thin typed reader for the `routing` section needed by the viewer; does no
  rule enforcement (points parse failures to `deno task harness:config:validate`).
- `routing-matrix.ts` — read-only viewer shim backing `deno task harness:config` and the generated
  summary in `.llm/harness/workflow/lane-policy.md` until `rickylabs/harness#849` lands.
- `validate_test.ts`, `harness-config_test.ts`, `routing-policy-doc-parity_test.ts`,
  `no-hardcoded-volatile_test.ts` — pin/command unit tests, repo task/label integrity and reader
  tests, `lane-policy.md` doc-parity check, and whole-repo rule 7 guard keeping model literals out
  of production code.
