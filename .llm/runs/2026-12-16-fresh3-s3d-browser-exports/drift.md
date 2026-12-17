# S3d integration evidence · client package exports

The standalone reproducer confirmed a Fresh 3 resolver defect, closing the specific
browser export question in [S3d-2](../2026-12-16-fresh3-s3d-2/drift.md). This local
follow-up is independent of the catalog migration and host integration.

## Scope and limits

- `packages/fresh-runtime/src/build/vite-plugin.ts` changes client resolution for
  npm import-map entries and bare dependencies that Deno can already locate. Vite
  gets the original package name and subpath, with the version carried by Deno's
  choice of importer. If Vite returns no resolution the existing file remains
  the fallback. No cache layout traversal, runtime alias, global condition or
  host change. Browser-only packages with no Deno-resolvable entry were outside
  this reproduction. This run covered production builds.
- `packages/fresh-runtime/tests/rou3-graph_test.ts` uses a synthetic package
  with a nested conditional subpath to keep the runtime test dependency-free.
  The real managed-cache path runs in the compatibility harness and was
  independently reproduced in a packed app. `packages/fresh-runtime/UPSTREAM.md`
  records the delta. The pinned upstream delta script checks server, runtime
  components and serializer groups. It does not compare the Vite plugin.
- In `tools/compat/fresh-ui-preact11/`, `fixture/vite.config.ts` checks the
  SDK's actual module IDs without a resolving hook. `test.ts` and `deno.json`
  drop the browser-condition launcher workaround. Regenerating `deno.lock`
  removed only the matching direct specifier and workspace dependency.
  Parsed equality after those removals confirms identical transitive versions,
  peers and integrity values. The direct dependency was owned by the bypass.
- Preact 10.29.8, MCP client 2.4.0 and pkce-challenge 5.0.1 remain in the UI
  member. The isolated graph has 11.2.0, 2.5.0 and 5.0.2 respectively, with
  the SDK owning the challenge dependency. No Preact 10 or Vite 7 in the isolated
  lock. CLI-generated files were used as written. Only the temporary consumer's
  import map opts into Preact 11. The browser result applies to that graph.
- To back out the runtime change, revert the seven-path implementation together
  so the earlier S3d fixture override and its isolated manifest and lock agree.
  That would restore the packed-consumer failure. Prior local tips are intact.

## Lock SHA-256 values

| File | Digest |
| --- | --- |
| Root, unchanged | `696cf36ab3a7285ce9adee90b07d3c90a167683ee37bf466a4edbd2e3b876161` |
| Fresh UI, unchanged | `911876ad9fb78e5a4a9a91188d1ce616e657302f2bb615fb1904085b0b65fed3` |
| S3d isolated, before | `3caa42f790302fba4c1210c50d1811ab2048789f47d4ad92ed46f43bd099572c` |
| S3d isolated, after | `c65d8250d66ee4d680f746277d97cdbe7fb58a8d84abcc5b57da15fd572b4e19` |

## Diagnostics retained

Fresh runtime doc lint exited zero with the 88 npm type-resolution warnings
already seen in S1c. Both clean package builds reported the same 18 internal
declaration warnings. The supplemental Fresh UI combined doc lint still exits
one with 346 diagnostics. Its transcript exactly matches S3d-2 at SHA-256
`9b2c538a52865f497e5ab883133de74e4b1dca2ca106ac2cf8e3adbd6ecdcd4f`.
The isolated Deno config reports that the parent workspace is ignored. The
quality gate retains existing warnings. No test skips, waivers, CI edits,
shared pins or publishing changes were introduced.

## Client correction after integration

The [client reproduction](./client-recheck.md) confirmed the duplicate callbacks.
The declared native Preact types do not directly expose lowercase `onclick` on
either graph. A props spread or a JavaScript caller can still supply it.
The hydrated build also passed the hidden-label geometry check before the fix.
Chromium measured 1 px by 1 px with a −1 px margin. The primitives now set
explicit CSS lengths and the browser checks both client-only labels. The
layout failure predicted from the numeric assignments was not reproduced.

Revert the entire 11-file implementation together to roll back. This would
restore the extra calls from disabled and busy controls.
