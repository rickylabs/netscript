# Owner decision on RFC 0019 W1

Two independent Helium reviews returned FAIL_PLAN. The [Plan-Gate](../../harness/gates/plan-gate.md)
requires escalation after the second failure. Both evaluator sessions ended. This decision
concerns the approval process for W1 only. The implementation and release gates remain in force.

| Review | Evidence and disposition |
| --- | --- |
| `aed831240` · FAIL_PLAN | Missing research, slices, risks, JSR coverage, issuer semantics, parser policy and public surface limits. The second reviewer accepted the revised architecture and these corrections. |
| `9a9a9261d` · FAIL_PLAN | The README already has 14 findings. A proposed private barrel conflicted with F-18. The plan omitted the manifest compiler arguments and the tokenizer regression check. The [updated plan](plan.md) names the new sources and all checks. |

## Decision requested

May the lane submit the corrected plan to one fresh independent Helium review and proceed
only on PASS? This is the recommended option. It adds review time and keeps the implementation
gate independent. A written owner waiver would let W1 proceed without another plan review, at
the cost of accepting any remaining design gaps. Holding W1 preserves the current code and
delays W2 through W10, including the finance starter after W5.

## Resolution

On 2026-12-21 the owner authorized one fresh Helium plan review and required PASS.
The [independent evaluator](plan-eval.md) returned PASS at `8e2d307cc`. No waiver was used.
Implementation can start. This decision does not grant implementation or merge approval.
