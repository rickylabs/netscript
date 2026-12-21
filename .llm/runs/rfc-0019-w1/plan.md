# RFC 0019 W1 · Database contracts

[Issue 2791](https://github.com/rickylabs/netscript/issues/2791) follows W0 at
`adc57f3816bcaf1dfb9542cd93cc5bf5fc61fc37`. The W0 evidence branch retains the full Git history for
receipt `48733c8531c5611d60513eaee41349df1039ae5ae1e3c0be851ef4997c16005c`. Target `next`.

## Public surface and order

1. Keep the database package at its workspace version. Add dependency-free `/contracts` for
   DbError, its closed code set, actionable fixed messages, mapping metadata and requireRow.
   No driver causes, raw detail or supplied diagnostic strings cross the boundary.
2. Expose the seven RFC ports and their named data types via `/ports` and the package root.
   Preserve the old exports and command helpers used by Prisma until W9. New contracts have
   no dependency on any adapter. Existing AP-3 and AP-17 debt closes in W9.
3. Bind execution identity only at trusted server boundaries. Register the active async store
   in the RFC 0011 probe set. A connection-scoped authority owns its opaque callback handles.
   Verify identity, target, authorized spaces, lineage, cancellation and lifetime at each use.
   Reject parallel sibling frames, an expired or copied handle and a detached child. Keep physical
   BEGIN, savepoints, cancellation drain, discard and commit decisions in the W3 adapter.
4. Keep the PostgreSQL entry point and reuse the ADO.NET tokenizer for explicit MySQL and
   SQL Server driver settings. Reject ambiguous options and invalid syntax with fixed diagnostics.
5. Document the consumer paths. Regenerate any checked-in export inventories through repo tasks.
   No shared dependency changes or publication.

## Verification

Apply Doctrine Archetype 2 and the browser overlay. Check F-1 through F-12 and F-14 through F-19.
F-13 and CLI shape gates do not apply to this kernel. Test a browser graph without ambient server
imports, canonical quoted ADO.NET examples, malformed input, active store isolation, revoked handles,
nested authorization and cancellation. Check every mapped export with isolated declarations, run
the full database suite and architecture gates, scoped lint, format, docs and JSR dry run.
Verify local ESM imports under Deno and Node. Exact published-version imports require the release
workflow and stay with W10. Gate merge on independent implementation review, complete scaffold
runtime with cleanup, hosted checks and zero unanswered threads.
