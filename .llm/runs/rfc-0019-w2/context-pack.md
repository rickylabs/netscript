# RFC 0019 W2

The W1 merge at `c419fdbef` has the exact tree of the reviewed `21ab57539`.
The [W1 evidence](../rfc-0019-w1/worklog.md) covers the ports used by this wave.
The [W0 decisions](../rfc-0019-w0/research.md) require emitted browser DTOs, scoped
transactions, explicit tracing and isolated PostgreSQL schema filters. This draft starts
with research. Implementation requires a passing independent plan evaluation.

[PR #3197](https://github.com/rickylabs/netscript/pull/3197) starts from
`39681179c`. Read the [research](research.md), [plan](plan.md), [design checkpoint](worklog.md)
and [scope](supervisor.md). The preflight uses W0 fixture versions. Repeat it under
the W2 workspace graph. Coordinate catalog and generated inventories with #3190.

The first W2 review requested [five changes](worklog.md#plan-review-1). The revised
plan includes all five. Require a fresh independent PASS. If this second plan
evaluation fails, record the decision and escalate to the owner before another review.

The [second independent evaluation](plan-eval.md) passed at `f652d0343`. Implementation
can proceed in the approved order. The implementation gate remains open.

Slice 1 introduces the root descriptor API. [Evidence](worklog.md#slice-1-space-descriptors)
covers only this slice. The next slice after supervisor review is DTO validation,
bounded cursor paging and a production browser build using the W2 emitter.

Integrated #3195 at `af62fe718` after `98385e50b`. The only additional functional
change for this review is the 50-unit expectation and W2-specific assertions in the
two doctrine tests. [Reconciliation](worklog.md#slice-1-integration-check) records
the retest. Generated assets will be regenerated for the eventual six entry points.

The first slice review requested corrections. The [repair](worklog.md#slice-1-review-and-repair)
has 17 passing tests. Integrate #3190 with the shared helper, review lock and inventory
changes, verify the resulting head, then require fresh supervisor signoff.

Slice 1 [integrated #3190](worklog.md#slice-1-reconciliation-with-3190) at
`e3c4f2cb3` with inventories regenerated in `c540ba119`. The local slice gates
passed. Obtain independent supervisor signoff for this repair before pushing
the implementation, recording its evidence on the draft and starting slice 2.

The [slice 1 supervisor verdict](slice-1-review.md) is PASS at `b404232ee`.
Continue with [slice 2](plan.md#ordered-commit-slices) on the same draft.
Add the Archetype 2 note to the README during the final documentation pass.

Slice 2 adds [server DTOs, wire conversion, browser emission and cursor paging](worklog.md#slice-2-dtos-and-cursor-paging).
Refresh the public inventories, check the member simulation and require supervisor
signoff on the integrated slice before continuing with hooks and telemetry.

The [slice 2 reconciliation](worklog.md#slice-2-reconciliation) covers `6aff4b045`
and `c9fae0146`. The only changes since regeneration are these run notes. Require
independent signoff before the slice 2 push. The draft still carries slice 1.

The [slice 2 supervisor verdict](slice-2-review.md) is PASS on `cf9ab7737`.
Both docs jobs on `156c2fe23` failed on a missing System map node. Correct the
map inventory and exercise both gates before updating the draft.

The [System map repair](worklog.md#docs-explorer-repair) follows the approved
slice without modifying the reviewed package. The local Pages preview and Utility
browser results must be reconciled separately from hosted CI.

The [integrated Explorer tests](worklog.md#docs-explorer-reconciliation) passed on
`e2d56a770`. Record the full Utility receipt separately once it exits. After pushing
the signed DTO slice and docs repair, continue with slice 3. Keep the draft open.

Slice 3 adds `/hooks` and `/telemetry` on `c3049b259`. See the
[scope and evidence](worklog.md#slice-3-hooks-and-telemetry) and
[connection binding](drift.md#slice-3). The 43 package tests, live PG18
probe and two Node checks passed. Reconcile inventories and archive the
independent supervisor decision before pushing. The full Utility browser
suite is separate from these checks.

[Slice 3 reconciliation](worklog.md#slice-3-reconciliation) covers
implementation `9d3965e8e`, CLI `747f5a19b` and MCP `117c04b0f`.
The draft remains at `c3049b259` until independent slice review.

The supervisor passed `2ec455f4b`. The subsequent [type and lifecycle
corrections](worklog.md#slice-3-review-and-follow-up) require a new
independent recheck. The original decision covers the earlier head only.

[Revised reconciliation](worklog.md#slice-3-revised-reconciliation) covers
`6a0f07df5` and `b51e88df2`. All 46 package tests passed. The [local Utility
suite](worklog.md#full-utility-browser-result) passed separately on the map repair.
Require supervisor approval on the revised slice before updating the draft.

[Slice 3 signoff](slice-3-review.md) passed at `ca749f711`.
Continue with the migration and Kit slice in [the approved plan](plan.md#ordered-commit-slices).
Full W2 evaluation and hosted merge gates remain open.

Slice 4 adds [the migration and Kit implementation](worklog.md#slice-4-migrations-and-kit).
Read [the RC.6 push limitation](drift.md#kit-sdk-decisions-and-filter-scope)
before using the SDK. Require supervisor review of the complete slice
and its refreshed inventories. Keep #3197 in draft.

The [slice 4 inventory check](worklog.md#slice-4-inventory-check) found
a documentation regression invisible to the ordinary freshness check.
Preserve the earlier DTO declarations while adding the two rows.

[Reconciliation](worklog.md#slice-4-reconciliation) binds the slice 4
evidence to `915544bc6`. All previous MCP rows now match. Supervisor
review precedes push and the final documentation and consumer slice.

[Slice 4 supervisor signoff](slice-4-review.md) passed at `c0c5d384a`.
Proceed with slice 5 consumer checks, docs and inventories after the push.
Final implementation and hosted gates remain open.

[Slice 5](worklog.md#slice-5-consumers-and-reference) now includes the six-entry
consumer, isolation and declaration tests and complete reference. Integrated #3198.
Run `take-next.sh "$PWD" again` on clean committed sources, reconcile the
generated changes, verify both dry runs, and seek independent review before push.

[Slice 5 reconciliation](worklog.md#slice-5-reconciliation) binds the package
and generated evidence to `6d45129d9` on `4a15ae26d`. Await a fresh independent
supervisor verdict before push. The CLI runtime pass and final implementation
review are separate merge requirements.

[Slice 5 passed](slice-5-review.md) with both logging notes addressed in
[the command receipts](worklog.md#slice-5-signoff). All five supervisor
verdicts are archived. Verify the unchanged package tree and complete
the independent implementation assessment and remaining merge gates.

[CI inventory repair](worklog.md#ci-inventory-repair) follows the independent
implementation pass on `a14877a62`. Read the [integration evidence](worklog.md#integration-with-the-compiled-docs-preview)
and [updated counts](drift.md#ci-inventory-and-explorer-integration).
Require fresh independent verification on the repaired head before pushing.
The earlier approval covers the previous head only. Keep all hosted jobs
and the review-thread check as merge gates.

[The remaining CI fixtures](worklog.md#remaining-hosted-shard-failures)
explain the later failures reported against the original remote head.
The [W0 graph replay](drift.md#sealed-graph-replay) preserves every archived
input and checks the live graph independently. Recheck the full repair
including `394ec81ba` before pushing. The prior verdict on `3b8fe68a0`
predates these two consumer fixtures and the test selector.

[Integration with #3201](worklog.md#integration-with-fresh-query-hydration)
preserves both sets of consumer pins. The manifest refresh at `0da9cfa0d`
contains the combined evidence from the Fresh and Drizzle sources.
Recheck the integration after `4ca323fa3` independently before push.
Use the new hosted checks for the merged locks and Fresh code.
