# L0 Platform Contract

L0 is the platform contract for `@netscript/fresh-ui`: the rules every layer above it relies on. It
is imported package surface, not copy-source registry code.

## Purpose

L0 provides:

- the token consumption conventions (see also [`theme-authoring.md`](theme-authoring.md));
- the `data-part`, `data-state`, ARIA, and native-element rules;
- the motion rules;
- a deliberately small set of behavior primitives: `VisuallyHidden`, `SrOnly`, and `Show`.

L0 is not a wrapper library for HTML elements. Preact JSX intrinsics already provide typed platform
elements; a wrapper is added only when it encodes behavior or enforces an accessibility contract.

## Layer rules

This contract uses the earlier layer numbers, which registry items still record as
`meta.netscript.layer`. The vNext five-layer model (#2784, specified in
`docs/design-system/ARCHITECTURE.md`) numbers the same code differently. These are two numberings of
one stack, not two stacks; the last column maps each earlier layer:

| Earlier layer (registry metadata)  | Ownership         | Import rule                                                           | vNext layer (#2784)                                         |
| ---------------------------------- | ----------------- | --------------------------------------------------------------------- | ----------------------------------------------------------- |
| L0 platform contract               | package           | platform elements and Preact types only                               | L0 conventions; the `./primitives` components are L1        |
| L1 runtime                         | package           | may import L0                                                         | L0 state machines and L1 headless parts                     |
| L2 registry components, `layer: 2` | consumer (copied) | may import L0/L1; another `layer: 2` item only as a **declared seam** | L3 open-code components                                     |
| L3 registry blocks, `layer: 3`     | consumer (copied) | may import L0/L1; `layer: 2`/`3` items only as **declared seams**     | L4 crafted widgets and blocks                               |
| L4 application                     | consumer          | anything                                                              | none: app code, including copies edited past reconciliation |

When two `layer: 2` items need the same thing: shared **behavior** moves down to L0/L1; shared
**composition** moves up to a `layer: 3` block. A deliberate composition of one registry item on
another (for example `icon-button` on `button`) is a declared composition seam.

## Composition seams

A registry item may import another layered registry item (`layer: 2` or `3`, the vNext L3 and L4)
only through a declared seam:

- list the imported item **directly** in the importing item's `registryDependencies` in
  `packages/fresh-ui/registry.json`; reaching it through another dependency is not enough;
- never import a higher layer: a `layer: 2` item that composes a `layer: 3` block is itself
  `layer: 3`;
- foundation helpers without a layer (`cn`, `public-types`, `toast-support`) may arrive through any
  declared path, normally `theme-seed`.

`ui:add` installs declared seams transitively, and `fresh-ui.lock.json` records each installed
dependency with `requested: false` alongside the requesting item's `registryDependencies`. Removing
an item that another installed item still requires is refused, with or without a lock. The registry
check `packages/fresh-ui/tests/registry/l2-composition-seams.test.ts` runs with the package tests
and fails on any undeclared, upward or unresolved relative import. `netscript ui:view <item>` shows
an item's declared dependencies.

## Attribute contract

Interactive state is expressed with platform attributes, not classes:

- `data-part` names stable component parts (`data-part='content'`);
- `data-state` names visual state (`data-state='open'`);
- ARIA attributes describe accessibility state;
- event handlers, refs, and these attributes come from L1 prop getters.

L1 emits data attributes, ARIA attributes, refs, and handlers — it never emits `ns-*` component
classes. L0 and L2 may emit classes only where the class is part of the styling contract. Registry
CSS selects on `data-part`/`data-state` for runtime-driven styling and on `ns-*` classes for
copy-owned styling.

## Native-first rule

Prefer Web Platform behavior before adding JavaScript state:

- semantic elements first; native controls for forms;
- platform `dialog`, popover, and `details` behavior where available (Sheet and Dialog are
  `dialog`-backed; Popover/Tooltip use the Popover API and CSS anchor positioning with a CSS-only
  `position: fixed` fallback — no positioning polyfill);
- runtime code exists only for behavior the platform does not provide.

## Token rule

Component CSS and markup consume only the semantic vocabulary:

- CSS: `--ns-*` variables, optionally composed with `color-mix()`;
- markup: `*-ns-*` Tailwind utilities from the theme bridge;
- raw hex / `rgb()` / `hsl()` / `oklch()` literals and stock or arbitrary Tailwind color utilities
  are forbidden outside `registry/theme/`;
- documented exceptions carry a `ds-allow-raw-color` or `ds-allow-color-utility` marker on the
  offending line.

Enforced by the fitness gates `check-ds-no-raw-hex.ts` and `check-ds-color-utilities.ts` (workspace
`.llm/tools/fitness/`).

## Motion rule

Every animation declares its reduced-motion behavior:

- **infinite loops** (progress sweep, skeleton shimmer) become a static treatment under
  `prefers-reduced-motion: reduce`;
- **essential indicators** (spinner) keep animating but slow down;
- **one-shot enter/exit** animations with `fill-mode: forwards` collapse to
  `animation-duration: 0.01ms` so end states still apply — never `animation: none`, which would
  strip the fill-mode end state.

## Copy fidelity

Registry sources are the truth; copies installed into an app must be content-identical (compare with
`diff --strip-trailing-cr` — checkout line endings may differ). The only sanctioned divergence is
relative import depth in copied islands/components, which the CLI rewrites for the target layout.
Any other edit makes the file L4 code — fine, but it no longer reconciles against the registry.
