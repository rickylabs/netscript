# S3c dependency correction and live inventory

The integrated baseline reproduced every [S3b-2 diagnostic](../2026-12-16-fresh3-s3b-2/residual.tsv).
The shared hook was outside the original RFC file list. Correcting its contract
first removes TS2345 from AnchorNav 78:43 and Toc 81:43 and resolves TS2554 at
98:19 and TS2322 at 230:7 in section-navigation.ts. All-source Preact 11 goes
from 86 errors across 53 files to 82 across 51. No new code/location pairs.
The remaining four Toc diagnostics belong to S3d. No Toc edits.

The 48 roots from form-field through secret-field produce 59 diagnostics on 11,
including 54 located in 33 of the roots. The historical RFC planned 25 edits.
Kbd falls alphabetically inside the range but is explicitly reserved for S3d.
The next two steps group the other 32 affected files by dependency. All 48 roots
and the navigation correction pass on frozen Preact 10. The complete Preact 11
matrix and Vite/browser harness in §4.2 are S3d, separate from S3c. No external
app, CLI E2E, Docker or shared benchmark work.

Extra combined `deno doc --lint --lock=deno.lock --frozen` over the 12 TS/TSX
exports exited 1 and is byte-identical to S3b-2 (346 existing findings).
No waivers or test suppression.

The only emitted JS change from the two-line hook fix was replacing the empty
useRef call with useRef(undefined), verified by Deno transpile without maps.
