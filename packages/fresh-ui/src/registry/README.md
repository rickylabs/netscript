# Fresh UI registry v2

`packages/fresh-ui/registry.json` is the authoring source. The original TypeScript manifest is a
compatibility projection for existing scaffolds. Component sources remain app-owned after copying.

`packages/fresh-ui/registry.docs.json` holds the items that only the NetScript documentation uses:
its theme, style and icons. The packages do not contain them, so no list or command offers them.

The protocol uses the twelve `registry:*` item types and the published shadcn registry and item
schemas. `cssVars`, nested `css`, `docs`, `categories`, `meta` and package/item dependencies retain
their upstream shapes. Runtime validation checks the pinned published schema before planning files.

Compatibility reference: shadcn CLI **4.23.0**, source commit
`96da9cc7f1aa10580a3741664e2a77c721206c00`, checked 2026-10-28. The unmodified schema snapshots in
`schemas/` were fetched from [registry.json](https://ui.shadcn.com/schema/registry.json) and
[registry-item.json](https://ui.shadcn.com/schema/registry-item.json). Their SHA-256 values are:

- Registry: `e716ebe595bbc189db2627cb75f0484cd765a09eb397a89b1f1c49074220d4bb`
- Item: `cdf0fba75a26ebf594018264eff2d55407ec14deb3071d0fce0e2b20848e5d44`

The snapshots retain their upstream MIT license. Ajv's bundled draft-07 dialect uses the equivalent
HTTP metaschema URI; the validation adapter normalizes that URI without altering either snapshot.

Registry authoring and the pinned schemas are embedded as compressed TypeScript constants in
`assets/registry.generated.ts`, following the existing token-asset pattern. Run
`deno task --cwd packages/fresh-ui registry:embed` after changing any JSON source;
`registry:embed:check` checks exact freshness without writing. Root `gen:assets-barrel` regenerates
the embedding, and `check:assets-barrel` checks it before regeneration so CI rejects stale or
missing assets. Published modules import only TypeScript and need no filesystem or network reads
for these assets; JSON import attributes remain prohibited by `release:preflight`.
The JSON authoring files stay in the repository; publication includes the generated TypeScript
and upstream license instead of duplicating the raw JSON payloads.

NetScript extensions live in metadata:

- Catalog `meta.collections` holds named item groups used by the existing scaffold.
- Item `meta.netscript` preserves legacy kind, layer, tags and CSS import contributions.
- A style's `meta.components` maps each logical component id to a registry item reference. Keep
  destinations and the shared component contract stable across styles. `style-utility` points to the
  current component sources. Additional style sources can be published as normal registry items.

- A source style's `meta.netscriptStyleExtensions` lists what that style adds to the shared
  contracts. A source style is a `registry:style` item with `meta.components`; the field is
  rejected on CSS support styles, themes and every other item type. Absence means no additions,
  and `style-utility` declares an explicit empty list.

To add a component, author its item, files and dependencies in `registry.json`, include it in the
appropriate collection and style map, and regenerate the embedded registry carrier. To extend a
style, change its source map and supply items with the same public component contract.

## Style extensions

A style can add only presentation, never change the base contract. Base props, parts, variants,
slots and keyboard behavior are the same in every style. Each declaration has exactly the fields
`component`, `name`, `type`, `default` and `maps-to`:

```json
{
  "component": "data-table",
  "name": "x-dense",
  "type": "boolean",
  "default": false,
  "maps-to": "data-x-dense"
}
```

- `name` starts with `x-`. Camel-case segments normalize to lower-kebab, so `x-denseRows` and
  `x-dense-rows` name the same extension and are rejected as duplicates on one component.
- `boolean`, `string` and `number` add one attribute: `maps-to` is `data-` plus the normalized
  name, and `default` matches the type. Numbers must be finite.
- `slot` and `block` add optional structure that renders nothing by default: `default` is `null`
  or `''`. `maps-to` is `slot:<name>`, or `block:<style-item>/<name>` scoped to the declaring style.
- An extension declared by two source styles belongs in the base contract. Registry validation
  rejects it so it is promoted instead.

`getStyleExtensions(item)` on `@netscript/fresh-ui/registry-v2` returns an item's validated
declarations, and `validateRegistry` and `validateRegistryItem` apply the same checks. The
`StyleExtension` and `StyleExtensionType` types are on `@netscript/fresh-ui/contracts`. The contract
tests also reject any rendered `data-x-*` attribute, slot or block that the rendering style has not
declared.

## Stylesheets of a style

A source style redraws a shared component with one CSS file. `meta.netscriptStyleSheets` maps the
component to a file of the style item that has no `target`. `getStyleSheets(item)` returns the
validated map, and `validateRegistry` applies the same checks.

- The installer writes the rules to the end of the component's own stylesheet.
- Write only the rules that differ. A component without a file keeps the shared look.
- Give a rule the selector of the shared rule that it replaces. It comes later in the file, so it
  wins with the same weight, and the shared rules for variants, sizes and states keep their effect.
  A heavier selector, for example `:root .ns-btn`, also overrides those.
- A rule for one theme in a component stylesheet names the theme in `:root:where(…)`, so the theme adds
  only the weight of `:root`.
- A theme names its style as `meta.preset.style`. A theme without a style uses `style-utility`.

A style keeps a list of the components that somebody looked at, in
`registry/styles/<style>/coverage.json`. Each entry has a fingerprint of the component's contract and
CSS. `deno task styles:check` fails when a component is new, changed or gone, and says where to look at
it: in a screen of the theme builder, or on the component page of the docs. After you looked, run
`deno task styles:seen <style> <component>`. The check covers the styles that a theme names, and the
tests of the package run it.

Keep every source file formatted with `deno fmt --line-width 100 --single-quote`. An app formats its
own files, and a copy that the formatter changes would count as edited. A test of the CLI checks it.

## Composition seams

Registry items record a layer as `meta.netscript.layer`: `2` for components and `3` for blocks.
These are the earlier layer numbers; the five-layer model in `docs/design-system/ARCHITECTURE.md`
calls the same items L3 open-code components and L4 crafted widgets. A relative import from one
registry item into another layered item is a composition seam, for example `alert-dialog` and
`icon-button` on `button`, or `data-table` on `card`. Every seam is declared:

- The importing item lists the imported item directly in `registryDependencies`. A path through
  another dependency does not count, so removing an unrelated dependency can never orphan an import.
- Imports never point up a layer. An item that composes a `layer: 3` block is itself `layer: 3`;
  `chart` is `layer: 3` because it composes `empty-state`.
- Foundation helpers without a layer (`cn`, `public-types`, `toast-support`) may arrive through any
  declared path, normally `theme-seed`.

The same dependencies appear in both views: `registry.manifest.ts` projects them unchanged for the
legacy installer. `ui:add` resolves them transitively in both installers. The v2 installer records
each dependency in `fresh-ui.lock.json` with `requested: false`, and the requesting item lists it
under `registryDependencies`. `ui:remove` refuses to delete an item that another installed item
still requires. Without a lock, it checks the installed copies instead.

`tests/registry/l2-composition-seams.test.ts` runs with the package tests. It reads every
registry source file through Deno's module graph (`deno info --json`), so it sees exactly the
imports Deno resolves: static, type-only, side-effect, re-export and dynamic imports, including
those after JSX. Stylesheet `@import` rules are read from the CSS and resolved against install
targets. A source that does not parse fails the check, as does any undeclared, upward or
unresolved relative import. The CLI tests install each registry item alone and require every
relative import in the copies to resolve.

First-party `jsr:@netscript/*` dependencies use the exact workspace release version, including
export subpaths. The coordinated stable/canary bump owns these pins through
`RELEASE_ASSET_VERSION_FILES` in `.llm/tools/deps/bump-version.ts`; release preparation then rebuilds
the embedded carriers and docs-site `r/*.json` copies from this source, and stages the compressed
registry carrier with the release commit. Never edit built copies.
Stable publication also checks the carrier against its authoring source before verifying downstream
barrels when reusing canary evidence.
`deno task check:netscript-jsr-specifiers` scans the authored JSON and rejects stale or range pins.
The historical `tests/registry/legacy-v1.json` fixture uses `0.0.0-fixture` to keep captured contracts
independent of release residue; its comparison test substitutes the current package version.

## Static hosting

Build a registry whose file paths are relative to its source directory:

```sh
netscript ui:build --registry registry.json --output public/r
```

For Fresh UI's repository-relative sources, select the repository root explicitly:

```sh
netscript ui:build --registry packages/fresh-ui/registry.json --source-root . --output public/r
```

The output contains `registry.json` and `<name>.json` with embedded UTF-8 file content. Serve this
directory as static files on any HTTP host. Source chunks use `include` with explicit relative
`registry.json` paths. All sources and includes validate before output is written, and paths must
stay within the selected root through filesystem links. The docs site's normal build publishes the
same artifacts under `r/`.

## Theme documentation

Each built-in preset `registry:theme` item carries `DESIGN.md` and `SKILL.md` with explicit targets
`.agents/skills/fresh-ui-theme-<preset-id>/`. The canonical source is
`docs/design-system/themes/<language>/`; NS One and the Studio flavors share the Studio docs.
Static publication embeds the exact source bytes. The existing asset generator also embeds them
under package-relative keys, so published installations need no repository checkout.

The legacy manifest intentionally retains its original file list for existing scaffolds and
design-sync; protocol-only theme skills are installed by the v2 installer. To extend a built-in
theme, update its two canonical document paths and targets in `registry.json`, then run
`deno task gen:assets-barrel`. `registry-theme-docs.test.ts` checks every preset and exact bytes.

CLI-hosted MCP (`netscript agent mcp --project-root <app>`) reads that app's `components.json`.
Its registry search combines the built-in catalog and configured namespaces, qualifies names as
`@namespace/item`, and views items through the same client and environment-header transport as
the CLI. Discovery writes no config, locks, installed files, or diagnostic receipts.

## Application installation and presets

`components.json` stores local aliases, a style item id, icon library and named registry URL/header
templates. `fresh-ui.lock.json` stores source provenance, SHA-256 baselines and copied text.
`ui:add @acme/x --diff` compares that installed baseline to local and current registry bytes without
writing. Updates skip edited copies; removal checks required items and shared ownership.

Use `ui:add <style-item>` or an encoded preset's `style` field to select a different component source
map. Source items must retain explicit file targets and the same public component contract. Edited
copies stop regeneration with filenames and diffs, even with `--force`. Later additions and updates
continue to use the configured style. Real alternative component sources can be added without
changing app pages or the installer.

`ui:init --preset <code>` initializes and applies a preset in one staged operation.
`ui:apply --preset <code>` calls the existing token compiler and installs matching theme skills;
a theme-only preset preserves component code. `--only theme` also preserves fonts, while
`--only font` preserves theme outputs/settings. Token source and semantic override paths survive;
the chosen theme persists in `tokens.config.json`. `theme-seed` installs the NS One skill docs.

A theme code, `ns2_<preset>.<setting>-<value>…`, holds a token preset id and the settings that differ
from it. `src/tokens/theme/theme-code.ts` is the one table of settings; the theme builder and the CLI
both read it. `ui:preset read` prints the code of an app and `ui:preset url` a link to the builder.
`components.json` stores brand colors, radius and font under `settings`, and the icon set under
`iconLibrary`. Settings count only while their brand block is in `assets/tokens.css`. A theme code
replaces them; a token preset id keeps them.

The earlier `ns1_` payload is `{version:1,theme?,style?,font?,iconLibrary?}`. It names registry items,
and `ui:preset decode` and `ui:apply` still accept it. A `registry:font`
item supplies portable font metadata and optional files/package dependencies.

To extend installation behavior, start at
`packages/cli/src/kernel/application/ui/v2/install-registry.ts`; style resolution and token preset
staging are its neighboring flows. Schema/build/theme-doc tests live in `packages/fresh-ui/tests/`,
and the native command fixtures live in `packages/cli/src/public/features/ui/`.

Component source styles also own their declared files and CSS imports. Selecting another style retires
the old selection's unshared files; edited copies stop the whole plan, including files being retired.
Shared dependencies, independent stylesheet items and generated core token assets are preserved.
The lock's `appliedStyle` records the completed selection, so changing `components.json` cannot hide
a pending regeneration. Per-item `componentStyle` identifies source-map styles separately from ordinary
CSS style items. Token-only apply preserves that applied component-style baseline.

Removing a theme drops its registry ownership and installed theme documents. App-level `styles.css` and the S1 compiler outputs remain on disk because token configuration and custom CSS outlive an individual registry record. Removal reconciles the removed item's stylesheet imports and preserves the existing app content.
