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

## Build log

- 2026-12-05: The Antigravity and Codex subscriptions were both out of quota, so this build ran on
  Anthropic (Opus), the next subscription in the owner's order.
- 2026-12-05: Mid-build, the coordinator relayed the file format the owner fixed through the Cockpit
  lane. It replaced the first draft's layout (a `schemaVersion` + `description` document shaped
  after the Harness schema-v1 vocabulary). The routing values stay exactly as in #2801 section 1.
- `.harness/harness.toml` follows the Harness config v1 extensions spec: `version = 1` and an
  `[extensions.model-routing]` table (`version = 1`, `activation = "explicit"`,
  `policy = ".harness/routing.json"`), with no `[[resources]]` or `[[targets]]`.
- `.harness/routing.json` uses exactly the top-level keys `version`, `models`, `roles`, `tasks`,
  `review`, `subscriptions`, `openrouter`, `override`. Opus, Sol, Sonnet and Fable are `latest`
  globs; Neon, Hydrogen, Carbon and Astra are concrete ids. NetScript is the reference instance:
  Harness uses this policy as its validator's test fixture. Harness E11 (rickylabs/harness#270)
  owns the schema and the validator.
- `config/routing-document.ts` reads the manifest, follows `[extensions.model-routing].policy`
  (default `.harness/routing.json`) and validates the policy strictly. `@std/toml` is not in the
  import map or the lock, so the manifest is read with a small strict TOML subset parser instead of
  adding a dependency and lock churn.
- `runtime/model-routing.ts` is the resolver: `latest` globs resolve against the caller's live
  catalogue; role chains skip unavailable models and `on-pace` steps that are ahead of pace; the
  first reviewer must differ in family from the builder that ran, or the dispatch is refused; an
  iterative round needs a prior non-iterative review, stops at `maxIterativeRounds`, and
  `escalateAtRounds` total rounds notify the owner.
- `config/models.ts` resolves the fallback launcher's Opus, Sol and Fable launch ids through the
  policy's `latest` globs against the pinned Harness catalog, lazily, so importing it needs no file
  access. The pinned Sonnet literal was removed (no production reader).
- `deno task agentic:matrix` now runs the local viewer `runtime/cli/routing-matrix.ts` (read access
  only). Its Markdown output is the generated summary in `lane-policy.md`, and
  `routing-policy-doc-parity_test.ts` checks the two.

## Negative-test red/green evidence

Each strict-loader guard was removed in turn (its `refuse(...)` call replaced by an empty
statement), its test was run with `deno test --no-check --no-lock --allow-all --filter <name>
.llm/tools/agentic/config/routing-document_test.ts`, the file was restored, and the test was run
again. `--no-check` makes the red come from the test assertion, not from a type error. The script
restored the file and checked its sha256 against the original.

```text
a both id+latest: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
neither id nor latest: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
b unknown model: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
b unknown role: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
c version mismatch: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
d tasks.default: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
e iterate role: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
f override scope: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
unknown top-level key: guard removed -> exit 1 (FAILED | 0 passed | 1 failed [AssertionError: Expected function to throw.]); restored -> exit 0 (ok | 1 passed | 0 failed)
restored file matches original sha256 fba212aac300c5fa
```

## `npx harnessc@1.0.0-alpha.10 validate`

Run once from the worktree root (`--yes` added only to skip npx's install prompt). Not added to CI.

```text
WARNING harness.ignore_missing .harnessIgnore
  .harnessIgnore is missing.
  Create .harnessIgnore to define source-only files skipped during live projection.
exit code: 0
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
