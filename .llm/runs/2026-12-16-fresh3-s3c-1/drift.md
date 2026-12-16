# Navigation and presentation drift

The all-source Preact 11 comparison goes from [82 errors across 51 files](../2026-12-16-fresh3-s3c-nav/residual.tsv)
to [53 across 33 files](./residual.tsv). All 29 removed code/location pairs
are inside the group. No new diagnostics. The full 48-root check goes from
59 to 30 errors including dependencies. The first 19 roots go from 29 to zero.
The second 28 roots go from 30 to 29 on resolving Label. Kbd remains separately
reserved for S3d per the integration instructions. The extra combined doc
lint matches all 346 pre-existing S3b-2 findings byte for byte.

A further comparison of 35 SSR cases against the previous implementation
found that both the baseline and this step can emit two tabindex attributes on
a disabled page link when the caller passes tabIndex. The original click test
asserts presence of -1 but does not test uniqueness. Enabled links now emit
only one. S3c-2 includes the follow-up for disabled links with a stricter test
for both prop spellings. This intermediate tip retains that known defect.

S3d browser certification, CLI E2E and S4 catalog migration remain separate.
