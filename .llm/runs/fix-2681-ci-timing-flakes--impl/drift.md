# Drift Log: fix-2681-ci-timing-flakes--impl

Append-only record of divergences from plan, lane-policy defaults, or doctrine.

## 2026-11-29 — Owner Model Route Override (`minor`)

- **Default route (`straightforward` implementation):** `sol@xhigh` per `.llm/harness/workflow/lane-policy.md`.
- **Active override:** `antigravity/gemini-4-neon` (`thought_level: "xhigh"`) per explicit owner authorization (2026-11-29):
  > Owner confirmed tackling #2667 and #2681 for `0.0.10` on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).
- **Invariants preserved:** Generator session ≠ evaluator session; generator vendor family (Google/Antigravity) ≠ evaluator vendor family (Codex/OpenAI or Claude/Anthropic).

## 2026-11-29 — Single-Session Tier-A Review Posture & IMPL-EVAL R1 Remediation (`minor`)

- **Single-session posture (C2):** Because this small test-only leaf runs directly in the single
  owner-authorized Neon session without delegating implementation to a Tier-B/C/D worker, no
  second supervisor session exists prior to IMPL-EVAL. Substantive pre-sign-off review per slice is
  recorded explicitly in `worklog.md` § `Tier-A Slice Review Log (Amendment A1)`, and independent
  separate-session cross-family IMPL-EVAL (`codex/gpt-6.2-sol` `xhigh`) enforces zero
  self-certification.
- **S3 scope extension (C1):** IMPL-EVAL R1 proved that `InProcessJobRunner`'s real 100/500 ms job
  deadlines could still expire before handler readiness under a 150/550 ms scheduler stall. Added S3
  to wrap `worker-abort-lifecycle_test.ts` in `@std/testing/time` `FakeTime` (zero product changes).
- **Out-of-scope baseline note (A2):** IMPL-EVAL R1/R2 observed the unchanged
  `packages/queue/tests/deno-kv-sibling-pause_test.ts` backlog case timing out locally; left
  untouched as outside #2681 scope.

## 2026-11-29 — Independent Tier-A Pre-Sign-Off Review & Queue Advisories (`minor`)

- **Review & sign-off sequence (C2 remediation):** S1 (`7da71bb3a`), S2 (`14e284b96`), and S3
  (`299803428`) were pushed prior to independent Tier-A review. Independent separate-session
  reviewer Claude Fable 5.2 (`claude-fable-5-2`, Anthropic family, session
  `7d773986-7c6d-4e36-9f52-fb258300f580`) substantively reviewed exact head `299803428` read-only
  and returned `APPROVED_FOR_SIGNOFF`. S4 is the independently reviewed sign-off commit carrying
  zero code/test diff from `299803428`.
- **Tier-A Advisory A (`shutdown-requeue_test.ts` 5 s `bounded()` default):** Reviewer noted
  `repeatedHandback` retains the shared 5 s `bounded()` default (worst measured round under heavy
  6-way parallel load was 1.5 s, ~3x headroom; strict reading of acceptance box 1 noted) and
  suggested an optional 30 s override. Intentionally not modified in S4/S5 so the signed-off code
  stays byte-identical to reviewed head `299803428`; 5 full hosted CI runs on the certified head
  remain pending prior to merge.
- **Tier-A Advisory B (pre-existing at-least-once duplicate copy on file-backed Deno KV close):**
  Under heavy concurrent load (Batch A), 4 of 180 probe iterations left extra deliverable copies
  after final ack (hypothesized 0 ms `yieldToAcks()` before dedicated listener close in
  `packages/queue/adapters/_kv-queue/dispatcher.ts:330-338`; Batch A did not record which modes or
  delivery counts the leftovers had), with 0 delivery-count mismatches across 836 explicit/throw
  iterations and 80 full test runs. Existing at-least-once product behavior — not introduced by PR
  #2718; logged here for owner triage under #2681 Acceptance Box 2.
