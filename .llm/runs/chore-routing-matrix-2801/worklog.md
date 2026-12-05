# Worklog — chore/routing-matrix-2801

Issue: rickylabs/netscript#2801, section 1 only (routing matrix). Sections 2 and 3 are separate
follow-ups.

Branch: `chore/routing-matrix-2801`, from `origin/main` at `76ff2ba25`.

## Owner matrix override (verbatim)

AGENTS.md requires an owner matrix override to be recorded word for word in a harness worklog. The
quotes below are copied exactly as the owner wrote them, typos included.

### 2026-12-04 10:09

> the new matrix rule that apply everwhere is as follows: - Neon is the absolute best and fastest builder when available and on pace with sub (if ahead of pace consider fanning out to fallback) fallabck: opus 5.5 and Sol - Opus 5.5 is the absolute best at really complex implementation AND Figma design work fallabck Astra 6.2 for design work Neon/Sol for complex implementation - Sol is the standard builder for most everday builder - hydrogen and sonnet are the only model allowed to iterate for review and for complex lane should be preceded by a stronger model see below - Neon, Opus and Sol are the default reviewers for more complex lane - Carbon, Fable, Astra only for architectural review or significant PR final pass and ARE THE ONLY MODEL allowed to review RFCs (first pass) - 1st review are always made by an opposite model which should be within Anthropic/OpenAI/Google - all above rules could be ablance accross sub in following order: Antigravity sub, Codex sub, Anthrpic sub, OpenGo sub, Github sub, ollama sub, openrouter last resort (except for heavy priced models)

### 2026-12-04 10:19

> Hydrogen (max 3), where possible never block a PR for that but if iteration start to reach 5+ round consider raising it to me and propose alternative to wrap up (like followup issue, other model. ..)

### Latest-model rule, as written in #2801 section 1

> **Dynamic Latest-Model Resolution Rule:** Do **not** lock/pin Opus or Sol versions (no hardcoded `5.5` or `6.2`). Always resolve to **latest Opus** and **latest Sol** so the matrix stays up to date automatically with zero manual maintenance unless a model name changes.

### 2026-12-05

> We need a new json file that harness generate in report repo it configures that map this and allow each repo to maintain and or adjust it ... For Netscript it's stays as stated in issue

### 2026-12-05, Cockpit thread

> Cockpit's routing stays, as an optional override. Per project and it should load the local JSON in respective repo (we need to define a standard for it and coordinate with Netscript which will be the first to use one - with its given default)

> We'd still keep ability to override per project or even per run in cockpit UI (with maybe a setting per repo to allow auto approve of override)

### 2026-12-05, file name (basis of Amendment 2)

> Something like "harness.config.json"
>
> Here is an example one from web https://github.com/Dfintz/Stellaris_Overmind/blob/main/harness.config.json (do not copy it one one just think how to build something similar, even better) keep the same name

The resulting format decision is Amendment 2, rickylabs/harness#846 comment 7435591131: one
strict-JSON `harness.config.json` at the repository root, with the routing under `routing` and
loader rules 9–13.

## Build log

- 2026-12-05: The Antigravity and Codex subscriptions were both out of quota, so this build ran on
  Anthropic (Opus), the next subscription in the owner's order.
- 2026-12-05, round 1: Mid-build, the coordinator relayed the file format the owner fixed through
  the Cockpit lane: a `.harness/harness.toml` manifest naming a `.harness/routing.json` policy. It
  replaced the first draft's layout (a `schemaVersion` + `description` document). Amendment 2
  superseded it the same day.
- 2026-12-05, round 2: Amendment 2 replaced the two `.harness/` files with one strict-JSON file at
  the repository root, `harness.config.json`. The TOML manifest parser, the policy-path indirection
  and the one-off manifest validation step are gone. The routing values are unchanged: they moved
  under `routing`, minus its `version`. `routing.tasks.standard` gained
  `labels: ["type:chore", "type:docs"]`, both defined in `.github/labels.yml`.
- `harness.config.json` holds `$schema`, `version: 1` (the only version field), `project`,
  `commands` (`check`, `test`, `lint`, `fmt`, `arch`, `docsLinks`, `publishDryRun`, `e2e`, each a
  real `deno.json` task), `gates` (`beforeReview`, `beforeReady`) and `routing`. It has no
  `extensions`. Opus, Sol, Sonnet and Fable are `latest` globs; Neon, Hydrogen, Carbon and Astra are
  concrete ids. NetScript is the reference instance: rickylabs/harness#846 uses this file as its
  validator's golden fixture. The file is hand-aligned so the matrix reads as a table; root
  `deno fmt` does not cover it.
- `config/harness-config.ts` (renamed from `config/routing-document.ts`) reads only the root file
  and validates all of it: rule 8 (unknown keys refused at every level, reserved names refused) and
  rules 9–13. It builds the typed result from the validated sections with `Object.fromEntries` and
  freezes it, with no cast and no clone of the whole input. Extension contents, which the owning
  tool validates, are cloned so freezing never touches the caller's object.
- `latest` resolution parses a trailing `YYYYMMDD` (after at least one version segment) as a
  snapshot date, not a version segment. Version segments decide first; on equal segments an undated
  alias beats a dated snapshot, and a newer date beats an older one. Round 1 compared the date as a
  segment, so `claude-opus-4-5-20251101` outranked `claude-opus-4-6`.
- Every role, task and model lookup in the loader and the resolver checks own keys
  (`Object.hasOwn`), so `toString` is an unknown name (a `RangeError`), not an inherited property.
- `runtime/model-routing.ts` gained `selectTask` (rule 10): the explicit choice, else the first task
  whose `labels` include one of the issue's labels, else `default`.
- `runtime/model-routing.ts` is the resolver: `latest` globs resolve against the caller's live
  catalogue; role chains skip unavailable models and `on-pace` steps that are ahead of pace; the
  first reviewer must differ in family from the builder that ran, or the dispatch is refused; an
  iterative round needs a prior non-iterative review, stops at `maxIterativeRounds`, and
  `escalateAtRounds` total rounds notify the owner.
- `config/models.ts` resolves the fallback launcher's Opus, Sol and Fable launch ids through the
  `routing` section's `latest` globs against the pinned Harness catalog, lazily, so importing it
  needs no file access. The pinned Sonnet literal was removed (no production reader).
- `deno task agentic:matrix` now runs the local viewer `runtime/cli/routing-matrix.ts` (read access
  only). Its Markdown output is the generated summary in `lane-policy.md`, and
  `routing-policy-doc-parity_test.ts` checks the two.

## Review round 1 (Neon, verdict FIX), fixed in round 2

- CI `code-quality` `unsafe-cast` on the loader's final `as unknown as` cast: the typed result is
  now built from the validated sections.
- `latest` ordering treated a trailing snapshot date as a version segment: now parsed apart, with
  the four regression cases from the review as tests.
- Name lookups used truthiness on plain records: now `Object.hasOwn`, with a `toString` test.
- `.agents/skills/netscript-tools/SKILL.md` still documented the retired `agentic:matrix` flags and
  pinned Harness as the source: rewritten for the viewer's `--role`, `--task` and `--json` flags and
  `harness.config.json`.

## Negative-test red/green evidence

Each guard was removed in turn (its refusal replaced by an empty statement), its test was run with
`deno test --no-check --no-lock --allow-all --filter <name> <test file>`, the source was restored,
and the test was run again. `--no-check` makes the red come from the test assertion, not from a type
error. Loader guards are in `config/harness-config.ts` (tests in `config/harness-config_test.ts`);
resolver guards are in `runtime/model-routing.ts` (tests in `runtime/model-routing_test.ts`). The
script restored both files and checked their sha256 against the originals.

```text
a both id+latest: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
neither id nor latest: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected error message to include "needs \"id\" or \"latest\"", but got "harness.config.json routing.mod]); restored -> exit 0 (ok | 1 passed | 0 failed)
b unknown model: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
b unknown role: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
c / rule 9 version must be 1: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
d tasks.default: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
e iterate role: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
f override scope: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
rule 8 unknown top-level key: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
rule 8 missing routing: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected error message to include "routing: is missing", but got "harness.config.json routing: must be a]); restored -> exit 0 (ok | 1 passed | 0 failed)
locked path relative to routing: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
rule 10 label on two tasks: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
rule 11 gate names unknown command: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
rule 12 machine-local string: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
rule 13 extension version: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected error message to include "extensions.cockpit.version: is missing", but got "harness.config.json]); restored -> exit 0 (ok | 1 passed | 0 failed)
reserved names: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
snapshot date parsed apart: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Values are not equal.]); restored -> exit 0 (ok | 1 passed | 0 failed)
own-key model lookup (config): guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected error message to include "unknown routing model", but got " latest: needs exactly one \"*\"".]); restored -> exit 0 (ok | 1 passed | 0 failed)
own-key role lookup (resolver): guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected error to be instance of "RangeError", but was "TypeError".]); restored -> exit 0 (ok | 1 passed | 0 failed)
own-key task lookup (resolver): guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
own-key builder lookup (resolver): guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
rule 10 label selection: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Values are not equal.]); restored -> exit 0 (ok | 1 passed | 0 failed)
restored harness-config.ts matches original sha256 22f6621fe431fefb
restored model-routing.ts matches original sha256 5d6a069e617ef29a
```

## Drift

- The interim agentic fallback launcher still resolves tier + role routes through the pinned
  Harness tables (`@harness/matrix`, `@harness/routing-policy`, `@harness/models`,
  `@harness/launchability`, `@harness/openrouter-launcher-policy`), including its own transport
  precedence and the `complex`/`architecture` privileged rows. Those imports are still used, so they
  stay; they are documented as launcher mechanics, not routing authority. #2801 section 2 replaces
  them, along with the Harness logical ids (`opus_5`, `opus_5_5`, `fable_5_1`) its tests exercise.
- The pinned Harness catalog has no launch id for Neon, Hydrogen, Carbon or Astra 6.2, so the
  fallback launcher cannot dispatch them yet. Section 2.
- `config/models.ts` `COPILOT_AGENT_TASK_MODEL_IDS` still lists `claude-opus-4.6`. It is GitHub's
  Agent Tasks preview catalog (an exact external enum used to validate a render-only request), not
  a route, so it was left as is. Sections 2 and 3 own that tool.
- OpenHands model labels (`eval:model:*`) and the OpenHands E2E trigger model in AGENTS.md belong to
  the orchestration plane and were left unchanged. Section 2.
- `$schema` names `schemas/harness.config.v1.json` on rickylabs/harness `main`, which
  rickylabs/harness#846 S1 ships. It does not exist there yet (HTTP 404 on 2026-12-05), so editors
  offer no schema help until it lands. The loader never fetches it.
