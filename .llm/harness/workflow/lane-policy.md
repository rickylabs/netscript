# Lane Policy — Generated Routing Summary

Generated summary of the `routing` section in [`harness.config.json`](../../../harness.config.json)
(inspect with `deno task harness:config`; validate with `deno task harness:config:validate`). Change
`harness.config.json` first and refresh the block below so `routing-policy-doc-parity_test.ts` stays
green; multi-agent evaluation and handoff process lives in Harness (`rickylabs/harness`, pinned in
`.github/toolchain.env`).

<!-- generated-routing-summary:start -->

**Roles** (ordered chains; unavailable models are skipped)

- `docs_reader`: Docs_answer (`claude-sonnet-4-6`).
- `docs_judge`: Astra (`gpt-6.3-astra`).
- `builder`: Neon (`gemini-4-neon`, only while on pace), then Opus (latest `claude-opus-*`), then
  Sol (latest `gpt-*-sol`).
- `complex_builder`: Opus (latest `claude-opus-*`), then Neon (`gemini-4-neon`), then Sol (latest
  `gpt-*-sol`).
- `design`: Opus (latest `claude-opus-*`), then Astra (`gpt-6.3-astra`).
- `standard_builder`: Sol (latest `gpt-*-sol`).
- `complex_reviewer`: Neon (`gemini-4-neon`), then Opus (latest `claude-opus-*`), then Sol (latest
  `gpt-*-sol`).
- `iterative_reviewer`: Helium (`gemini-helium`), then Sonnet (latest `claude-sonnet-*`).
- `architecture_reviewer`: Carbon (`gemini-4-carbon`), then Fable (latest `claude-fable-*`), then
  Astra (`gpt-6.3-astra`).

**Tasks** (chosen explicitly, else the first task whose labels match the issue, else `default`)

- `default`: build `builder`; first review `complex_reviewer`; iterate `iterative_reviewer`.
- `standard`: build `standard_builder`; first review `complex_reviewer`; iterate
  `iterative_reviewer`; selected by labels `type:chore`, `type:docs`.
- `complex`: build `complex_builder`; first review `complex_reviewer`; iterate `iterative_reviewer`;
  final review `architecture_reviewer`.
- `design`: build `design`; first review `complex_reviewer`; iterate `iterative_reviewer`.
- `architecture`: build `complex_builder`; first review `architecture_reviewer`; iterate
  `iterative_reviewer`.
- `rfc`: first review `architecture_reviewer`; iterate `iterative_reviewer`.

**Review**

- First review: opposite-family. It comes from a different family than the builder that actually
  ran; when the role has no such model, the dispatch is refused, never downgraded.
- Iteration: only `iterative_reviewer` iterates, always after a non-iterative review, for at most 3
  rounds.
- Escalation: at 5 total review rounds, notify the owner and propose a wrap-up.
- Never block a PR solely on Helium.

**Subscriptions** (in this order; serving provider, quota and pace are discovered live)

`antigravity` → `codex` → `anthropic` → `opencode-go` → `github-copilot` → `ollama` → `openrouter`.
OpenRouter is the last resort and never serves heavy-priced models.

**Overrides**

- Scopes: `project`, `run`; each waits for owner approval; evidence goes in the `worklog`.
- Locked, never overridden: `review.firstReview`.

<!-- generated-routing-summary:end -->
