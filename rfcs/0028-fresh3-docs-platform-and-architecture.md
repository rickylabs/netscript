---
rfc: 0028
title: Fresh 3 documentation platform, 1:1 parity, and architecture evolution
status: Accepted
authors: ['@rickylabs']
created: 2026-12-21
accepted: 2026-12-21
supersedes: 0026
tracking-issue: https://github.com/rickylabs/netscript/issues/3192
target-milestone: Docs & Quality
---

# Fresh 3 documentation platform, 1:1 parity, and architecture evolution

## Summary

`docs/site/` is the permanent source of truth. This RFC supersedes
[RFC 0026](0026-presentation-docs-grading-and-landing-revamp.md) and cancels the `docs/content/`
rewrite. In Phase 1, the Fresh 3 app in `apps/docs/` must reproduce the site 1:1 at
`/next/preview/`. Phase 2 changes how readers discover and learn NetScript only after parity passes.

## Motivation

A change to an RPC contract can affect a service example, the SDK reference and a page loader in one
pull request. RFC 0026 (#3067) kept feature authors updating the live examples while the rewrite
moved the material into a smaller set of pages. The two trees receive different changes.

The following counts come from the tracked files on `next` at
[`8d191f55d`](https://github.com/rickylabs/netscript/commit/8d191f55d8c240d7a64884dff40c986e8a191b20)
and the last 15 commits touching each tree.

| Tree            | Markdown files                                                          | Changes in those 15 commits                           |
| --------------- | ----------------------------------------------------------------------- | ----------------------------------------------------- |
| `docs/site/`    | 239 outside `_plan/`, 234 after excluding private and asset directories | 14 feature or maintenance changes and one docs change |
| `docs/content/` | 32                                                                      | 14 docs rewrite changes and one feature change        |

Run `git log -15 --oneline 8d191f55d -- docs/site/` and repeat for `docs/content/`. The reference
hub (#3165) is the docs change in the first list. The RPC migration (#3184) is the feature change in
the second. The SDK hydration change (#3189), for example, reached only the first of these trees.

The
[coverage map](https://github.com/rickylabs/netscript/blob/8d191f55d8c240d7a64884dff40c986e8a191b20/docs/content/_data/coverage.json)
records a decision in `to` for each page or section that the rewrite has assigned, merged or
dropped. Of 1,798 rows, 1,632 remain unmapped. Seven explicit drops count as decisions. Counting
rows without a `target` would include those drops.

| Source prefix   | Rows without a decision | Total rows |
| --------------- | ----------------------: | ---------: |
| `tutorials/`    |                     331 |        331 |
| `web-layer/`    |                     195 |        205 |
| `services-sdk/` |                     129 |        134 |

A successful click in the preview can conceal a missing page. In `apps/docs/`,
`content/explorer-graph.ts` builds guide addresses against the parent of the preview and
`islands/SystemExplorer.tsx` uses those addresses. `tasks/search.ts` adds hits from the current
site. `tasks/fresh-ui.ts` sends token contract links there too. A reader can finish a task on
`/next/` while the preview lacks the guide. The new gate checks the destination of each action.

## Guide-level explanation

### Update a feature once

Edit [the page builder guide](../docs/site/web-layer/builders.md) in the pull request that changes a
builder. Keep the examples and links to related guides in that file. Both builds pick up the edit.
The same heading opens under `/next/web-layer/builders/` and `/next/preview/web-layer/builders/`.
These paths are relative to the Pages project root, `/netscript/`.

Add a component to the Fresh UI registry and its reference and examples appear in both builds. A
reader who finds it through search, follows a link from System Explorer or opens its Markdown copy
stays on the selected site. There is no second contents list to edit.

### Build the documentation theme

Open `/create/` with no saved selection. Start with `studio-utility`, the
[default preset](../tools/docs-site/fresh-ui/catalog.ts). Set the navigation colours, starting
scheme and error colours (#3140), the charts and icons (#3178), and the corners, density, shadows
and borders (#3182). Use **Download JSON** and **Import** to review the settings (#3146).

Commit the exported v2 [`ThemeDocument`](../packages/fresh-ui/src/tokens/theme/theme-document.ts) as
the editable theme source. It records `version`, the starting `theme` and the changed `settings`.
From the app, apply the file with the same command a reader uses.

```sh
netscript ui:apply --preset theme.json
```

Keep the official `N NetScript` vector mark and wordmark in
[`apps/docs/components/logo.tsx`](../apps/docs/components/logo.tsx). The app owns the reading width,
table of contents, Explorer and benchmark layouts, and editorial diagrams. Regenerating the theme
must leave these files intact.

## Reference-level explanation

### Order of implementation

| Phase | Work                                                                                           | Evidence required to advance                                                                  |
| ----- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 0     | Record this decision, supersede RFC 0026 and the rewrite plans, archive the two Docs v2 boards | Linked records and a review of the retained design sources                                    |
| 1A    | Upgrade `@netscript/fresh-ui` and export the docs theme through `/create/`                     | A clean generated app reproduces the theme in both schemes                                    |
| 1B    | Compile `docs/site/` to a typed manifest and render it with Fresh 3 through one URL resolver   | A complete preview build after the first end-to-end example passes                            |
| 1C    | Require the parity gate and its negative controls                                              | Passing report for the same commit and verification of the deployed `/next/preview/` artifact |
| 2     | Change discovery and worked examples in `docs/site/`                                           | Existing deep links, content coverage and feature checks still pass                           |

### Phase 0. Research and design records

Retain the [content study](../docs/site/_plan/12-content-study.md),
[craft list](../docs/site/_plan/13-craft-list.md) and
[engine plan](../docs/site/_plan/16-docs-engine-plan.md) for their measurements and examples. Their
rewrite schedule, page quotas, mandatory block roles and instruction to remove `docs/site/` expire
with RFC 0026.

In [the NetScript Figma file](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26), retain `Cover`,
`Brand`, `Foundations`, `Icons and marks`, `Components`, `Charts`, `Illustrations`, `Docs screens`
and `Workbench`. The two screen-by-screen Docs v2 boards (`Docs v2 · Screens` at `388:4355` and
`Docs v2 · Illustrations` at `404:19408`) are archived under `─── Archive ───` at Figma checkpoint
[`2435431802944411720`](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26/NetScript-Brand-Web-Documentation?version-id=2435431802944411720).
Screen-by-screen coverage of the abandoned rewrite no longer gates implementation.

### Phase 1A. Shared components and theme selection

Implement reusable behaviour in [`packages/fresh-ui/`](../packages/fresh-ui/) and consume it through
the registry and the package's interactive primitives. Keep documentation data and routing in the
app.

| Shared surface                     | Behaviour to verify                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `SidebarShell`                     | Deep folder navigation, current branch expansion and mobile navigation that returns focus to its trigger            |
| `Sheet` and `Dialog`               | Usable server-rendered content with progressive enhancement for bottom sheets, focus, dismissal and scroll handling |
| `CodeBlock` and `Tabs`             | Syntax roles, accessible tab selection, copying and hooks for type cards on hover, focus and touch                  |
| `CommandPalette` and `Combobox`    | Keyboard search, lane filters, result announcements and empty states                                                |
| `Button`, `Card` and `Alert`       | Focus and disabled states, card spacing and readable callouts in both schemes                                       |
| `Breadcrumb`, `Kbd` and `FileTree` | Long paths, shortcut labels and tree indentation at narrow widths                                                   |

Select CSS by the components and theme the app uses. Include dependent tokens, both schemes and
styles needed after an interaction. Remove `ONE_THEME` and recursive `removeUnusedValues` in
`apps/docs/tasks/styles.ts` and the selector rewriting in `apps/docs/tasks/benchmark-styles.ts`. An
app must be able to obtain the same CSS through the supported build path.

Apply the committed JSON to a clean generated app with the same registry components. Compare the
computed token values and the rendered states of each shared component with the docs in light and
dark mode. Reapply the document in the docs app and check the diff. Any unexplained difference or
overwritten app edit blocks Phase 1B.

### Phase 1B. Content compiler and renderer

Keep [Lume and Vento](../docs/site/_config.ts) as the build-time content compiler. The 234 public
Markdown sources sit alongside four public Vento templates and five `.page.ts` generators. Of the
Markdown and Vento sources, 176 select `[vento, md]`. They use the authoring surface of 23
`docs/site/_components/*.vto` files. The public sources contain 654 component calls, counting 437
`comp.name` calls and 217 opening `comp` blocks once each.

Run all five generators. Derive [component pages](../docs/site/design-system/components.page.ts)
from [the registry](../packages/fresh-ui/registry.json) on every build. The
[catalog filter](../tools/docs-site/fresh-ui/generate.ts) selected 117 items at
[`adc57f381`](https://github.com/rickylabs/netscript/blob/adc57f3816bcaf1dfb9542cd93cc5bf5fc61fc37/packages/fresh-ui/registry.json),
105 components and 12 blocks. The next commit, `8d191f55d` (#3191), removed `chart`, `chart-block`
and `donut`. The same filter then selected 114 items, 102 components and 12 blocks.

Keep [xref resolution](../docs/site/_data/xref.ts), Markdown alerts, the shared renderer for
`fileTree` and fenced `tree` blocks, and [Markdown extraction](../docs/site/_plugins/ai-tooling.ts)
in the compiler. An unknown cross-reference still stops the build.

The compiler emits a typed build manifest. The following fields define the boundary between
`docs/site/` and `apps/docs/`.

| Record         | Required data                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Page           | Unique logical URL, source path or generator, resolved metadata, page kind and indexing policy                             |
| Article        | Rendered article HTML without the site layout, ordered headings with IDs, compiled Markdown and referenced assets          |
| Navigation     | [`navLanes`](../docs/site/_data.ts), folder hierarchy and order, breadcrumbs, previous and next destinations where present |
| Redirect       | Source URL and destination including any fragment                                                                          |
| Non-page asset | Logical URL, source or generated bytes and media type, including example assets and downloads                              |

Reject duplicate destinations, missing outputs and dangling references. Keep the manifest internal
to the build. Feature authors continue to use the same files, front matter and component signatures.

Fresh 3 in `apps/docs/` owns the final HTML and Preact islands. Keep `main.ts` and `vite.config.ts`
as the app and Vite entry points. `tasks/build.ts` starts the built Nitro server, captures each
response through `tasks/built-server.ts` and writes the static site. Keep `tasks/page-weight.ts` on
the captured output. Preserve the typography, contextual TypeScript and TSX highlighting, hover type
cards and mobile bottom sheets. The article must be readable before any island loads.

Build the Pagefind index from the captured pages. Keep exact-name ranking in
`apps/docs/client/rank.ts`, the query study and the export and command readers in
`apps/docs/reference/read-reference.ts`. Remove search backfill. Fresh publishes the Markdown twins,
`llms.txt` and `llms-full.txt` from the compiler output.

Keep the interactive neuronal diagram at `/explore/` and simplify its interface. Remove the filter
buttons and extra toolbar chrome so the graph opens a single preview card for the selected item.
Every card action must link to a real documentation or reference page in the active mount, with zero
dead buttons. System Explorer reads the compiled Markdown corpus from the same build, including
Vento and generated pages. A filesystem scan of raw Markdown would miss both.

Keep the tables and [method section](../docs/site/comparisons/benchmarks.page.ts) at
`/comparisons/benchmarks/#method`. Retain the
[`@netscript/charts` dashboard](../apps/docs/islands/Dashboard.tsx) at `/benchmarks/` as an
additional view. Link back to the method and reconcile the workload, units and receipt for each
series. Separate runs with different conditions.

### URL resolution

Use one resolver for navigation, `xref`, redirects, Explorer, search, agent files, generated
component examples and Theme Builder. Its inputs are the active base URL and a logical destination
relative to the site root. Resolve a relative link against the logical page first. Apply the mount
once, preserving the query and fragment. Leave external destinations intact.

Run the preview compiler with `DOCS_SITE_BASE_URL` set to the full preview base in an isolated
output directory. Never replace strings in HTML already prefixed with `/next/`. For example,
`/web-layer/partials/#definepartial-the-route-in-one-definition` must open under
`/netscript/next/preview/web-layer/partials/` with the same fragment. Check absolute same-origin
URLs and destinations built on interaction as well as static attributes. A missing preview page is a
build failure. No resolver may fall back to `/next/`.

### Phase 1C. Blocking parity gate

Build the live Lume site first and the Fresh preview second from the same commit, with the same
version data and registry inputs. Compare the two outputs independently of the manifest. Publish the
commit, mounts, inventories, exclusions and per-route differences. A missing build or report fails
the gate.

1. **Inventory.** Require zero missing pages, redirects, generated component and block pages,
   examples or assets. Compare redirect targets. List every addition explicitly, including
   `/explore/` and `/benchmarks/`. An addition cannot compensate for a missing route.
2. **Articles.** Compare headings and IDs, prose, lists, code blocks, tables, callouts and diagrams
   in document order. Remove only enumerated presentation elements such as copy buttons, syntax
   spans and layout wrappers. Collapse insignificant prose whitespace. Preserve code whitespace,
   table cells, callout kinds, diagram labels and accessible descriptions.
3. **Links.** Crawl both outputs, follow redirects and exercise generated links in a browser.
   Require zero broken pages or fragments and zero unintended escapes from the preview to `/next/`.
   Check the actual origin and path before normalizing either mount. Record deliberate channel
   switches separately.
4. **Agent files.** Compare the inventory and contents of `llms.txt`, `llms-full.txt` and every
   Markdown twin after normalizing only verified mount prefixes in URLs. Account separately for
   listed additions. A missing example or changed target fails.
5. **Search.** Exercise Pagefind lane filters and replay all 15 symbol and 27 task queries in
   [the study](../apps/docs/tasks/search-study.json) against the built UI. Require each exact symbol
   first and the expected page for every task in the first three results. This raises the
   [current task minimum](../apps/docs/tasks/search-study.ts) from 24 to 27. Every returned
   destination must stay in the preview. The study expects `/upgrade/` for the query `upgrade`. The
   Lume build at `8d191f55d` has no such page. Fill that gap in `docs/site/` and rebuild both sites
   before claiming parity.
6. **Browser and payloads.** Test desktop and mobile in light and dark schemes, keyboard navigation,
   focus return, accessible names, contrast, reduced motion, zoom and article reading without
   JavaScript. Exercise tabs, copy, type cards, search, sheets, theme switching, `/create/` import
   and export, Explorer and benchmark controls. Enforce the existing script, style, font and
   benchmark data limits. Report deferred downloads separately.
7. **Maintenance.** In a disposable fixture, change a feature-owned page and add a registry
   component. Rebuild both sites. Require the new text, component reference, examples, search
   destinations and eligible Markdown twins in both outputs without editing a second index.

Run the following negative controls separately against a passing fixture. Each must fail for the
stated reason. Record the offending route or source and the diagnostic. A green run with a missed
mutation or a failure in an unrelated step invalidates the gate.

| Mutation                                             | Required failure                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------ |
| Remove a heading from a preview article              | Heading or ID missing at its position                              |
| Break an `xref` key                                  | Compiler reports an unknown key                                    |
| Drop a generated component page                      | Inventory names the absent route                                   |
| Point an Explorer action at the parent `/next/` site | Browser reports a mount escape even if the target returns HTTP 200 |
| Omit a code block                                    | Ordered article comparison identifies the missing example          |

[Channel assembly](../tools/docs-site/assemble-channels.ts) currently warns on a failed preview so
`/next/` can still deploy. Keep that protection. Independently require a successful preview build
and an assembly result of `built`. Verify the deployed `/next/preview/` against the tested artifact
by commit and file inventory, then repeat the link and interaction probes there. An absent, stale or
failed preview blocks Phase 2 even when channel deployment succeeds.

Keep `docs:exports-drift`, `docs:snippets`, `docs:copy`, `docs:links`, `docs:accuracy`,
`docs:contract-derivation` and `docs:components:check` active throughout both phases. Keep
`check:source-format` and `check:rendered-output` in [the site build](../docs/site/deno.json).
Parity can reproduce a mistake shared by both builds. These checks still test the source.

### Phase 2. Documentation architecture in `docs/site/`

After Phase 1C passes, completely redesign the landing page (`/`) and reorganize top-level
navigation around the maintainer's seven-page documentation architecture vision and one continuous
application. Start with team members and invitations. Each step links to the existing tutorial,
detailed guide, reference or System Explorer view that explains the next decision. Keep all existing
deep links, guides, tutorials, reference pages and feature-lane CI checks.

#### Maintainable software with AI-assisted development

Start with an engineer reviewing an AI-generated invitation flow without having written every line.
Trace who can send an invitation and where the input is validated. Unconstrained generation can put
the same rule in a page, a client and a handler. A policy change then requires finding every copy. A
harness or skill alone cannot enforce an application boundary.

Show how a SOLID, contract-first framework built on web standards gives engineers and agents the
same places to define the contract, implement it and replace an adapter. Change a field and show the
failing consumer and the check that caught it. Comparisons with NestJS, Next.js and Laravel must use
the same task, cite the implementation and reproduce the result on each side. Apply the
[public writing rules](../docs/architecture/doctrine/12-public-writing.md) to all four frameworks.

#### Abstraction and control levels

The levels describe how much of a decision the application takes over. They are independent of
package layers, application layers and the render layers of a page.

| Level | Choice                          | Example                                                                             |
| ----- | ------------------------------- | ----------------------------------------------------------------------------------- |
| L3    | Use the defaults                | `defineService()` and a six-line `definePage()` definition                          |
| L2    | Configure a fluent builder      | `createService()` and the full `definePage()` chain                                 |
| L1    | Compose factories directly      | `createErrorHandler`, `createRPCHandler`, `createServiceClient` and query factories |
| L0    | Supply the underlying behaviour | Core primitives, ports and adapters                                                 |

The short and expanded pages use the same builder. At L1 the application calls a query factory
directly. In [the SDK's own layers](../docs/site/services-sdk/sdk.md), that factory sits above the
client.

#### One contract from the service to the page

Implement the members contract in a router.
[`defineService()`](../packages/service/src/presets/define-service.ts) requires an explicit auth
policy. Supply authentication or mark the service public with a reason. The preset wires request
logging and RPC. TLS, a database client and a body limit require options.

Pass the same contract to [`createServiceClient()`](../packages/sdk/src/client/mod.ts). Show the
direct call first. Add [`createQueryFactories()`](../packages/sdk/src/query/query-factory.ts) for
cached reads and invalidate the members query after an invitation. Make the cache policy visible at
the query, so the reader can tell which calls use it.

With `definePage` from `@netscript/fresh/builders`, a `Members` component and a `listMembers`
function that reads the query, the page definition fits in six lines.

```ts
const page = definePage()
  .withMeta(() => ({ title: 'Members' }))
  .withLayer('members', Members, {
    loader: async () => ({ members: await listMembers() }),
  })
  .build();
```

Extend that page from top to bottom using [Builders](../docs/site/web-layer/builders.md). Bind the
route contract, share resources, select a policy, enable telemetry, add a layer with a partial, bind
the invitation form and lay out the slots. Show the two delivery paths side by side.
[`definePartial()`](../docs/site/web-layer/partials.md) serves a new request to refresh a region.
With `withStreaming()` the page builder sends HTML for a `delivery: 'stream'` layer in the original
response.

#### Owned UI

Use `/create/` to change the members page theme. Follow the
[component commands](../docs/site/reference/cli/commands.md) from `netscript ui:add` to a local
edit, `netscript ui:update` and `netscript ui:remove`. Show the update reporting the edit against
the lock baseline. Demonstrate a conflicting style change stopping before it writes, then apply
`--only theme,font` with `ui:apply` to preserve the edited component across regeneration.

#### Production workflows

Send the invitation from a [worker](../docs/site/background-processing/workers.md). Coordinate
acceptance in a [saga](../docs/site/durable-workflows/sagas.md), schedule expiry with a
[trigger](../docs/site/durable-workflows/triggers.md) and update the page through a
[durable stream](../docs/site/durable-workflows/streams.md). Link delivery to the
[notifications reference](../docs/site/reference/plugin-notifications/index.md) and identity checks
to [LDAP directory queries](../docs/site/identity-access/directory.md).

Add [AI chat](../docs/site/ai/chat-ui.md) and an [A2UI action](../docs/site/ai/a2ui.md) that calls
the same operation. Follow the request in
[OpenTelemetry](../docs/site/observability/how-to/add-opentelemetry.md), run the application under
Aspire and compare [deployment targets](../docs/site/orchestration-runtime/how-to/deploy.md).

### Engineering rules

1. Build the live baseline first from the candidate commit. A frozen historical page count cannot
   certify the current site.
2. Prove a hard vertical slice before scaling out. Render a Vento article with a cross-reference,
   tabs and code, a generated component example and its assets. Follow them through navigation,
   search, Explorer and the Markdown twin on the deployed mount.
3. Allow zero `/next/` fallbacks. Make a missing target fail where it is produced.
4. Use the consumer workflow. Reproduce the theme and shared components in a clean generated app.
5. Report omissions alongside successes. Publish missing routes, skipped checks, query misses and
   payload regressions with the totals.
6. Stop when evidence contradicts the plan. Record the failing case and correct the implementation
   or amend the decision before proceeding. Keep the failing case as a test.

## Drawbacks

Phase 1 requires two builds and a real browser run. Lume and Fresh must agree on article boundaries,
heading IDs and URL handling. Changes to a shared primitive need tests in both the docs and a
generated application. The new home page waits until the preview proves coverage.

## Rationale and alternatives

Finishing the rewrite would keep two authoring workflows while feature pull requests continue to
change the baseline. Importing raw Markdown directly into Fresh would require a second
implementation of Vento, the generators and Markdown extraction. Wrapping the finished Lume site
would leave two owners for the layout and search index. The manifest lets the existing compiler
expand each article once per build and lets Fresh render the surrounding page.

## Breaking changes and migration

This decision changes the documentation build and authoring policy. It requires no application API
or public URL break. Keep the live channel available while the preview is under test. Publication to
another channel is a separate decision.

Stop commissioning pages under `docs/content/`. Inventory material unique to the rewrite and retain
its evidence for Phase 2. Move data needed by the retained interactions to the maintained source
before retiring the parallel tree. Remove the mandatory grammar in `apps/docs/content/roles.ts`, the
separate navigation in `apps/docs/content/contents.ts`, the replacement map in
`apps/docs/content/replaces.ts` and the `planned-pages.json` and `planned-routes.json` lists under
`docs/content/_data/` once the manifest supplies their consumers.

Preserve `docs/site/_plan/`. Before any deletion, separate the benchmark measurements in
`docs/site/_plan/samples/benchmark-page/data.json` from the design sample. Update
`apps/docs/content/benchmarks.ts`, `apps/docs/tasks/build.ts` and
`apps/docs/tests/benchmarks_test.tsx` together. Verify provenance, displayed values and the
compressed data budget against the same input.

## Prior art

[The current component generator](../docs/site/design-system/components.page.ts) already derives
reference pages, examples and the theme builder from a shared catalog.
[RFC 0027](0027-charts-package.md) places chart behaviour in a reusable package and leaves the
application responsible for the data. The docs use the same division for navigation and search.

## Unresolved questions

Which unique examples from the rewrite belong in the first Phase 2 walkthrough? Review them against
the compiled corpus and the search misses after Phase 1C. The answer cannot change the parity
baseline.

## Future possibilities

Migrate one Vento component at a time by delegating its rendering to a server-rendered
`@netscript/fresh-ui` component. Keep the Vento authoring signature and verify the article,
accessibility and Markdown outputs before changing the next component.
