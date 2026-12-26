# Fresh UI architecture

Fresh UI is built in five layers. Each layer builds only on the layers below it, and every layer
speaks the same `--ns-*` token vocabulary. This document is the layer contract: what each layer
owns, where it lives, and the rules that keep the layers composable. `GUIDELINES.md` covers the
token contract and theme quality in depth; this file places them in the stack.

Two rules hold at every layer:

1. **Dependencies point down.** A layer imports from the layers below it, never from a layer above.
   Within L3, a component imports another component only through a declared composition seam: the
   importing item lists it directly in `registryDependencies`, `netscript ui:add` installs it, and
   the app's registry lock records it. For example, `icon-button.tsx` imports `./button.tsx` and
   declares `button`. `packages/fresh-ui/tests/registry/l2-composition-seams.test.ts` fails on any
   undeclared, upward or unresolved import between registry items.
2. **Ownership changes at the copy boundary.** L0 to L2 are package-owned: apps import them and they
   update with the package. Copy-source items in L3 and L4 belong to the app once `netscript ui:add`
   copies them. Package-owned L4 surfaces (the generative catalog and the MCP Apps host) stay
   imports.

## The five layers

| Layer | Role                                                      | Where it lives                                                                                                                      | Owned by                                                 |
| ----- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| L0    | State machines                                            | `src/runtime/<name>/use-<name>.ts` and `src/runtime/_internal/`, published by `@netscript/fresh-ui/interactive`                     | Package                                                  |
| L1    | Headless primitives and contracts                         | `src/runtime/<name>/<Name>.tsx` (`./interactive`), `primitives.tsx` (`./primitives`), `contracts.json` (`./contracts`)              | Package                                                  |
| L2    | Semantic, chart and motion tokens                         | Authored source in `tokens/v2/` and the core `registry/theme/` files; generated presets and catalog in `@netscript/fresh-ui-themes` | Package; copied theme CSS is app-owned                   |
| L3    | Open-code components                                      | Registry v2 items in `registry/components/`, `registry/islands/`, `registry/styles/`, `registry/lib/`                               | App, after `ui:add`                                      |
| L4    | Crafted widgets, modular packs and the generative catalog | `registry:block` items, first-party packs, `./a2ui`, `./mcp-apps`                                                                   | App for copied widgets; package for the catalog and host |

### L0 · State machines

Accessible behavior with no markup and no styling: open and close, focus management, roving
tabindex, typeahead, dismissal, controlled and uncontrolled values. Each machine is a hook backed by
Preact signals; shared mechanics (dismissable layers, collection navigation, controllable signals)
live in `src/runtime/_internal/`.

- A machine never renders and never reads a token.
- New interactive behavior starts here: range sliders, date and week pickers, listboxes, carousels,
  steppers, timers, and chart hover, brush and selection machines.

### L1 · Headless primitives and contracts

Unstyled anatomy parts that bind an L0 machine to markup. Every part emits `data-scope`, `data-part`
and `data-state`, plus `data-variant`, `data-size` and `data-tone` where they apply, and the ARIA
the pattern requires. `primitives.tsx` holds the platform primitives (`Icon`, `Show`, `SrOnly`,
`VisuallyHidden`).

- Parts render on the server first; behavior attaches on hydration.
- `contracts.json` is the machine-readable record of every component's props, anatomy, data
  attributes, slots, keyboard map and token roles. The A2UI catalog, Figma Code Connect and the
  documentation read it; nothing restates it by hand.

### L2 · Semantic, chart and motion tokens

The three-tier DTCG token system: primitive, then semantic, then component. Resolver modes (scheme ×
theme × density) select the semantic aliases, and theme presets compile to the copied `tokens.css`.
`GUIDELINES.md` §2 defines the tiers and roles.

- Components read tokens only through `--ns-*` custom properties. Raw color literals fail the
  design-system fitness gates.
- **Authored source and generated catalog.** The canonical token source is the set of DTCG 2025.10
  documents and the resolver (`tokens.resolver.json`) in `packages/fresh-ui/tokens/v2/`.
  `@netscript/fresh-ui/tokens` embeds them for the builder. `deno task tokens:build` compiles them
  through Style Dictionary into the preset stylesheets and the `registry/theme/tokens.json` catalog.
  To change a token, edit `tokens/v2/` and rebuild; the catalog and presets are build output.
- The generated preset stylesheets and metadata, the `tokens.json` catalog, and each theme's
  `DESIGN.md` and `SKILL.md` ship in `@netscript/fresh-ui-themes`. The core theme files
  (`styles.css`, `theme-bridge.css`, `tokens.css`, `fonts.json`, `theme-preset.json`) ship in
  `@netscript/fresh-ui`.
- **Chart roles.** Eight categorical slots (`--ns-chart-1..8`), sequential, heatmap and diverging
  ramps, and chart neutrals (track, grid, axis, threshold and its halo, tooltip). Every theme resolves them in
  Light and Dark from its own palette and surfaces, so charts carry no color literals.
- **Chart settings.** Each theme says how charts look: marks, axis, grid, readout, curve, the highlighted
  value and a form for each question. `src/tokens/domain/preset-charts.ts` holds them, and an app reads
  them from `theme-preset.json`. A `form` in the code of a page stands over them.
- **Motion roles.** Enter, exit and settle durations and curves extend the speed scale.
  `--ns-motion-easing-settle` is a `linear()` spring carried by a DTCG `cubicBezier` token with a
  NetScript extension. Components declare their own reduced-motion behavior.

### L3 · Open-code components

Styled components that the CLI copies into the app. From then on the code is the app's to edit.

- Composition is declared, not duplicated. `registryDependencies` lists every registry item a
  component builds on; the CLI resolves the graph, installs dependencies first and records each item
  in the app's registry lock. A seam is declared directly on the importing item; a path through
  another dependency does not count. A component never imports a block.
- Accessibility allowances are pinned to stable parts. `tools/fresh-ui-browser/axe-baseline.json`
  keys each allowed axe finding by rule, impact and a target built from the element's part
  attributes (`data-scope`, `data-part`, `data-slot`) and an item attribute such as `data-value`,
  never by position. Reordering a page cannot move an allowance to another node, and a key that is
  still positional or that two nodes share fails.
- Component CSS has one global byte budget, `componentCss`, measured raw and gzipped over the joined
  stylesheet. Budgets rise only with the components that need them.

### L4 · Crafted widgets, modular packs and the generative catalog

Opinionated widgets composed strictly from L0 to L3: chart cards, dashboard blocks, page archetypes
and domain packs, plus the surfaces that let agents generate UI.

- **Modular packs.** A pack is a first-party registry with its own catalog and copy bytes, such as
  the planned `@netscript/blocks`. The CLI resolves pack items as `<namespace>/<item>`, for example
  `@netscript/blocks/overview`, alongside the core registry, and loads a pack only when an item
  names it. Inside a pack, a bare dependency names another item in
  the same pack; `@netscript/fresh-ui/<item>` names a core item. The contract is `RegistryPack` in
  `@netscript/fresh-ui/registry-v2`.
- **Stylesheet budgets.** `blocksCss` measures the dashboard blocks inside `componentCss`.
  Apps import `@netscript/charts` directly. Its L0 to L2 modules bring their own stylesheets.
  The package measures those bytes with each chart. Dashboard blocks that use charts stay in L4.
- **Generative catalog.** `./a2ui` compiles the L1 contracts into the A2UI 1.0 catalog with typed
  `freshUiComponents` builders. `./mcp-apps` hosts MCP Apps guests in a two-origin frame. Both are
  package imports.

## Packages and carriers

| Package                                  | Ships                                                                                                                                 | Layers |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `@netscript/fresh-ui`                    | L0 and L1 runtime, authored DTCG token source and builder, core theme files, component registry, registry protocol, A2UI and MCP Apps | L0–L4  |
| `@netscript/fresh-ui-themes`             | Generated theme preset stylesheets and metadata, the generated token catalog, theme documentation                                     | L2     |
| `@netscript/charts`                      | Imported package: the state machine of a chart, the chart engine, its marks, one component for each question, and their stylesheets   | L0–L2  |
| `@netscript/blocks`                      | Modular registry pack (planned). Dashboard blocks that contain charts are L4                                                          | L4     |

Registry copy bytes ship in generated, gzip-compressed carriers: one in `@netscript/fresh-ui` and
one in `@netscript/fresh-ui-themes`. `FRESH_UI_REGISTRY_CONTENT` on `@netscript/fresh-ui/registry`
merges both into one lookup, so the CLI and the MCP registry tools read a single map. The split
keeps each JSR tarball under the 5 MB publish limit, and a publish-size test enforces the limit for
both packages. Regenerate both carriers with `deno task gen:assets-barrel`.

## Layer numbers in existing metadata

Registry items still record `meta.netscript.layer` with an earlier numbering. `GUIDELINES.md` and
the platform contract in `.agents/skills/fresh-ui-horizontal/l0-conventions.md` use it too. Read
them as:

| Earlier number               | Meaning in the earlier numbering                                                                                                     | Layer in this document                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| L0 platform contract         | Token, attribute and motion conventions, plus the rendering primitives in `./primitives`: `Icon`, `Show`, `SrOnly`, `VisuallyHidden` | L0 conventions; the primitives are L1 |
| L1 runtime                   | Package runtime machines and parts                                                                                                   | L0 and L1                             |
| L2, `layer: 2` registry item | Copied registry components                                                                                                           | L3                                    |
| L3, `layer: 3` composed item | Copied registry blocks and composed items                                                                                            | L4                                    |
| L4 application               | Consumer application code, including copies edited past reconciliation                                                               | None: app code, not a vNext layer     |

In the earlier numbering, the composition-seam rule above reads: a `layer: 2` item imports another
layered item only when it declares it directly in `registryDependencies`, and never imports a
`layer: 3` item. An item that composes a `layer: 3` block is itself `layer: 3`.

## Checking the layers

| Rule                                                              | Gate                                                                                                                                                                       |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No raw color literals in component CSS                            | Code review (no automated gate)                                                                                                                                            |
| L3 components import other components only through declared seams | `packages/fresh-ui/tests/registry/l2-composition-seams.test.ts`, run by `deno task --cwd packages/fresh-ui test`                                                           |
| Axe allowances are keyed by stable part and item fingerprints     | `tools/fresh-ui-browser/accessibility.contract.ts` and the axe matrix in `tools/fresh-ui-browser/tests/design.spec.ts`, against `tools/fresh-ui-browser/axe-baseline.json` |
| CSS budgets (`componentCss`, `blocksCss`             )            | `packages/fresh-ui/tests/publish-size.test.ts`                                                                                                                             |
| Every package under the JSR publish limit                         | `packages/fresh-ui/tests/publish-size.test.ts` (checks both `@netscript/fresh-ui` and `@netscript/fresh-ui-themes`)                                                         |
| CSS refactors keep every rule and its cascade order               | `.llm/tools/fitness/compare-css-parity.ts`, `deno task css:parity`                                                                                                         |
| Carriers match their sources                                      | `deno task check:assets-barrel`                                                                                                                                            |
