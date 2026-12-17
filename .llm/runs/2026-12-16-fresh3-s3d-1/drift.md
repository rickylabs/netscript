# S3d-1 inventory and controls

Reproduced the exact [S3c-2 residual](../2026-12-16-fresh3-s3c-2/residual.tsv)
on integration HEAD. All 29 locations and codes matched, including 22 TS2694,
three TS2554 and four TS2322 in 19 files. Both post-change graphs are clean.
The RFC's 14 UI files are now 17. Kbd, Toc and Trace count alongside Select,
Switch, Spinner, Skeleton, ToolCallCard and the other controls. Both toast
files reported errors but the NotificationToast call site was already correct.
Changing ToastSurface fixed its role contract. No caller edit was needed.

The isolated Preact 11 control on the integration input reported 11 passes
and 11 failures for the two A2UI and MCP Apps suites, with seven explicit
`n.remove is not a function` errors. The same two suites now report 20
passing tests. Failed hooks and secondary runner failures in the control
are separate results. No filters, skips or suppressions were introduced.

Ran the assets barrel and MCP export corpus generators. Registry embedding
JSON stayed byte-identical. Decoded all 226 entries of registry.generated.ts
and compared each with its source. Exactly the 18 edited registry files
changed. Generated SHA-256 went from
`3c6e48842a51778eaf73b8adddccfe9035be37ffa58b0a10a1b40a03f3dd80ac`
to `c2a61d9cad2aae3751cb9db318558b9b6508b6e6e7d702f0a4e19c5ac83cd509`.
MCP payload remained
`bf270c61d6b2a61ec7bd76e3b302f63d15e8059b945109696715988619c4d538`
for 47 packages, 396 subpaths and 11,752 symbols. The isolated lock,
production fixture and browser certification follow in S3d-2. The member
and root locks, catalogs, CLI and release inputs remain unchanged.
