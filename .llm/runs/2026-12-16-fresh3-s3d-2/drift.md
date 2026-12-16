# S3d-2 live graph, negative controls and deferred work

The RFC expected 24 total paths in one slice. The inventory needed two
local steps, 23 and 10 including validation records. The harness has seven
files instead of five. A small launcher keeps the browser export condition
out of server resolution and a real route owns server-side query seeding.
They sit outside the workspace and are invoked explicitly. Deno warns that
it ignores the parent config as expected.

## Inputs

The temporary app derives local imports from declared workspace exports.
Deno's automatic package discovery otherwise pulls in the member's catalog
and Preact 10 imports. An explicit import map and isolated frozen lock keep
the live UI sources on 11. The CLI still emits Preact 10 by default. Only
the temporary consumer's map changes after copying, leaving the copied
source and the original install command intact. No Fresh 2 scaffold
package.json overrides or root catalog migration.

| Dependency | Member | Isolated |
| --- | --- | --- |
| Preact | 10.29.8 | 11.2.0 |
| preact-render-to-string | 6.8.3 | 6.8.3 |
| @preact/signals | 2.11.4 | 2.11.4 |
| @preact/signals-core | 1.14.5 | 1.15.0 |
| @modelcontextprotocol/ext-apps | 2.0.4 | 2.0.4 |
| @modelcontextprotocol/client and core, reachable via A2UI | 2.4.0 | 2.5.0 |
| pkce-challenge | 5.0.1 | 5.0.2 |
| clsx | 2.1.1 | 2.1.1 |
| tailwind-merge | 3.7.1 | 3.7.3 |

Inspected active deno info modules and their npm edges. Vite 8.4.1, Nitro
3.0.261103-rc and Rolldown 1.3.4 build the fixture. TanStack react-db
0.5.12 uses DB 0.15.2 and Preact Query uses Query Core 5.108.4. React
19.3.1 is an installed npm peer. The temporary app maps react and its JSX
runtime to Preact compat and the Preact JSX runtime. Both emitted graphs
use Preact 11.2.0. The private lock contains no Preact 10 or Vite 7.

Extending the original three-suite run exposed an additional direct
renderer specifier in data-grid, docs-navigation and resizable. A frozen
trial refused the missing range. Deno generated exactly one additional
line for ^6.7.0 pointing to the existing 6.8.3 and 11.2.0 peer. Both
library locks remained byte-identical to the integrated base.

## Counterexamples and limits

- Both graphs accepted the four valid controls and rejected all six invalid
  calls. These checked Select role, Switch role and type, Spinner role,
  missing Toc.Item href and a conflicting Toc.Item role.
- Without the explicit browser export, the Fresh managed-cache fallback
  chose pkce-challenge's Node CommonJS entry and the client guard rejected
  node:crypto. The fixture resolves the actual browser export via Deno's
  browser condition only for that client edge. Applying the condition to
  the whole builder also broke SSR's renderToReadableStream import. General
  browser-condition resolution remains a runtime integration concern.
  The server-only guard and runtime code are unchanged.
- Removing the React aliases in a disposable app failed the client bundle
  check for missing Preact compat. An independent throwaway build swapped
  hydrate for render at the client island call. The deployment started
  but Chromium found focus with an empty draft and selection [0, 0].
  No source transform or fallback is in the committed harness.
- The independent eighth browser suite used the CI-pinned @playwright/cli
  0.1.17 installed offline in scratch. First launch reported no usable
  Chromium OS sandbox. Scoped PLAYWRIGHT_MCP_SANDBOX=false to that process
  with the supplied shell and an isolated daemon directory. Playwright Core
  also uses its default headless launch settings. MCP iframe sandbox and CSP
  were enforced. The older suite reported Deno's legacy abort warning.
- An extra type-only probe of 69 JSX and runtime test modules required
  @std/path 1.1.6 for utility-prose in its own scratch map and lock. It
  passed after adding that mapping. Those extra contracts include a fixture
  that creates a separate Preact 10 consumer. They are outside the 48
  executed suites on 11. The full member suite runs on 10.
- Supplemental combined doc lint on the 12 TS/TSX exports returned 1 with
  the same 346 findings as S3c-2, 242 missing JSDoc and 104 private references.
  Byte-identical transcript SHA-256
  `9b2c538a52865f497e5ab883133de74e4b1dca2ca106ac2cf8e3adbd6ecdcd4f`.
  Vite reported TanStack module-level directives and a large fixture chunk.
  The quality gate also emits pre-existing warnings.

The catalog cutover, shared scaffold changes and full Fresh browser matrix
remain later work. No full CLI E2E, Docker, Aspire, website, benchmark,
release, CI, branch protection or remote write in this run.
