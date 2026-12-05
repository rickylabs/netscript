# Figma component library

Start here to extend the component-library pipeline. It reads Fresh UI's code-owned registry,
component contracts and token identities, then generates a portable library document, imports
structural component specimens into a separate Figma page, and produces HTML Code Connect templates.
Figma continues to own variable values. The importer requires existing local variables and never
creates or edits them. Visual restyling and style-specific composition remain separate work.

## Source ownership

- `packages/fresh-ui/contracts.ts` owns anatomy, props, data-attribute vocabularies, slots,
  accessibility and token roles. `plannedValues` and compatibility values remain metadata; variants
  use the canonical `attributes.values` only.
- `packages/fresh-ui/registry.json`, exposed through `freshUiRegistryJson`, owns physical source
  items. A component style's `meta.components` maps logical items to exact source items. Every
  generated component retains both identities and the source filepath.
- Existing Figma token carriers own collection/variable names, types, modes and WEB syntax.
  `defaultLibraryInput()` reuses their existing name validator. Role lookup uses Scheme, Theme set,
  then Density. Historical `SF:` roles bind specifically to Theme set, preserving theme routing.
  Theme, Theme B, Studio flavor and backing palette collections are not direct component targets.
- `src/default-sources.ts` contains seven identity-only joins for established differing names:
  form-field/field, markdown/prose, sidebar-shell/sidebar, responsive-table/table and the three
  desktop-prefixed sources. Their evidence is in the existing Utility contract render fixtures. This
  table contains no anatomy, variant or visual specification.

Stale aliases, duplicate source/contract claims and unmapped visual items fail for every selection.
Full generation also requires a shipped contract for every visual registry item. Explicit selections
can proceed with items that have contracts and complete bindings. Coverage lists all visual items,
the selected and omitted IDs, and contracts without registry items with their shipped/planned flags.

Token shorthand expands exactly: `chart/1..5` is an inclusive range; `h2|h3|h4` gives whole-segment
alternatives; `padding-x|y` replaces the first sibling's final hyphen suffix to give padding-x and
padding-y. A terminal `/*` binds the existing direct children of that token path, such as
`code/syntax/keyword` and `code/syntax/string`. Every exact role must exist and every wildcard must
match at least one token in the eligible collections.

## Generate and verify

Run commands from the repository root with Deno 2.9.8. Output directories must be new, with an
existing parent. Existing destinations are refused even when their contents look generated.
`generate` and `connect` also need `--allow-sys=uid` so publication can verify who owns the parent.

```sh
deno run --frozen --allow-read tools/figma-component-library/cli.ts inventory
```

Generate and verify a small selection with existing contracts:

```sh
mkdir -p .llm/tmp
deno run --frozen --allow-read --allow-write --allow-sys=uid tools/figma-component-library/cli.ts generate --items button,input,message --output .llm/tmp/component-library-selection
deno run --frozen --allow-read tools/figma-component-library/cli.ts verify --library .llm/tmp/component-library-selection/library.json
```

`inventory` is read-only and exits nonzero for source binding gaps. `generate` validates all input
contract structure, registry identities and the complete selected output before creating its output
directory. Semantic regeneration rejects missing, duplicate, unknown or changed components,
variants, references and bindings. A failed publication never creates, removes or otherwise touches
the target output path; only its private staging directory is cleaned up, as described below. This
is validation before effects plus staging cleanup, not a crash-safe filesystem transaction.

On the current registry, all 80 visual items have shipped contracts and complete token bindings
(`7,530` total variants across the full inventory). Both `inventory` and un-scoped
`generate --output ...` succeed cleanly into a new directory:

```sh
deno run --frozen --allow-read --allow-write --allow-sys=uid tools/figma-component-library/cli.ts generate --output .llm/tmp/component-library-full
deno run --frozen --allow-read tools/figma-component-library/cli.ts verify --library .llm/tmp/component-library-full/library.json
```

`generate` and `connect` publish output atomically. The output's parent must already exist and must
be a real directory, not a symlink. On POSIX it must also be trusted: owned by the current user or
root, and not group- or world-writable unless the sticky bit is set. An untrusted parent is refused,
naming its path, before anything is created. The parent is pinned by device/inode and real path,
and an existing target of any kind is refused before anything is written. All files are written into
a private `.figma-publish-*` staging directory inside that parent. They are verified there (the
exact set of entries, sizes and inodes). The tool then re-checks the parent pin, confirms the target
is still absent, honors a last abort check, and moves the staging directory onto the target with a
single `Deno.rename`.

If anything fails or is aborted before the `rename`, cleanup touches only the staging directory,
never the target output path. Cleanup re-verifies the parent and staging pins, removes each file
this run created one at a time (only while it is still the same regular file, by device/inode), and
then removes the emptied staging directory without `recursive`. If the parent or staging directory
was swapped, a tracked file was replaced, or a foreign entry appeared, cleanup is refused and the
staging directory is left in place. The error is a `PublicationCleanupError` (an `AggregateError`)
whose message and `stagingDir` name that exact path, with the original failure first and the cleanup
failure after it. The CLI prints the primary failure, every cleanup failure and the preserved
staging path.

POSIX caveat: a directory `rename(2)` refuses an existing file, symlink or non-empty directory, but
it replaces an empty directory. Deno does not expose `renameat2(RENAME_NOREPLACE)`, so an empty
directory created at the target by a concurrent process in the instant after the final check can
still be replaced. The published directory keeps the staging directory's private mode (`0700` on
POSIX).

Use `--items` for fast partial iteration during editor development. The sample selection emits
`complete: false` and enumerates its omissions. Shipped defaults lead the native variant order: the
contract's emitted default, else the matching prop's declared default, else a conventional shipped
value (`default`, `md`, `rest`, `false`, `none`), else the first shipped value. A planned
design-only value never leads while the axis has a shipped value, so Button defaults to `md`, not
the planned `xs`.
Expansion limits are 4,096 variants per component and 8,192 per library. The code-block contract
alone has 4,032 combinations, so use a small selection for initial editor validation.
[Figma guidance on large component sets](https://help.figma.com/hc/en-us/articles/360056440594-Create-and-use-variants)

## Import and inspect in Figma

```sh
deno run --frozen --allow-read --allow-write --allow-run tools/figma-component-library/build.ts
```

In Figma Desktop, import `.llm/tmp/figma-component-library/manifest.json` as a development plugin.
`manifest.json` sets `enablePrivatePluginApi: true` so private/org/local development sessions supply
host-verified `figma.fileKey`; when a session withholds `figma.fileKey`, receipts are marked
`fileKeyProvenance: 'operator-entered'` and limited to `--dry-run` preview output. Use a disposable
design file with the existing local variables imported via the token/preset plugin. Run **NetScript
component library** and load a generated `library.json` or choose explicit registry items. While a
chosen file is loading, or after it fails validation, import and inspect stay disabled and never
fall back to the items field. Choose a valid file, clear the file input, or use **Clear file and use
registry items** to return to item generation.

**Import to editor** validates the whole bundle and all required local collection modes, variable
types and WEB syntax before creating any page. It activates the owned staging page with
`setCurrentPageAsync` before creating nodes so foreign pages receive zero writes, creating real
component sets with the exact data-attribute property names, full Cartesian variants and declared
element anatomy. Native/pseudo/context anatomy remains contract metadata rather than extra layout
wrappers. Contracts without attribute axes produce a single component.

Dedicated token inspection layers bind COLOR to a solid paint, FLOAT to frame spacing, STRING to
text content and BOOLEAN to visibility. They demonstrate and audit exact variable identities; they
do not infer a theme's component geometry or pretend to be its finished visual implementation. The
existing designed library is preserved. On a runtime error the plugin rolls back as best-effort
cleanup and then rethrows the original error. It removes each created handle in its own `try`, then
tries to restore the previous active page, then tries to remove the staging page. A failure in any
of these steps is caught and ignored so the next step still runs and the original error is the one
reported. Foreign pages are never touched. Because a failed restore or removal is not reported, a
host error during rollback can leave the staging page or a different active page behind. Check the
document after a failed import and remove any leftover tool-owned page by hand.

**Inspect and export** reads native variant definitions, values/defaults, anatomy and actual
variable aliases. Missing/changed bindings, extra or removed nodes and mismatched identities fail.
Reimporting an identical, intact document returns the same node IDs without mutation. A changed
source hash, different selection, duplicate generated page or incomplete prior import is refused. To
replace a generated library, first preserve needed work and explicitly remove that tool-owned page
in the editor; the tool does not replace it automatically.

Download `library.json` and `receipt.json` after native inspection and save the receipt as
`.llm/tmp/receipt.json` for the next command. Receipts contain the exact bundle hash, file key,
`fileKeyProvenance` (`host-verified` or `operator-entered`), page ID and registry-item/node pairs.
Provenance is host-reported evidence, not cryptographic proof of editor execution. Never hand-edit a
fixture receipt into an editor claim. Publishable `*.figma.ts` generation requires both
`provenance: 'figma-editor'` and `fileKeyProvenance: 'host-verified'`; receipts produced when Figma
withholds `figma.fileKey` require `--dry-run`.

The build evaluates the existing compressed carriers in Deno and emits synchronous projections for
the native sandbox. An injected digest port uses the iframe's standard WebCrypto; there is no second
token resolver, hash implementation or runtime network dependency. Only small
identity/hash/selection records are stored as plugin data, not a multi-megabyte library document.

## Generate and publish Code Connect

```sh
deno run --frozen --allow-read --allow-write --allow-sys=uid tools/figma-component-library/cli.ts connect --library .llm/tmp/component-library-selection/library.json --receipt .llm/tmp/receipt.json --output .llm/tmp/code-connect
```

The command checks receipt hash, provenance, `fileKeyProvenance`, unique native IDs and exact
registry mapping coverage before output. It emits one `.figma.ts` file per generated component,
`figma.config.json` with HTML/html, and `mappings.json` with source/registry/node coverage. Each
template uses its actual receipt URL, a source header, `figma.selectedInstance.getEnum` and
`figma.code`. Every generated element carries the component's `data-scope` with its `data-part`,
and axis attributes such as `data-variant`, `data-size` and `data-state` are placed on their
declared parts, so the output passes Fresh UI's contract render check. Non-DOM anatomy is
represented as comments. Each template header, its `metadata.props` and `mappings.json` record the
shipped defaults and the planned design-only values per axis. Selecting a planned value in Figma
renders it after a visible `planned design-only value ... is not shipped` comment, so it is never
presented as shipped. These are HTML contract skeletons linked to the exact registry
implementation, preserving freedom for styles to change tags and layout. They are not fictional
custom elements or a second Preact implementation.

This uses Figma's maintained
[template-file format](https://developers.figma.com/docs/code-connect/template-files/) and
[Template API](https://developers.figma.com/docs/code-connect/template-api/), rather than the legacy
framework parser. Generated virtual-module files are output artifacts, not checked-in source.

Review the mappings and run the official CLI from the generated directory. Configure credentials as
described in Figma's documentation, then validate and publish explicitly:

```sh
cd .llm/tmp/code-connect
npx --yes --package @figma/code-connect@2.1.1 figma connect parse --exit-on-unreadable-files
npx --yes --package @figma/code-connect@2.1.1 figma connect publish --exit-on-unreadable-files
```

No repository dependency is added, and neither the plugin nor generator publishes automatically.
Reinspect immediately before publishing: a receipt describes the captured native state, not remote
currency after later editor changes. Fixture receipts are rejected for normal output.
`connect --dry-run` permits clearly marked `.figma.preview.ts` files that do not match the
publisher's `*.figma.ts` discovery pattern.

## Extend and validate

Add a component to its existing contract catalog, registry source item and style map. The tool
discovers it automatically. Add an identity join only when an established source/contract name
differs, then include an exact source reference and a negative alias control. Do not copy component
specifications into this directory. Add new token names/modes to their owning source pipeline first.

```sh
deno run --frozen --allow-read --allow-write --allow-run tools/figma-component-library/ci.ts
```

The dedicated CI workflow runs structured check/test/lint/format wrappers, a zero-allowance tools
quality scan, both plugin builds and the full 80/80 inventory readiness check through the
repository's allowlisted gate runner (`fullInventoryReady: true` is required for `ci.ts` to exit 0).
Root wrappers alone exclude tools. Required checks and the dedicated `figma-component-library` check
must pass before readiness is reported.

Tests cover deterministic JSON/native round trips, all fixture variants, scoped template rendering,
the Button template against Fresh UI's contract render check, shipped defaults over planned values,
exact inventory partition, new registry entries, malformed/missing/unknown controls before writes,
staging-directory publication, native rollback and repeated imports. Publication tests cover
mid-write failure, abort (including at the final check before the rename), an existing or
concurrently created target, untrusted parents, symlinked or swapped parents and staging
directories, and file-by-file cleanup without recursion. UI tests prove that a loading or malformed
library file disables import and sends no import message. The actual bundled native entry also runs
in a VM without browser globals. This proves isolated compatibility, not live host execution.

Live Figma editor/MCP execution, official CLI publication and editor round-trip acceptance remain
**UNPROVEN** until real evidence exists. [#2418](https://github.com/rickylabs/netscript/issues/2418)
and [#2412](https://github.com/rickylabs/netscript/issues/2412) retain those S3-dependent/editor
gates; S6 [#2419](https://github.com/rickylabs/netscript/issues/2419) owns visual restyling.
