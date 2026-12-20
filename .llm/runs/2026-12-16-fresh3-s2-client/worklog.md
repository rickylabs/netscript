# Fresh runtime S2 client corrections · RFC 0017 · #2807, #2803

Local branch `fix/fresh3-s2-client-local` starts directly at the preserved
[S2 history tip](../2026-12-16-fresh3-s2/worklog.md)
`2584589c4a92f3b2ef764de209b3a59dc86afcd8`. The previous S4a tip
`b370374936b11209ca4e69cead65841a618a279e` remains on `feat/fresh3-s4a-local`.
Input was the independent S2 review in the 2026-12-16 Fresh 3 integration artifacts.
The six implementation commits touch six client modules and append tests to five
existing Chromium files. The [validation record](./evidence.md) contains the
before/after results and gate hashes.

| Local commit | Review finding and correction |
| --- | --- |
| `c76e926b47d8b4d4203315d2a6a5f71e42b65d4e` | 1, 4.1, secondary 5. Check a node's own start inside the removed range. Update retained roots after insertion. Forward the live SVG or MathML parent namespace. |
| `d021b79ec30fddf11b7a5ce5072fbfb28b043188` | 4.4–5, secondary 4. Parse each outer pair in its live parent context in an inert document. Validate targets and nested generations before loading bindings and again before committing. Bound the module handoff. |
| `3bc68260aca3ad8a5029d6b23dcab2d3d03e40cf` | 4.2–3. Match relative actions against the document base, preserve choice groups and multi-selects, read form attributes directly and serialize every successful GET value. |
| `8c0d050cc673042f93741f8f2acadb4beb82ef08` | 3. Fence partial replies by page and conflicting names. Publish one terminal state. Handle an explicit same-origin redirect without resending a command. |
| `d65031d8317e9e54594fb94320dbd80f8e228bd0` | Secondary 6. Resolve the same inherited endpoint on intent and navigation. Exclude same-document fragment changes. |
| `c8c9198d89421a3190f03df775becb3916ad5422` | 5. Track native entries sharing a view, recover missing traversed regions and failed page reads at the visible URL, and avoid late scroll writes on keep-position swaps. Includes the explicit base URL type needed after extracting the shared helper. |

The history policy has its own module. The client directory contains 11 direct
children. Its largest file is 184 lines. Public entries, server code and server
tests, shared versions, catalog, locks, CLI, host and later slices are unchanged.
No remote write, full CLI E2E, Docker, or merge verification was performed.

## Redirect dependency still open

The review suggested manual or same-origin automatic redirect handling for raw
command responses. The browser experiment below used an actual loopback Fetch
POST with FormData and `mode: 'same-origin'`. The handler recorded the method on
the first endpoint and on its Location target. No request went to an external host.

| Browser redirect setting | HTTP 302 and 303 | HTTP 307 and 308 |
| --- | --- | --- |
| `manual` | `opaqueredirect`, status 0, no Location | Identical opaque response |
| `error` | Fetch rejected, one POST | Fetch rejected, one POST |
| `follow` | One POST then GET | **Two POSTs** |

The client keeps `redirect: 'error'` on writes. Browser code cannot distinguish
these raw responses safely. A partial-command handler can instead send HTTP 204
with `Fresh-Redirect` holding a relative or same-origin destination. The client
resolves it against the command response URL, rejects foreign origins, credentials
and non-HTTP(S) schemes, and performs a document GET only for a connected and
current submission. A document redirect conflicts with the whole document.
Ordinary partial responses still accept an independent sibling read.

**Integration requirement for the server owner.** Translate a managed POST's
same-origin 302 or 303 to that explicit response at the server response boundary.
Keep ordinary document redirects native and exclude 307 and 308 from this
conversion. Validate a real redirecting handler through the combined stack.
The committed test supplies the explicit handoff at the fixture endpoint.
Raw redirects remain fail-closed, with an uncertain state, on this client-only
stack. No claim that the two branches together have been verified.

## Other boundaries

- Only a matching target can trigger module revival. Inline binding evaluation
  failures reject immediately. Malformed inline syntax can bypass both the module
  wrapper and script error event. A 15-second deadline releases the node, listeners
  and pending form even then. The dedicated diagnostic page asserts the browser's
  actual SyntaxError and advances its clock to exercise the deadline. No global
  exception suppression, eval or blob loader is installed.
- Server-owned hidden, file and password fields are excluded from edit retention.
  An ambiguous action match is skipped. Terminal events use `complete`, `invalid`,
  `uncertain` or `superseded`. Network interruption remains uncertain and never
  starts another command.
- Secondary 8 is measured in the [evidence](./evidence.md). The client still loads
  navigation eagerly. No new client chunk policy or S7 budget claim is included.
  Server-side Suspense, stream and head recovery and request-header semantics
  remain in the server owner's lane.

## Rollback

Revert the six implementation commits in reverse order on an integration branch.
If the server handoff has also landed, coordinate rollback of that response
contract. There is no storage migration. Re-run the five browser files explicitly
and the frozen package tests.
