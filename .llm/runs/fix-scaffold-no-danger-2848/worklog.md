# Worklog: fix #2848, react-no-danger in the scaffolded app (PR #2849)

## 2026-12-05: build
- Neon (`opencode/gemini-4-neon`) was unavailable because OpenCode Go hit its monthly limit. Opus built it, as chain step 2 of `routing.roles.builder`.
- The builder's head is `d71a87195`.

## 2026-12-05: owner override for the first review
Context:
- `routing.review.firstReview` requires a family other than the builder's (Anthropic): Neon or Sol.
- At dispatch time no such route was available:
  - OpenCode Go's monthly limit was reached.
  - Codex is out until 2026-12-10.
  - Antigravity is out for about 3 more days.
  - GitHub Copilot's quota is used up.
- Rule 4 refuses the review rather than downgrading it, so the decision went to the owner.

The question put to the owner, verbatim:

> PR #2849 (the scaffold lint fix for #2848, built by Opus) needs a first review from a non-Anthropic model, and the upcoming PR (d) will too. No normal route is up: OpenCode Go hit its monthly limit, Codex is out until 2026-12-10, Antigravity for about 3 more days, and Copilot's quota is used up. How should first reviews run until a normal route returns?

The owner's answer, verbatim (the option chosen and its text):

> **OpenRouter Neon, #2849 only**: One more one-off for #2849 only. I ask again when PR (d) opens.

Effect:
- The first review of #2849 runs on `openrouter/google/gemini-4-neon` (family google, opposite to the builder). This applies once, to this review only.
- `harness.config.json` is unchanged. `openrouter.allowHeavyPriced` stays `false`.
- PR (d) will need its own decision.
