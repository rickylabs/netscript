# Fresh UI browser evidence

This harness runs the real scaffold gallery through Chromium at 390 and 1280 CSS pixels in light
and dark mode, with Studio Utility as the scaffold default and explicit NS One token/component previews (20 cases). Each route must return HTTP 200, show its heading, stamp language/scheme/density/flavor, hydrate the scheme island, and let
keyboard users reach and activate its theme toggle using Tab, Enter and Space. It captures a
full-page PNG and attaches the complete axe report. Serious/critical findings must match the exact
reviewed S0 baseline; this is not a claim that today’s gallery is axe-clean. CI uploads screenshots, traces on failure,
HTML/JSON reports, and a durable command receipt.

The existing `packages/fresh` browser lane continues to test runtime behavior through
`@playwright/cli`. This separate Playwright Test runner owns the design matrix and axe integration.
It does not need a database, service or Aspire host.

From the repository root, generate a local-source app:

```sh
deno run -A --frozen packages/cli/bin/netscript-dev.ts init fresh-ui-browser \
  --path .llm/tmp/s0/scaffold --app-name dashboard --db none \
  --no-aspire --no-git --editor none --ci --yes
deno run -A --frozen packages/cli/bin/netscript-dev.ts ui:add theme-previews \
  --project-root .llm/tmp/s0/scaffold/fresh-ui-browser/apps/dashboard
```

Then run from this directory:

```sh
npm ci --ignore-scripts
npx playwright install --with-deps chromium
npm test
```

Playwright reinstalls Message and Markdown with `ui:add --force` into the owned test scaffold before starting its dev task,
verifies that both use the same `highlight.js` `^11` import mapping, and stops the server afterward.
It also writes a controllable `users` query client and contract, then runs the real
`ui:add page query-fixture --island --no-nav --force`, so the app serves a generated data page.
The harness registers its browser-only modules as lazy imports in the generated app's `client.ts`
so Vite discovers their dependencies during the initial scan. After all fixture changes it runs
`deno install` at the generated workspace root and starts `deno task dev` with `DENO_FROZEN=1`.
The full matrix has 76 tests: 20 route/axe captures, 12 navigation cases, four island hydration
cases, four stable-fingerprint reorder/collision cases, four CodeBlock
re-render cases, eight Badge CSS cascade/fallback cases, eight Avatar fetch-count cases, eight generated-query DOM contract cases, four cached-failure cases and four generated-route cases. The DOM contract cases mount the generated
page island and the complete canonical resource island/loader (the same people/users/partial
plan as scaffold.runtime), use the real public query singleton, and execute the same observation expression
as the full runtime probe. Successful object/list/empty/null/scalar payloads count; loading,
errors, unrelated markup and an absent list query do not satisfy the complete contract. The
cached-failure cases mount a successful load and then a failed prefetch without clearing the shared
client: the alert must render with none of the cached rows, and a retry must show the skeleton and
then only the rows it fetched. The
generated-route cases load `/query-fixture`, whose server prefetch fails after a delay: the page
must still render the destructive alert, a keyboard retry must show the loading skeleton (cards
below 44rem, bones at least 1.3:1 against their surface) and then the rows, with minor-unit amounts
formatted as currency. The CodeBlock fixture mounts the installed Message in Chromium and counts calls
to the real highlighter across streamed text, filename, code, language and mount changes.
Unknown-language and plain text remain escaped, and the clipboard retains the original code.
External-server mode skips these twenty component/query cases because it cannot install the fixtures.
The Badge cases load the actual registry stylesheet in Chromium with deliberately distinct token
colors. They verify all seven variants under all three Utility selectors and the info fallback
under legacy theme selectors; a late generic paint override or a solid secondary text fallback
must fail the computed-style assertions. These isolated CSS cases also run in external-server mode.
Avatar cases server-render the actual registry component through Deno, deliver its markup and
stylesheet together on initial navigation, and count intercepted image requests. Utility must
make zero photo requests; visible NS One must make one. A visible control image proves network
observation, and switching the hidden Avatar to NS One must load that same deferred image once.
These cases also run in external-server mode; removing loading=lazy must fail only Utility cases.

The design routes are intentionally excluded from
production builds, so use development mode. A startup failure or missing browser fails the run.
The test runner never reuses an unrelated server.

## Point it at another app

| Environment variable | Meaning |
| --- | --- |
| `FRESH_UI_APP_DIR` | App directory, relative to this directory or absolute; must have a `dev` task |
| `FRESH_UI_BASE_URL` | Already running app; disables server startup and shutdown |
| `FRESH_UI_ROUTES` | Comma-separated app-relative paths; defaults to `/design/tokens,/design/components,/design/tokens?preset=studio-utility,/design/tokens?preset=ns-one,/design/components?preset=ns-one` |
| `FRESH_UI_PORT` | Port for an owned local dev server; change it if the default is busy |
| `FRESH_UI_OUTPUT_DIR` | Capture/report directory; defaults to ignored `test-results/` |
| `FRESH_UI_AXE_STRICT` | Set to `1` to require zero serious/critical axe findings |

For example, set `FRESH_UI_APP_DIR` to a different generated app, or export `FRESH_UI_BASE_URL` and
`FRESH_UI_ROUTES` to inspect routes in an app that is already running. Routes must expose the same
accessible theme control for the keyboard contract. Change `settings.ts` to extend the viewport or
theme matrix; change `tests/design.spec.ts` to add another interaction contract. Dependencies,
including the axe adapter's Playwright peer, are pinned in package-lock.json.

## Dependency ownership

This private npm project and its package-lock.json are separate from the Deno workspace. Dependabot
owns `/tools/fresh-ui-browser`; paired Playwright and axe pins update together, retaining exact
versions. An axe engine update intentionally trips the reviewed baseline engine-version contract.
Re-review that baseline through its owning process rather than silently accepting a new engine.

From the repository root, select the owning project explicitly:

```sh
deno task deps:census --project tools/fresh-ui-browser
deno task deps:latest --project tools/fresh-ui-browser
deno task deps:outdated --project tools/fresh-ui-browser
deno task deps:why --project tools/fresh-ui-browser playwright-core
deno task deps:audit --project tools/fresh-ui-browser --fail-on-find
```

Census reads the manifest and v3 lock directly. Freshness uses `locked-stable`: compare locked direct
dependencies with the existing stable-channel resolver. It covers direct declarations, not transitive
freshness or semver-wanted upgrades. Native `npm outdated` can report an empty result on a cold project,
so it cannot prove lock-only freshness. Provenance uses native lock-only `npm ls`; audit uses native
`npm audit` with development dependencies included and reports its covered package count. Neither
command installs dependencies or rewrites the lock. Source-based dead-import inference and
`deps:prod-install --project` are unsupported for this development-only tool. Default workspace
reports announce this separate scope; census also inventories it.

Selected-mode exits: 0 for a completed report, 1 for opted-in behind/advisory findings, 2 for invalid
selection/usage or unsupported production install, and 3 for operational/lookup/lock failures. A failed
lookup never means up to date. Root tests inject processes and lookups; native probes belong in run
evidence. The contributor entrypoint is `.llm/tools/deps/standalone-projects.ts`.

## Before screenshots

S0 captures screenshots as review evidence; it does not fail on pixel differences. A future pixel
comparison gate must generate its expected images inside the same pinned CI image as its tests.
Local Linux captures and CI captures have separate provenance and may differ in font rendering.

## Component gap keyboard suite

The S3 suite bundles real Preact component sources and serves an isolated fixture. It runs actual
keypress/focus/value assertions at 390 and 1280 pixels in light and dark, and requires zero
serious/critical axe findings on new fixtures. It preserves the gallery allowance baseline.
Run from this directory:

```sh
npx playwright test --config gap.playwright.config.ts
```

Each run rebuilds the current fixture and component sources before starting the server. Bundling
failure fails the suite; an existing `test-results/gap-fixture.js` is overwritten.
The bundle config uses automatic Preact JSX; the package's server precompile setting emits classic
calls under the current experimental Deno bundler. Its npm imports match the root catalog. The
fixture server binds loopback and Playwright owns shutdown. Install Chromium's libraries with the
normal Playwright setup above. Minimal workers may reuse project-managed libraries through a scoped
`LD_LIBRARY_PATH` for the npm run.

`gap-tests/actions.spec.ts` names the scenarios declared in
`packages/fresh-ui/tests/contracts/utility-actions.tsx`. New categories add their own spec and real
fixture cases.

`gap-tests/foundations.spec.ts` loads `/?fixture=foundations`, which renders only the real
`SidebarShell` and `SidebarToggle` owners around Button, Spinner and Icon fixtures; the drawer's
fixed layout and scroll lock would otherwise affect the shared fixture page. It checks the closed
drawer is inert and skipped by Tab at 320 and 390 pixels, keyboard open, Escape and backdrop focus
return, Tab-out never focusing a covered control, toggle unmount and route-transition cleanup,
desktop resize, a busy Button keeping focus, width and label position under real repeat clicks and
blocking implicit form submission, forced-colors spinner contrast, a visible geometric `info` dot,
and icon strokes rasterized at 14, 16, 20 and 24 pixels against a scaling-stroke control.

`gap-tests/toast.spec.ts` loads `/?fixture=toast`, which mounts the real Toast island alone; its
fixed position and patched timers would otherwise affect the shared page. With animations disabled
and Playwright's clock paused, a second dismissal after the exit fallback is armed must not cancel
it. Unmounting mid-exit must release the exit timer and the `animationend` listener. A 30 ms app
animation on the wrapper, a same-named animation on a pseudo-element and a bubbling child
animation must not end the toast before its own exit animation does.

`gap-tests/link-preview.spec.ts` loads `/?fixture=link-preview`. The pages behind its links are in
`gap-linked-pages.ts`, which counts who asked for each of them, so a test can prove that a click
makes no request of its own. Each test has its own key in the address and its own count.

`gap-tests/floating.spec.ts` loads `/?fixture=floating&preset=<theme>`, which mounts a hover card, a
menubar, a context menu and a popover in the CSS of one theme. `gap-preset-build.ts` writes that CSS
for all themes before the server starts. The spec compares the surface of the four parts, checks
where each menu opens and how a long one scrolls, and reads focus, disabled rows, forced colors and
motion.

`gap-build.ts` also server-renders that page (`gap-ssr.tsx`). `/?fixture=foundations&ssr=1` serves
the server markup and hydrates only `[data-island]` roots from their serialized props, as Fresh
does; `&hydrate=off` omits the script. The spec uses it, with the script withheld or held back, to
check the drawer before hydration at 320, 390 and 1280 pixels and an `IconProvider` across the
island boundary. Screenshots under `test-results/gaps` are local review evidence. This is a separate
local gate; the default gallery CI config does not run it implicitly.

To save a new, dated baseline after a successful run:

```sh
npm run baseline
# Or choose an explicit new destination:
npm run baseline -- baselines/my-reviewed-before
```

The command runs the full matrix, requires every case to pass and all screenshots to exist, and
copies only those PNGs plus a manifest containing the source commit and browser/environment
versions. It refuses to overwrite an existing baseline. Normal `npm test` only writes ignored
results; it never rewrites the committed before images. Review every PNG change in a PR.

## Theme of the documentation

These tests open one page with every state of the components that the theme `netscript` draws. They
run in light and dark at 390, 1024 and 1440 pixels, and at 125 and 150 percent zoom. Run from this
directory:

```sh
npx playwright test --config theme.playwright.config.ts checks
npx playwright test --config theme.playwright.config.ts pictures
```

`checks` needs no picture and runs in CI. It measures:

- Raised surfaces: none inside another, the states of a split button, the sides of a chosen card,
  and sharp edges at each zoom.
- Focus rings, read-only fields, and an area of 44 pixels for every control under a finger.
- Movement: none with reduced motion, and 80 milliseconds for a press.
- High contrast: borders in place of the sides, and the signs of checkboxes, loading buttons and
  chosen cards. Paper has no sides.
- axe, which must find nothing.

`pictures` compares each family with `baselines/netscript/`. Run it on your machine, because another
machine draws text in a slightly different way. Add `--update-snapshots` after a change of the theme
and look at every new picture.

`theme-build.ts` writes the page and its styles. It joins the style files of `style-netscript` to the
component styles in the way the installer does.

## Evidence and negative controls

The `fresh-ui-browser` CI job is selected by the existing `freshUi` classifier flag. Harness changes,
Fresh runtime changes, gallery app templates and their embedded assets all schedule it. Existing
package type-check, lint, lock regression and clean-worktree gates remain in place; package tests
and read-only token freshness are also required. Freshness runs before token generation can repair
an edit.

The token test in `packages/fresh-ui/tests/token-build.test.ts` verifies that hand edits and missing
artifacts fail without being repaired, and that a frozen build recreates all three artifacts.
`FRESH_UI_AXE_NEGATIVE_CONTROL` accepts `new-rule` (unnamed button), `new-target` (low-contrast text
under an already-known rule), `duplicate` (an extra copy of a scanned blocking node), and `stale`
(one fewer scanned blocking node). These deliberately make the same validator fail; use a
comma-separated list to exercise them in one server lifecycle. Never set it for normal captures.
`accessibility.contract.ts` also proves the multiset contract with deterministic fixtures.

Set `FRESH_UI_CODE_NEGATIVE_CONTROL=1` and run `npm test -- --grep "CodeBlock memoizes"`
to remove memoization from the generated fixture copy. All four unchanged call-count assertions
must fail. A subsequent normal run reinstalls the original registry component. This control never
changes repository source, and baseline recording rejects it. The fixture and its assertion live in
`fixtures/code-block-rerender.ts.template` and `tests/code-block.spec.ts`.

## Existing accessibility findings

`axe-baseline.json` records exact rule/impact/target counts for each route, theme and width. Every
rule still runs against the whole page; no subtree or rule is disabled. New targets under known
rules, extra copies, and new rules all fail. Missing or decreased counts also fail until the
allowance is lowered in a reviewed commit, so a resolved issue cannot silently return. Routes not
in this baseline have zero allowances. The engine version is checked at runtime, and the baseline
records source commit and Chromium provenance. Full plain `axe.json` reports, including minor and
moderate findings, are included in CI artifacts.

### Stable fingerprints

A fingerprint is `[rule, impact, target]`. Axe tells identical siblings apart with positional
selectors such as `:nth-child(2)`, so a raw target changes whenever the gallery reorders. Before
verification, the spec replaces each positional segment of a target with the element's stable
identity, read from the live page. The identity is its tag, then:

1. its S3 part attributes, `data-scope`, `data-part` and `data-slot`, in that order;
2. its first item attribute: `id`, `data-registry-item`, `data-value`, `name`, `href` or `for`.

Text is never part of a key, so editing copy, timestamps or an icon inside a part cannot rename a
finding. An element with neither part attributes nor an item attribute fails and names the
attributes to add. Repeated parts such as rows or sidebar sections need an item attribute, usually
`data-value`, to tell them apart.

For example, `.ns-data-table__row:nth-child(1) > .ns-badge` becomes
`div[data-scope="data-table"][data-part="row"][data-value="web-frontend"] > .ns-badge`. When the
item attribute is short, axe often keys on it directly, for example
`div[data-value="web-frontend"] > .ns-badge`. Segments without a position stay exactly as axe
reported them, and the attached `axe.json` keeps both the raw `target` and the `stableTarget`.

The contract fails closed. It fails when a positional target crosses a frame or shadow root, uses
a descendant or sibling combinator, or matches anything other than exactly one element. It also
fails when an ancestor has no stable identity, and when the stable target selects any node other
than the scanned one, such as an identically labelled passing sibling. That way an allowance cannot
move to a different node. A key that is still positional fails. Two distinct scanned nodes that
resolve to one key are a **selector collision** and fail too, rather than merging their counts. The
same node reported twice is still an increased count. Schema 2 baselines must contain no positional
key, only serious/critical impacts, positive counts and a recorded debt owner for every rule. Frame
and shadow-root targets are valid keys. Both the spec and the recorder check this. `accessibility.contract.ts` proves each of these
cases deterministically, and the gallery spec repeats reorder, growth and collision against real
axe output in Chromium.

The existing serious `color-contrast` findings affect token specimens, badges, destructive
controls, form errors and navigation labels. They belong to the **tokens v2** slice of #2412. The
existing critical `aria-required-children` and serious `listitem` findings occur in the components
gallery’s **DesktopTrayMenu**; they belong to the epic’s component accessibility slice. The exact
case/target inventory is the baseline, not a rule-wide exemption.

When a later slice fixes these findings, generate a candidate from a complete normal run (which
may fail solely because the old allowance is now stale):

```sh
npm run baseline:axe -- test-results/results.json candidate-axe-baseline.json
```

The command requires a new output path and complete matrix, rejects negative-control results, and
writes a candidate marked pending review. Review all changed rule/target/count entries, update
provenance and debt notes, then replace `axe-baseline.json` in the same reviewed change. Normal
tests never update it. Use CI’s downloaded report and case directories when Linux font/rendering
inputs differ; the recorder supports relocated artifact paths.

Upstream references: [Playwright accessibility testing](https://playwright.dev/docs/accessibility-testing)
and [screenshots](https://playwright.dev/docs/screenshots).

The matrix changes data-scheme through the keyboard while retaining data-theme as the language.
Studio Utility is the scaffold default. Navigation tests leave an NS One preview for the configured
Utility pages, then use browser Back to restore the preview, fonts and stylesheet. The Utility
query matching the configured default must not add a duplicate preview stylesheet. NS One's old
scheme aliases are tested with its stylesheet alone in a temporary iframe, matching a legacy
consumer rather than mixing them with the new default's base CSS. It reads `--ns-bg`/`--ns-fg`,
requires distinct opaque light/dark colors, and proves disabling the stylesheet changes the result.

Utility routes have zero contrast allowances. The components gallery retains only its existing
DesktopTrayMenu semantics debt. Explicit NS One previews retain their exact reviewed legacy
findings. Specimen captions use readable neutral surfaces without changing swatch values. Original
S0 screenshots remain untouched.

## Variant migration parity

`render-variant-cases.mjs` renders 188 cases from a supplied Fresh UI source root, including every
migrated modifier family, native disabled/error/checked combinations, both toggle islands and the
app shell, selection toolbar, command palette and an open ActionMenu. Native popovers are promoted to the top layer before measuring floating position. `variant-parity.ts` compares baseline and migrated HTML with their actual registry CSS
the shipped base tokens, and identical Studio Utility token bytes. Floating geometry and stacking order are included in computed comparisons. It measures computed styles in rest, hover, focus and
pressed states, at 390/1280 in light/dark, and also requires identical full-page PNG bytes. It
records input hashes, the browser version, comparison counts, differences and screenshot hashes in `parity.json`.
The runner closes its browser on success and failure.

For a replay, extract the chosen baseline with `git archive` into project run evidence, render it
and the current package to separate JSON files, then run:

```sh
node tools/fresh-ui-browser/variant-parity.ts \
  <baseline-fresh-ui-root> packages/fresh-ui \
  <before.json> <after.json> <utility-token-output.css> <artifact-directory>
```

Both captures must use the package's same JSX precompile options. For an archive outside the
workspace, place an isolated Deno config beside the archive, copy `compilerOptions` from
`packages/fresh-ui/deno.json`, and use `variant-parity.imports.json` for its imports. Resolve those
imports to the already-installed versions from the workspace lock; cached-only replay can use
`--no-lock --cached-only` without changing a repository lock. Merely selecting a workspace member's
config does not apply its compiler options to an external archive. Classic JSX and precompile
serialize numeric inline line-height differently, so comparing them produces false differences.

Supply the Studio Utility CSS returned by `buildTokens({ preset: 'studio-utility' })` to both
captures. The renderer never changes token values, baseline sources, snapshots or a repository
lockfile. The S3 run record contains the measured result; screenshots are project artifacts.

Resolve the package self-import `@netscript/fresh-ui/interactive` to the corresponding source root
for each capture, and copy the workspace catalog when the isolated config needs it. A baseline
capture must use its own headless runtime, never the migrated runtime.

For the app-copy migrator itself, `render-migrated-css.ts` builds a CSS-only fixture from the same
baseline using the actual CLI transformer. Run it with `deno run -A --no-config --no-lock
--cached-only --node-modules-dir=manual` (the browser tool directory owns a separate npm config),
then supply that fixture as the after-root to `variant-parity.ts` with migrated HTML. This checks
the CLI's selector mapping independently of the authored component CSS. Preserve both parity
reports and their input hashes.

S3 date-control fixtures use the public package runtime entry. `gap-build.ts` derives
the workspace dependency catalog into ignored `test-results/gap.bundle.deno.json`
before every browser run, then bundles current source. It never modifies a lock
or maintains a second catalog. Use that generated config for scoped fixture type
checks after building. Native modal boundary tests allow Chromium's BODY sentinel
when focus visits browser chrome, require re-entry into the dialog, and prove
background controls cannot receive focus while `:modal` is active.

The dedicated touch-light-390 project runs the @touch HoverCard disclosure case
with hasTouch=true. Desktop projects exclude that device-specific case and keep
the full light/dark390/1280 matrix. A tap toggles from its pre-interaction state;
mouse hover previews and a following click deliberately closes the preview.
