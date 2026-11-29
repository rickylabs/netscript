# Drift Log: fix-2681-ci-timing-flakes--impl

Append-only record of divergences from plan, lane-policy defaults, or doctrine.

## 2026-11-29 — Owner Model Route Override (`minor`)

- **Default route (`straightforward` implementation):** `sol@xhigh` per `.llm/harness/workflow/lane-policy.md`.
- **Active override:** `antigravity/gemini-4-neon` (`thought_level: "xhigh"`) per explicit owner authorization (2026-11-29):
  > Owner confirmed tackling #2667 and #2681 for `0.0.10` on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).
- **Invariants preserved:** Generator session ≠ evaluator session; generator vendor family (Google/Antigravity) ≠ evaluator vendor family (Codex/OpenAI or Claude/Anthropic).
