# Token sources

The canonical inputs live under `v2/`. `deno task tokens:build` uses the public
`@netscript/fresh-ui/tokens` builder and Style Dictionary 5.7.1 formats to build
all 96 scheme × preset × requested-density inputs. `tokens:check` compares all
88 generated outputs without writing or repairing them. `tokens:validate` checks
source freshness, official schemas, aliases, registered names and contrast. The
CLI and design routes consume the same built preset catalog.

Figma owns values. The registered roles and DTCG resolver own names, tiers and
supported contexts. NS One remains the default. Studio Utility is an additional
preset; it does not switch existing applications.

The nine-collection value snapshot in `figma/` comes from design handoff #2493 at
`dd442e82794c4b960e51529f1c7ac534afda75ea` (2026-10-31), with 2,186 variables. `legacy.json` records
the NS One value source and CSS from S0 #2432. Neither snapshot is a DTCG source.
The `v2/*.tokens.json` documents are DTCG 2025.10; `v2/tokens.resolver.json` is the one
resolver document. Official schemas in `schemas/` are vendored unchanged from
https://www.designtokens.org/schemas/2025.10/format.json and
https://www.designtokens.org/schemas/2025.10/resolver.json.

To extend the system, start here:

1. Add or update the approved Figma value snapshot. An alias reads the target
   collection's active mode, including Base gray/accent and Studio flavor.
2. Declare any new code name in `role-manifest.json` and its language mapping.
   Shared components use core roles; a language pack reads only its own names.
3. Run `scripts/import-figma-tokens.ts` with the package frozen lock. It rounds
   floats, normalizes font styles, lifts raw values into primitives and creates
   semantic aliases. Add component part/state aliases in `v2/component.tokens.json`;
   that file is authored directly and is never overwritten by the importer.
4. Run the token schema, alias-only, name, contrast and build freshness gates.
   Never fix a failing Figma value in code. A contrast exception must name the
   exact preset, scheme, pair, ratio and value source; stale exceptions fail.

The resolver expands sources before Style Dictionary resolves aliases and runs
the registered formats. This wrapper follows upstream issue 1590 and can be
removed when SD supports this resolver natively. It performs no filesystem IO.

Each preset fixes density, gray and accent. Both requested density inputs build,
but do not override those choices. Source geometry from Dense, Airy and Chunky
is retained as preset-owned values and identified in metadata; those names are
not public density contexts. Adding them is a schema follow-up.

Semantic values are whole-token aliases, including derived colors. A mix uses
`$extensions.netscript.derive` with `kind: "mix"`, two token paths, a weight
from 0 to 1, and `srgb` or `oklab`. CSS keeps `color-mix()`; Figma gets the
computed sRGB value. Component tokens alias the semantic vocabulary.
Shadow recipes also retain semantic aliases for color, vertical offset and blur;
their computed composite values match the live CSS references after overrides.

`name-migrations.json` records four ambiguous WEB names in the original Figma
export: Studio rule dimensions collide with Scheme rule colors. Color names
stay unchanged; the dimension names gain `-width`. Original snapshots retain
their source syntax. The importer and round-trip formatter reject a stale
collision mapping; exported collection syntax uses the migrated width names.

The build returns output bytes and resolved contexts and performs no IO. Custom
formats under `src/tokens/adapters/format-*.ts` own serialization. The package
script only compares or writes bytes. Web outputs include `fonts.json` and a
small `theme-preset.json`; registry presets share the common artifacts. The
Figma directory retains original filenames and index fields and adds one
computed Light/Dark collection per preset. Composite values use lossless STRING
variables because Figma has no native shadow/transition variable type.
Dimensions become Figma pixel floats using the existing 16px root conversion;
durations become milliseconds. Unknown units fail instead of losing their unit.
All exported WEB names are checked against the generated role types.

Hex colors form the base CSS declarations. `@supports` blocks enable oklch and
native mixes, since repeating a custom-property declaration cannot detect an
unsupported color function. Exact S0 declarations remain preserved as a fixture.
Provider-specific mono font weight requests live in `font-requests.json`;
families and role weights remain in DTCG.

Existing `--ns-*` declarations and `[data-theme='dark']` remain supported.
Modern selection uses `data-theme` for the language, `data-scheme` for light or
dark, `data-density` for the preset density, and Studio `data-flavor`.
`data-density` reports the preset's effective geometry; it is not a separate
density toggle that overrides that preset.

## Motion roles

Motion is code-owned: Figma has no motion collection. The four speed pairs
`motion-duration-{fast,normal,slow,spring}` and `motion-easing-*` come from the
NS One motion source. Three more pairs carry enter, exit and settle motion:

| Role | Value | Use |
| --- | --- | --- |
| `motion-duration-enter` | 220ms | Elements entering the view |
| `motion-easing-enter` | `cubic-bezier(0.16, 1, 0.3, 1)` | Decelerating enter curve |
| `motion-duration-exit` | 200ms | Elements leaving; exits finish before enters |
| `motion-easing-exit` | `cubic-bezier(0.4, 0, 1, 1)` | Accelerating exit curve |
| `motion-duration-settle` | 400ms | Re-flowing stacks and sliding indicators |
| `motion-easing-settle` | `linear(0, 0.062, 0.192, …, 1)` | Critically damped spring, no overshoot |

The registry `toast` and `sheet-styles` items read these roles and contain no
literal durations or curves. The toast island hides a toast when its exit
animation ends, so its timing lives only in CSS. The sheet's enter has no fill
mode: at rest the open sheet has no transform, so it is not the containing block
of fixed children such as a toast region.

DTCG 2025.10 has no type for a CSS `linear()` easing. `motion-easing-settle`
keeps the `cubicBezier` type: `$value` is the nearest cubic Bézier,
`[0.25, 0.3, 0.1, 1]`, and `$extensions.netscript.linear` lists the exact stops.
A number is an output progress spaced evenly; a `[output, input]` pair places a
stop at an input progress from 0 to 1. The stops sample
`1 - (1 + ωt)e^(-ωt)` with `ωT = 8`, normalized to end at 1. Style Dictionary v5
resolves the alias chain to the primitive's Bézier array; the NetScript context
format then reads the primitive's extension and emits `linear(…)` in CSS and in
`tokens.json`. Readers without the extension, including Style Dictionary's
built-in `cubicBezier/css` transform, get the Bézier fallback. Figma receives
the CSS string as a STRING variable, like the other composite values.

Because every easing role shares the `cubicBezier` type, an app override can
point any easing role at any other, including the `linear()` carrier:

```json
{
  "semantic": {
    "motion-duration-enter": { "$type": "duration", "$value": "{semantic.motion-duration-slow}" },
    "motion-easing-settle": { "$type": "cubicBezier", "$value": "{semantic.motion-easing-enter}" }
  }
}
```

Tokens do not change under `prefers-reduced-motion`. Every consumer declares its
own reduced-motion behavior: one-shot enter and exit animations collapse to
`animation-duration: 0.01ms`, so their end states still apply.

## Chart roles

Charts read only `--ns-chart-*` roles. Every preset resolves all of them in
Light and Dark. Color values stay Figma primitives: the roles below are aliases
or `color-mix()` derivations, never new literals.

| Roles | Use | Construction |
| --- | --- | --- |
| `chart-1` … `chart-5` | Categorical series | The preset's Figma chart palette |
| `chart-6` … `chart-8` | Categorical series | Aliases of the shared ramp steps, chosen per preset and scheme |
| `chart-sequential-1` … `7` | Magnitude, low to high | Sequential hue over `bg` at 16, 32, 48, 64 and 82% (OKLab); the hue; 70% hue over `fg` |
| `chart-heatmap-0` … `5` | Matrix cells | `chart-track` for empty cells; hue over `bg` at 30, 52 and 76%; the hue; `chart-sequential-7` |
| `chart-diverging-1` … `7` | Polarity around a midpoint | Warm pole, two OKLab steps toward the neutral midpoint (66, 33%), the midpoint, two steps, cool pole |
| `chart-track`, `chart-grid`, `chart-axis` | Bar tracks, gridlines, baseline | `fg` over `bg` at 8, 12 and 32% (sRGB) |
| `chart-threshold` | Dashed target line | `muted-fg` |
| `chart-tooltip-bg`, `chart-tooltip-fg` | Chart tooltip | `tooltip-bg`, `tooltip-fg`; outline it with `tooltip-border`, since the surface can match the card in Dark |

The categorical set has eight slots. Assign them in fixed order and never cycle
them: a ninth series folds into "Other" or small multiples. Slots 6–8 keep one
hue family in both schemes. They were chosen from the shared ramps (amber, blue,
ember, grass, indigo, lime, orange, teal, tomato, violet; red stays reserved for
destructive) by maximizing the hue gap to the preset's own slots, under these
gates in both schemes:

- 3:1 against every chart surface;
- OKLCH lightness 0.43–0.78 in Light and 0.48–0.70 in Dark, chroma at least 0.10;
- adjacent pairs 5–6, 6–7 and 7–8 at least ΔE 15 (OKLab × 100) under normal
  vision, and at least ΔE 8 under simulated protanopia and deuteranopia
  (Machado 2009). Liquid's 6–7 pair is the one exception: ΔE 7.98 in Light and
  6.97 in Dark under simulated deficiency (28 and 29 under normal vision), above
  the floor of 6. Charts that use it keep the 2px surface gap and a legend;
- no slot closer than ΔE 6 to any other slot.

The shared ramps have no pink or cyan hue, so in some presets a non-adjacent
pair shares a hue family and differs mainly in lightness
(Tactile's slots 1 and 6, Liquid's 2 and 6). Charts always carry a legend, so
color is never the only identity cue.

The sequential hue is the preset's first chromatic slot: `chart-2` in NS One and
the Studio flavors, whose `chart-1` is ink, and `chart-1` elsewhere. Low steps
recede toward the surface in both schemes. In Dark the ramp rises toward the
light ink and the diverging poles use the Dark ramp steps (orange 9, blue 10
instead of 11 and 11), so each scheme has its own selected values rather than an
inversion. Neutrals mix in sRGB so gridlines stay visible on a pure black ground.

Text in a chart wears text roles (`fg`, `muted-fg`), never a series color.

## Theme set and language presets

Scheme aliases Theme set, whose A mode selects Theme and B mode selects Theme B.
The selected collection then uses its own language mode. Studio flavor, Base gray,
Base accent and Density retain their own active modes throughout the alias chain.
Theme/Theme B/Theme set share WEB names: import emits each once through Theme set.
Unexpected shared names fail; the four existing rule-width migrations remain explicit.

All 24 presets build: NS One; seven Studio flavors; Ledger, Signal, Glass,
Filigrane, Tonal, Brutal, Fluent, Tactile, Pixel; Bloom, Cupertino, Liquid, Terminal;
and the faithful macOS 27 (`macos-27`), Apple Classic (`apple-classic`) and Fluent 2 Web
(`fluent-2-web`). All three faithful modes fully resolve and retain Figma-exported
values without core overlays or fallback to NS One. Legacy-only compatibility roles
remain available in every preset. Base inputs affect only aliases that reach them;
Theme B's own gray/accent values are not replaced by Base collection defaults.

The existing Bloom, Cupertino, Liquid and Terminal ids now select their namesake
Theme B modes. They no longer share Tonal, Glass or Signal scalar defaults. Studio
and Fluent core roles also follow the current export rather than old pack overlays;
Brutal's shadow x comes from Theme set. These are intentional value updates.

`TokenPreset.themeSet` is optional for existing callers (default A), explicit for
built-in presets. New opacity roles are unitless DTCG numbers. DTCG 2025.10 has no
fontStyle type: an Italic style uses a regular fontWeight carrier with exact CSS
and original Figma style metadata; CSS emits `italic` and Figma output retains
`Italic`. Other weight styles remain numeric fontWeight values.

## Validation and contrast feedback

From this package directory:

```sh
deno task tokens:sources:check
deno task tokens:validate
deno task tokens:report
deno task tokens:check
```

`role-manifest.json` is the independent code vocabulary and type contract. Import
and build never regenerate it. Unknown, missing, duplicate or changed-type
exports fail before SD serialization. Source-level alias validation also checks
values that a later modifier would otherwise overwrite.

`contrast-pairs.json` declares intentional foreground/background uses and paint
stacks. Every foreground and named background must be covered in its owning
language; shared roles apply to all presets. Core input/control boundaries and
focus require 3:1, and text requires 4.5:1. Chart series 1–8 require 3:1 against bg,
card-bg and card, plus the owning Cupertino/Liquid/Fluent chart surfaces. Explicit
l/d chart and surface intermediates are checked only in their matching scheme.
Every code/syntax role requires 4.5:1 on code-bg; removing a required chart surface
or syntax pair fails coverage. The Terminal key variant is measured
in Terminal. Fluent's outer 2px indicator provides the focus contrast; its inner
1px decorative line is not treated as a standalone indicator.

Color.js measures native oklch components with CSS gamut mapping and sRGB
source-over alpha compositing against the opaque preset ground. Hex output does
not quantize the values before measurement. The report includes every measured
use; it does not omit accepted failures from the count.

An inactive UI text pair must explicitly declare `"exemption": "inactive-component"`.
The foreground must be a text role named `state-disabled-*` or `*-disabled`, and
its recorded threshold stays 4.5. Background names alone never exempt active text;
muted, hover, read-only, chart and focus uses retain their requirements. Before
adding an annotation, audit component consumers and aliases to confirm that the
role is used only for inactive UI text. Any active consumer needs an active-use
pair without this annotation. This policy applies the inactive-component exception
in [WCAG 2.2 SC 1.4.3](https://www.w3.org/TR/WCAG22/#contrast-minimum).

Exempt uses are measured even when they pass, remain in the total check count,
and appear in `exempt` with a reason and criterion. Unknown annotations, annotations
on non-text/active roles, and annotations applying to no context fail validation.
An exemption never consumes an exact source exclusion; an obsolete exclusion for
an exempt use fails as stale. Pair data remains version 1 with additive metadata.

`contrast-exclusions.json` binds one preset, scheme, pair, threshold, measured
ratio and rendered foreground/background colors, with source provenance and a
reason. Ratios are recorded to twelve decimal places after the AA decision.
Unused, fixed, changed or duplicate entries fail. Figma values stay unchanged;
the owner corrects and re-exports them. NS One owns its legacy colors: S1c adjusts only primary/secondary hover, destructive,
input-border and ring semantic values to meet AA, preserving its primitive palette and geometry.
The legacy CSS prefix is synchronized with those owned values. Shipped exclusions are empty.
Component destructive text and icons use `destructive-text`; `destructive` is a solid fill.
The component-colors regression prevents a fill correction from lowering label contrast.

The required negative controls deliberately exit nonzero:

```sh
deno task tokens:validate --negative-control=unknown-name
deno task tokens:validate --negative-control=raw-semantic
deno task tokens:validate --negative-control=contrast
deno task tokens:validate --negative-control=exempt-active
```

The package tests invoke the real checker for all four controls. A separate
policy regression rejects unpaired roles, missing focus checks, weakened text
thresholds and stale exclusions. `tokens:report` emits JSON on stdout; the normal
validation task also prints its source-freshness preflight.

The internal report script re-measures with zero exclusions, so fixed exceptions
cannot survive a refresh. From this package directory, after updating source inputs
and embeddings:

```sh
deno run --lock=deno.lock --frozen --allow-read --allow-write --allow-env scripts/report-token-contrast.ts --write-exclusions --report-dir ../../.llm/runs/<run>
deno task tokens:embed
```

It writes every failing pair with preset, scheme, foreground role, background paint
stack, unrounded-decision ratio and required ratio to `failing-pairs.json`. The JSON also includes every exempt measurement with roles, source, reason and
criterion, separately from failures. The short
`failing-pairs.md` table enumerates every preset/scheme, including zero failures, measured uses
and disabled-exempt counts; the JSON `contexts` array carries the same totals.
Omit `--write-exclusions` for a report without updating policy. The #2506 source value pass and S1c code corrections leave zero active failures and zero
exclusions. The existing `accent-fg/accent-hover` pair uses the theme-aware Scheme hover;
Base accent's dark-only `accent-solid-hover` remains source data, without an invented label use.
Liquid's tinted-primary material is primary-button glass: its white `liquid-primary-fg` label
is measured instead of pairing every Liquid text role with it.

## Consuming app commands

From a NetScript workspace, select an app with `--app dashboard` (or point
`--project-root` to the Fresh app itself):

```sh
netscript tokens init --app dashboard --preset studio-utility
netscript tokens build --app dashboard
netscript tokens clean --app dashboard
```

Init copies the eight bundled DTCG source documents into `tokens/source/`, writes
`tokens.config.json`, and creates `tokens/semantic.tokens.json`. Existing copies
require explicit `--force`. Edit the final alias layer, for example:

```json
{
  "semantic": {
    "radius-md": { "$type": "dimension", "$value": "{semantic.radius-lg}" }
  }
}
```

Build validates all contexts before writing five core web assets. Add `--previews` to write the 24 separate development preview styles. App builds skip catalog-only Figma formats. The public
builder owns DTCG, alias, reference, type and name validation. CLI application
logic uses the existing filesystem port; its lazy engine adapter imports this
package's public `tokens` entrypoint only for token commands. Clean retains the configured `theme-preset.json`, app
styles, settings, overrides and source copies; it loads only lightweight file metadata. Build also works before init using
bundled sources, retaining an installed registry preset and detecting the
conventional override when present. The detailed command reference documents
configuration and explicit override precedence.

New scaffolds read font requests and fixed preset axes from the generated JSON.
`data-theme` is the language, `data-scheme` is light/dark, `data-density` reports
fixed geometry, and Studio adds `data-flavor`. The toggle retains the `ns-theme`
preference key. The legacy light/dark data-theme selectors remain supported.
See docs/site/web-layer/how-to/customize-fresh-ui.md for merging this into an
existing app-owned shell and registry copies. NS One remains the default;
`/design/tokens?preset=studio-utility` previews Utility in development only.
Leaving a language preview uses document navigation: its root attributes, fonts
and optional stylesheet belong to the document shell, outside Fresh's page partial.
Home and Components therefore restore the configured preset; browser Back restores
the preview.

Authoritative JSON is embedded as gzip-compressed typed TypeScript for publication; raw JSON and registry copy sources are excluded from the published file set. Registry data loads only inside CLI registry commands. Run
`deno task tokens:embed` after editing source JSON and `tokens:embed:check` to check
freshness without changing files. `tokens:build` refreshes these embeddings before
and after generating outputs; the token, source and registry asset checks verify them.


## CSS loading budget

Every app stylesheet contains its configured light/dark preset and NS One
compatibility only (two effective contexts for NS One, four for another preset).
The build also emits `presets/<id>.css` for all 24 presets. A theme registry item
installs its own CSS as assets/tokens.css. Install `ui:add theme-previews` or run `tokens build --previews` to opt in to separate files under
static/presets; the development shell links one only when an allowlisted design
preview differs from the configured preset. Normal app pages load no preview CSS.
All 96 inputs still build, and all 88 outputs participate in read-only freshness.
The CLI writes five core files by default and 29 with `--previews`. Clean removes generated CSS/catalog/font files and any known preview CSS, preserving the selected preset, settings, source files and app styles. CI bounds app contexts/declarations and
bytes so unrelated preset CSS cannot return to the default stylesheet.

The native publish-file-set test enforces a 5,000,000-byte total budget for the
uncompressed package sources. Default NS One token CSS has a 6,700-byte gzip
budget: legacy CSS is an exact byte prefix, core/component aliases retain their
transitive dependencies, and unused language packs/ramps stay in design data.
Production routes import only preset/font metadata; the full manifest and preview
resolver are reachable only through development design routes. `--force` replaces
the managed `tokens/source/` tree, including stale files.

The exported Figma emphasis names (`weight-em`, `studio-weight-em`) currently mix
Italic with numeric body weights across modes. They cannot be used in one fixed CSS
font property across every preset. Consumers must inspect `sourceStyle`/`figmaStyle`
when present; a standard DTCG reader sees the regular-weight carrier for Italic.
The architecture debt register tracks splitting style and weight names before the
next stable design-system release. No shipped component currently consumes them.
