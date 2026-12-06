# Worklog: #2801 cleanup PR (b): prune stale tools, tasks and skills (PR #2847)

## 2026-12-05: builder fallback
- The Neon builder (`opencode/gemini-4-neon`) failed with "Workspace usage limit reached" before changing anything.
- The builder chain stepped to Opus, chain step 2 of `routing.roles.builder`. Opus built head `20dc13a12`.

## 2026-12-05: owner override for the first review
Context:
- `routing.review.firstReview` requires a family other than the builder's (Anthropic). For this task that means Neon or Sol.
- At dispatch time no such route was available:
  - The OpenCode Go workspace limit was reached; a Neon review attempt failed before giving a verdict.
  - Codex is out until 2026-12-10 08:27.
  - Antigravity is out for about 3 more days.
  - GitHub Copilot's monthly quota is exhausted.
- Rule 4 refuses the review rather than downgrading it, so the decision went to the owner.

The question put to the owner, verbatim:

> PR #2847 (deletes stale NetScript tools, skills and tasks; builder Opus) needs a first review by a non-Anthropic model (Neon or Sol), and none is available right now: OpenCode Go hit its workspace limit, Codex is out until 2026-12-10, Antigravity for about three more days, and Copilot's monthly quota is used up. How should I get it reviewed?

The owner's answer, verbatim (the option chosen and its text):

> **OpenRouter Neon, one-off**: Run the first review on Gemini Neon via OpenRouter this once, even though harness.config.json says no heavy-priced models there. I record your override verbatim in the run worklog.

Effect:
- The first review of #2847 runs on `openrouter/google/gemini-4-neon` (family google, opposite to the builder). This applies once, to this review only.
- `harness.config.json` is unchanged. `openrouter.allowHeavyPriced` stays `false`.
- Family independence is preserved.
