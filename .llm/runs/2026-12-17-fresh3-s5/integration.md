# RFC 0017 S5 integration with S4d navigation coverage

The S5 implementation at `c4afd596675494dddac4f851da555fb2550f7e52` is the
independent review target. Its child `636e7c5b31cd16d5516eac72262bb82bcd5335f7`
adds only the [worklog](./worklog.md) and [gate ledger](./gates.md).
The coordinator verified all 14 canonical request hashes, invocation uniqueness,
recorded and actual heads, exit codes and outcomes. All 24 untruncated output
streams matched their digests. Four truncated streams could not be rehashed
from their tails. The normalized Fresh documentation output matches the base
from the task line onward, including 17 missing JSDoc and 33 private type
references. The standalone documentation task still fails.

The local integration replays `49241d540` as `82dc28cd7` and `ea628bbc6` as
`b507296b4`. The only source difference from S5 is the stricter
[first-navigation test](../2026-12-17-fresh3-s4d-resolvers/acceptance.md).
The combined tree `92603344a0187192bf3f25ca48d9048757d83c91` matches the
Git merge tree of `636e7c5b3` and `ea628bbc6` exactly.

## Coordinator reruns

All checks below ran at `b507296b4403dcf29637f799bdaf45271e7cbc32`.
Local logs are under `.llm/tmp/fresh3-s5-integration/b507296b4/`.

| Check | Observed | Digest |
| --- | --- | --- |
| `deno test --allow-all --frozen --unstable-kv packages/fresh/tests/unified-runtime-invariance_test.ts` | 4 passed, 0 failed, including both production transports | Log SHA-256 `9ac1c42ad6e683e91897b952b49dff9c3c896d5cbc755fea1b2a8d2b133d7cce` |
| `fresh-browser` running `deno task test:browser` in `packages/fresh` | 14 passed, 0 failed, including both generated consumers and the first navigation | Receipt request SHA-256 `d2c2077f6c21cf94ff395c34bc2d9a9e7e514e0ada47dadbf29b9e0b296e0316` |
| `deno task check:mcp-export-corpus` | 47 packages, 396 subpaths, 11,759 symbols | Log SHA-256 `5809f045f89f548b9711b5b913788b4bfa0454cb2b635ddec40bcdb70698c3b3` |

Chromium ran headless with the process sandbox disabled on this host. The
two-origin MCP iframe test retained its sandbox checks. The packed consumer
used the existing local JSR proxy and the maintained README seed lock.

## Integration boundary

Against `next` at `922f679c2`, the 179 changed paths had no overlap with the
146 paths on `next-drizzle-v1` at `f9b5cfec0` relative to its merge base.
Recheck after S6a changes the generated projects and their embedded assets.
S6a starts at `636e7c5b3` and the coordinator carries the two S4d follow-ups.
The full Aspire scaffold run, hosted checks and merge decision remain separate.
