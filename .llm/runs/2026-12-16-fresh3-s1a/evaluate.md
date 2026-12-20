# Independent Implementation Evaluation — RFC 0017 S1a (`#2804`)

- **Verdict:** `FAIL_FIX`
- **PR / Issue:** https://github.com/rickylabs/netscript/pull/2990 (draft) · `#2804` · RFC 0017 `[web-runtime S1a]`
- **Evaluated Commit Range:** `e39d5eb60b90d7bbd59422ff5204988584f60179..78791d87fc99ffa98bfbf4e2556ac4ed44437ea0` (`3aae6531d`, `de3f596fd`, `78791d87f`)
- **Builder (independent session/family):** Codex GPT-6.3 Astra (`xhigh`), thread `delegated-task:command%3Amcp%3A0d178ff4-d381-44fd-9bf1-9fb83b9944ba%3Adelegate-task%3Anetscript-next-fresh3-rfc0017-s1a-20261216-01`
- **Evaluator (independent session/family):** Gemini 4 Neon (`openrouter/google/gemini-4-neon`, owner-authorized route), separate provider family (`google` vs `openai`)
- **Profile Reference:** `/home/agent/projects/harness` `e7bfdf874e7c58fe36b5b580551eb7a98243b126:profiles/implementation-evaluator.md`
- **Date:** 2026-12-16

---

## Executive Summary

**Verdict: `FAIL_FIX` for head `78791d87fc99ffa98bfbf4e2556ac4ed44437ea0`.**

The new `@netscript/fresh-runtime` package scaffold, verbatim MIT notices, Fresh 2 root surface freeze, doctrine/count updates, and W3C import-map `scopes` work in `.llm/tools/docs/` are well-structured and aligned with RFC 0017 S1a (lines 973–1025) and its recorded base-drift adjustments.

However, commit `3aae6531d` introduced a **blocking regression** across existing repository type-checks and unit tests by adding five non-`zod` `"catalog:"` entries (`@prefresh/vite`, `magic-string`, `nitro`, `rolldown`, `srvx`) directly to `packages/fresh-runtime/deno.json`. Under Deno 2.9.8, in-repo isolated consumer configs that declare their own `"catalog": { "zod": "^4.6.7" }` while importing workspace source files now fail immediately with `error: Package '@prefresh/vite' not found in catalog`. The builder hit and patched this exact issue in `resources/examples/expo-streams/deno.json` (`.llm/runs/2026-12-16-fresh3-s1a/worklog.md:44-45`), but missed two existing type-fixture configs in `packages/fresh` and `packages/plugin-streams-core`, breaking `deno task check:streams-types`, `deno task --cwd packages/fresh check`, `deno task ci:quality`, and `packages/fresh/tests/streamdb-headers-contract_test.ts`.

---

## Blocking Findings

### F1 (Blocker — Regression): Non-`zod` `"catalog:"` imports in `packages/fresh-runtime/deno.json` break in-repo isolated consumer configs, `check:streams-types`, `packages/fresh` `check`, and `streamdb-headers-contract_test.ts`

- **Root Cause & Locations:**
  - `packages/fresh-runtime/deno.json:19-30` is the first workspace-member `deno.json` in the repository to use `"catalog:"` for non-`zod` packages (`@prefresh/vite`, `magic-string`, `nitro`, `rolldown`, `srvx`). At base `e39d5eb60b90d7bbd59422ff5204988584f60179`, all 22 workspace-member `deno.json` `"catalog:"` entries were strictly `"zod": "catalog:"` (all other catalog packages were referenced via `package.json`).
  - Two existing in-repo consumer type-fixture configs declare `"workspace": []` and `"catalog": { "zod": "^4.6.7" }` while importing relative workspace source modules (`packages/*`):
    1. `packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json:2-15` (imports `../../../contracts/streams.ts` and `../../src/runtime/streams/mod.ts`)
    2. `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json:2-11` (imports `../../mod.ts` and `../../src/testing/mod.ts`)
  - When Deno 2.9.8 resolves `--config <fixture>` on files traversing workspace source under the repo root `deno.json` (`"workspace": ["packages/*", ...]`), Deno loads `packages/fresh-runtime/deno.json` and resolves its `"catalog:"` entries against the active `--config`'s `"catalog"`, aborting on the first missing key (`@prefresh/vite`).
  - Note: `resources/examples/expo-streams/deno.json:34-43` suffered the exact same failure and was patched by S1a to duplicate the five catalog entries (`.llm/runs/2026-12-16-fresh3-s1a/worklog.md:44-45`), while the two `tests/type-fixtures/*-deno.json` configs were missed.

- **Independently Reproduced Triggers & Impact (Deno 2.9.8 on untouched archive snapshots `/tmp/tmp.UtLUW7tO5s/{base,head}`):**
  1. **Root `check:streams-types` / `packages/fresh` `check` / `ci:quality` (`deno.json:25,53`, `packages/fresh/deno.json:29-30`):**
     - Command: `deno task check:streams-types`
     - Base `e39d5eb60`: exit `0` (`Check tests/type-fixtures/streamdb-wrapper_type.ts`)
     - Head `78791d87f`: exit `1` — `error: Package '@prefresh/vite' not found in catalog`
     - Consequence: `deno task --cwd packages/fresh check` and `deno task ci:quality` fail unconditionally.
  2. **`packages/fresh` unit test failure (`packages/fresh/tests/streamdb-headers-contract_test.ts:413-444`, assertion at line `423`):**
     - Command: `deno test --allow-all --no-lock packages/fresh/tests/streamdb-headers-contract_test.ts`
     - Base `e39d5eb60` (filtered to `U3 header options`): `ok | 1 passed | 0 failed`
     - Head `78791d87f`: `FAILED | 5 passed | 1 failed` — `AssertionError: Values are not equal: error: Package '@prefresh/vite' not found in catalog` (Actual `1` / Expected `0`)
     - Consequence: `deno task --cwd packages/fresh test` and root `deno task test` (required CI `check-test` shard lane) fail.
  3. **`packages/plugin-streams-core` consumer type-fixture (`packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json:3-5`):**
     - Command: `deno check --no-lock --config packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json --unstable-kv packages/plugin-streams-core/tests/type-fixtures/producer-consumer_type.ts`
     - Base `e39d5eb60`: exit `0`
     - Head `78791d87f`: exit `1` — `error: Package '@prefresh/vite' not found in catalog`

- **Negative Controls Verified (why other isolated configs did not fail):**
  - `packages/cli/tests/fixtures/postgres-normalizer/deno.json` (`"workspace": []`, `"catalog": { "zod": "^4.6.7" }`) + `probe.ts` exits `0` on head because all its imports are `jsr:`/`npm:` and do not traverse local workspace files.
  - `packages/fresh/tests/query-hydration-version-compat_test.ts` (`3 passed | 0 failed`) exits `0` on head because `query-hydration-*-deno.json` uses `"extends": "../../deno.json"` rather than declaring a separate `"catalog"`.
  - Repository-wide `git grep` for `"catalog"` and `"workspace": []` at `78791d87f` confirms these four files (`expo-streams`, `streamdb-consumer-deno.json`, `producer-consumer-deno.json`, `postgres-normalizer`) are the only live non-`.llm/runs` standalone configs with local `"catalog"` blocks.

- **Repair Direction (for implementer):**
  - Either add the five catalog entries (`@prefresh/vite`, `magic-string`, `nitro`, `rolldown`, `srvx`) to both `packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json` and `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json` (matching the pattern already applied to `resources/examples/expo-streams/deno.json`), **or** if RFC 0017 / `scan-npm-catalog-compliance.ts` permits, move the five `"catalog:"` declarations out of `packages/fresh-runtime/deno.json` into a member `package.json` (which would match all other non-`zod` catalog consumers in the repo and avoid duplicating those five keys across isolated consumer configs). Re-run `deno task check:streams-types`, `deno task --cwd packages/fresh check`, `packages/fresh/tests/streamdb-headers-contract_test.ts`, and `producer-consumer_type.ts` on the repaired head.

---

## Verified In-Scope S1a Deliverables (Git Objects `e39d5eb60..78791d87f`)

Reviewed directly via `git diff` / `git show` on exact SHAs (never working tree), cross-checked against `rfcs/0017-fresh3-unified-web-runtime.md:973-1025`:

- **Root `deno.json:235-268`:** Adds only the 5 RFC catalog entries (`@prefresh/vite`, `magic-string`, `nitro`, `rolldown`, `srvx`). `"workspace"` is untouched (auto-discovers `packages/fresh-runtime` via `"packages/*"`), and `vite` `7.3.8` / `preact` `^10.29.8` remain untouched.
- **Package scaffold (`packages/fresh-runtime/`):**
  - `deno.json`: `"name": "@netscript/fresh-runtime"`, lockstep `"version": "0.0.11"` (matching root `deno.json:2` post-`#2884`; drift from RFC's `"0.0.10"` accurately documented in worklog), `"license": "Apache-2.0"`, `"isolatedDeclarations": true`, exact three exports (`.`, `./types`, `./errors`), `publish.include` includes `THIRD_PARTY_NOTICES.md` and `UPSTREAM.md`.
  - `mod.ts` (23 LOC, 13 exports `< 15`, includes `createDefine`), `src/domain/types.ts` (116 LOC `<= 300`), `src/entrypoints/types.ts` (20 LOC), `src/entrypoints/errors.ts` (49 LOC), `tests/doctrine-shape_test.ts` (170 LOC `<= 500`), `README.md` (69 LOC), `UPSTREAM.md` (39 LOC), `THIRD_PARTY_NOTICES.md` (65 LOC, all 3 MIT notices).
- **Fresh 2 root surface freeze (`packages/fresh/tests/root-surface-freeze_test.ts`):** Uses `deno doc --json --frozen` to freeze the exact five exports (3 functions + 2 interfaces).
- **Docs & snippet workspace scoping (`.llm/tools/docs/{snippet-workspace,snippet-compiler,jsdoc-example-compiler}.ts` & `_test.ts`):** Emits W3C `scopes` via explicit `SCOPED_MEMBER_IMPORTS` allowlist (`packages/service/deno.json` -> `rou3`; `packages/fresh-runtime/deno.json` -> `rou3` + temporary `vite`/`preact*`), preserves strict conflict rejection, and includes a synthetic temp-dir regression test for split `rou3@^0.7.12` vs `^1.0.0` (since `#2768` already moved `packages/service` to `^1.0.0`).
- **Doctrine & corpus sync:** `docs/architecture/doctrine/{06-archetypes,10-codebase-verdict-and-handoff}.md`, `.llm/tools/fitness/{check-doctrine,check-doctrine-docs}_test.ts`, `.llm/tools/quality/check-root-coverage_test.ts`, `packages/cli/src/kernel/assets/agent-docs.generated.ts`, and `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` consistently reflect the live post-`#2926` denominators (`48` doctrine roots, `49` workspace members, `47` publishable members, `47` catalog entries).
- **Worklog (`78791d87f` vs `de3f596fd`):** `git diff --stat de3f596fd..78791d87f` confirms the final commit modifies only `.llm/runs/2026-12-16-fresh3-s1a/worklog.md`; receipts recorded for `de3f596fd` therefore correspond to identical code/manifest state.

---

## Coverage Gaps & Verification Limits

Because a confirmed blocking regression was independently reproduced on `78791d87f`, this evaluation stopped after bounded verification per instructions rather than rerunning the full workspace gate matrix:

1. **Independently executed in this session (archive snapshots `/tmp/tmp.UtLUW7tO5s/{base,head}`, Deno 2.9.8):**
   - `deno task check:streams-types` (base: exit `0`; head: exit `1` — **FAIL**)
   - `deno check --no-lock --config packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json --unstable-kv packages/plugin-streams-core/tests/type-fixtures/producer-consumer_type.ts` (base: exit `0`; head: exit `1` — **FAIL**)
   - `deno test --allow-all --no-lock packages/fresh/tests/streamdb-headers-contract_test.ts` (base filtered `U3`: pass; head: `5 passed | 1 failed` — **FAIL**)
   - `deno test --allow-all --no-lock packages/fresh/tests/query-hydration-version-compat_test.ts` (head: `3 passed | 0 failed` — **PASS**)
   - `deno check --no-lock --config packages/cli/tests/fixtures/postgres-normalizer/deno.json --unstable-kv packages/cli/tests/fixtures/postgres-normalizer/probe.ts` (head: exit `0` — **PASS**)
2. **Not independently re-executed in this session (unproven on `78791d87f` beyond supporting excerpts in `previous-commands.txt` and builder worklog):**
   - Full repo `deno task check`, `deno task test`, `deno task lint`, `deno task fmt:check`, `deno task ci:quality`, `deno task publish:dry-run`, `deno task e2e:cli`.
   - `packages/fresh-runtime` individual tasks (`check`, `lint`, `fmt:check`, `doc-lint`, `test`, `publish:dry-run`), `packages/fresh-ui` `check`, `docs:*` tasks, `check:assets-barrel`, `check:mcp-export-corpus`, `deps:check`, `check:scaffold-versions`, `scan-npm-catalog-compliance.ts`, and `quality:gate` / `arch:check` (supporting prior-attempt logs exist in `previous-commands.txt`, not treated as independently re-verified by this run).
   - Byte-level diff audit of all 391/404 lockfile lines in `deno.lock` and `packages/fresh-ui/deno.lock` (only `desktop-native/deno.lock` and `expo-streams/deno.lock` diffs were inspected directly; peer-isolation assertions in `packages/fresh-runtime/tests/doctrine-shape_test.ts:40-57` were inspected by source).

---

## Re-Evaluation Gate

After the implementer fixes F1 and pushes a new head SHA, re-evaluation must independently verify on the new commit:
1. `deno task check:streams-types` and `deno task --cwd packages/fresh check` exit `0`.
2. `packages/fresh/tests/streamdb-headers-contract_test.ts` passes (`0` failures).
3. `packages/plugin-streams-core/tests/type-fixtures/producer-consumer_type.ts` type-checks cleanly under `producer-consumer-deno.json`.
4. All RFC 0017 S1a acceptance checks (`rfcs/0017-fresh3-unified-web-runtime.md:1004-1025`) pass on the final commit SHA.
