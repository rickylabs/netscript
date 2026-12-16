# S3c live inventory and retained boundaries

The historical S3c estimate was 25 edits. There are 48 current .ts and .tsx
roots from form-field through secret-field. 33 produced diagnostics on entry.
Kbd falls inside the alphabetical limits but is reserved for S3d by the
integration instructions. All 32 other affected files were updated. The
earlier shared hook correction was a separate six-path step.

## Full Preact 11 comparison

Counts include dependencies when checking a list of root modules. The
location-only row counts diagnostics inside those 48 files in the all-source run.

| Scope | S3b-2 | Shared hook | Navigation and presentation | Forms and consumers |
| --- | ---: | ---: | ---: | ---: |
| 324 source files | 86 | 82 | 53 | 29 |
| Files reporting diagnostics | 53 | 51 | 33 | 19 |
| 48 roots and dependencies | 59 | 59 | 30 | 6 |
| Locations inside the 48 | 54 | 54 | 25 | 1 |

Compared every file/line/column and TS code across
[S3b-2](../2026-12-16-fresh3-s3b-2/residual.tsv),
[the hook](../2026-12-16-fresh3-s3c-nav/residual.tsv),
[S3c-1](../2026-12-16-fresh3-s3c-1/residual.tsv) and
[S3c-2](./residual.tsv). Each result is a strict subset of the preceding
one. The final 29 are 22 TS2694, three TS2554 and four TS2322. They are
confined to 17 UI files and two registry islands.

43 independent roots pass together. The following are separate complete
checks against the integrated S3b-2 baseline and this implementation. The
last five rows explain all six remaining TS2694 errors in the 48-root check.
Locations repeated across rows are counted once in that check.

| Root | Before → after | Remaining dependency locations |
| --- | --- | --- |
| AnchorNav | 3 → 0 | None |
| Kbd | 1 → 1 | kbd.tsx:11:44 |
| Message | 3 → 2 | tool-call-card.tsx:20:46 and spinner.tsx:16:41 |
| NotificationFeed | 2 → 2 | skeleton.tsx:11:42 and 24:51 |
| NotificationPreferences | 4 → 1 | switch.tsx:12:20 |
| NotificationInbox | 6 → 3 | Both Skeleton locations and Switch |

The next inventory should include Kbd, the four residual Toc diagnostics,
Trace, NotificationToast and Toast along with the other S3d controls.
The complete Preact 11 graph, minimal DOM fixture and §4.2 Vite/browser and
CLI copy certification remain separate. No browser harness, CLI E2E, Aspire,
Docker, shared benchmark service or website used here.

## Input and documentation details

Reconstructing the spread after separating a broad type from the other input
attributes hit TS2322. The live 11.2.0 graph discriminates list and role as
well. Kept the native union intact through to JSX. A separate consumer probe
passed a union-valued type such as text or password as one prop. Preact 11
rejects that form on both its intrinsic input and the wrapper. Both work with
a discriminated union of prop objects, as used by the SSR probe. Preact 10
accepts the former shape too. No casts or compiler waivers were introduced.

The extra combined doc lint exited 1 with the same 346 findings as the
S3b-2 transcript, byte for byte (242 missing JSDoc and 104 private references).
These are distinct from the graph and member gate results.
