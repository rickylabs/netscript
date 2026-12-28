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

These rules cover the built-in themes. A developer's own brand color, surface
settings (`gray`, `tint`, `ground`), areas (`sidebar`, `topbar`), the error color
(`errors`), catalog font settings (`body`, `heading`, `label-font`, `number-font`),
and shape settings (`corners`, `card-corners`, `button-corners`, `field-corners`,
`density`, `shadows`, `borders`, `lines`) have no Figma source, so
`generateBrandTheme` derives and checks them in code:

1. `deriveSurfaceColors` sets every gray role of the theme: surfaces, lines, text and
   shadows. A role counts as gray by its name and its color, so a new role needs no
   entry in a list. Its name must not contain a word of a color with a meaning of its
   own, such as `primary`, `success` or `chart`.
2. `deriveBrandColors` sets the roles with the brand color, on the new surfaces. The
   brand color itself stays on the buttons.
3. `deriveErrorColors` moves the error and delete roles to the chosen color (`orange`,
   `crimson`, or `magenta`). Chart and code colors stay.
4. `deriveLineColors` sets the borders of cards and the lines between parts (`quiet`,
   `clear`, or `ink`) from the gray of the theme. The borders of fields stay.
5. `correctRegisteredPairs` reads `tokens/contrast-pairs.json`. A text, line or chart
   color that is now too weak moves to the nearest OKLCH lightness that passes.
6. `deriveShadowDeclarations`, `deriveCornerDeclarations`, `deriveDensityDeclarations`
   and `deriveBorderDeclarations` write the shape roles (`shape-roles.ts`).
7. `deriveFontRoleDeclarations` sets the font roles. A weight of the theme that a
   chosen font does not have becomes the closest one it has, and
   `--ns-font-synthesis-weight: none` keeps the browser from drawing a bold itself.
8. `deriveAreaRules` writes rules for `sidebar` and `topbar`. Each sets every color
   role again that differs in this area, and the roles that refer to it. The top bar
   stays opaque, and the contrast pairs are corrected inside each area. When navigation
   moves from the top bar into an open phone drawer, it uses the sidebar colors.

`BrandThemeResult.adjustments` lists each correction (with `area` when it applies to
the sidebar or top bar). `checkTokensCssContrast` evaluates each area rule as a
CSS-inheritance overlay on the root and reports measurements with the area name.
`tests/tokens/brand-mixes.test.ts` applies random combinations of brand colors and
surface settings to every built-in theme and measures all registered pairs.
`NETSCRIPT_THEME_MIXES` sets how many mixes it tries, and `NETSCRIPT_THEME_SEED`
repeats a run.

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

## Text case and number font roles

Two code-owned roles decide whether short labels are written in capitals:

| Role | Value | Use |
| --- | --- | --- |
| `label-case` | `uppercase` in NS One, Studio Utility, Brutal and Pixel, otherwise `none` | Eyebrows, column heads, group labels |
| `badge-case` | `uppercase` in NS One, Brutal, Pixel, Signal, Studio Signal and Terminal, otherwise `none` | Badges and status words |

Component CSS reads them through `text-transform: var(--ns-label-case, uppercase)`
and never writes `uppercase` itself. In a preset with `label-case: none`,
`tracking-wide` and `label-tracking` follow `tracking-label`, because wide
tracking belongs to capitals.

Labels take their font from `font-eyebrow`. Counts, record ids and durations take
it from the code-owned role `font-number`: the monospace font in Studio Utility,
`font-data` in every other preset. `font-mono` is for code, keys, hashes,
addresses and paths.

A theme that sets capitals on a few captions only, such as Cupertino and Liquid,
keeps `none` here. Its component style draws those captions.

DTCG 2025.10 has no text case type. The token is a number, 1 for capitals and 0
for the written case, and `$extensions.netscript.css` holds the CSS keyword.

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
literal durations or curves. The toast island hides a toast when the wrapper's
own `ns-toast-exit` animation ends, so its timing lives only in CSS; animations
on the wrapper's pseudo-elements or children, or under other names, do not end
it, and dismissing an exiting toast again does nothing. The sheet's enter has no fill
mode: at rest the open sheet has no transform, so it is not the containing block
of fixed children such as a toast region.

DTCG 2025.10 has no type for a CSS `linear()` easing. `motion-easing-settle`
keeps the `cubicBezier` type: `$value` is the nearest cubic Bézier,
`[0.25, 0.3, 0.1, 1]`, and `$extensions.netscript.linear` lists the exact stops.
A number is an output progress spaced evenly; a `[output, input]` pair places a
stop at an input progress from 0 to 1. The stops sample
`1 - (1 + ωt)e^(-ωt)` with `ωT = 8`, normalized to end at 1. Style Dictionary v5
resolves the alias chain to the primitive's Bézier array; the NetScript context
format then reads the primitive's extension. Token CSS declares the Bézier,
`cubic-bezier(0.25, 0.3, 0.1, 1)`, in every preset rule and overrides it with
`linear(…)` inside `@supports (animation-timing-function: linear(0, 1))`, so a
browser without `linear()` keeps the curve instead of the initial `ease`.
`tokens.json` carries the `linear(…)` string. Readers without the extension,
including Style Dictionary's built-in `cubicBezier/css` transform, get the
Bézier. Figma receives the exact `linear(…)` string as a STRING variable in both
modes, and the variable description names the Bézier fallback.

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
| `chart-threshold-halo` | Backing stroke under the target line | `card`; draw it as a wider solid stroke under the dashed line |
| `chart-tooltip-bg`, `chart-tooltip-fg` | Chart tooltip | `tooltip-bg`, `tooltip-fg`; outline it with `tooltip-border`, since the surface can match the card in Dark |

The categorical set has eight slots. Assign them in fixed order and never cycle
them: a ninth series folds into "Other" or small multiples. Slots 6–8 keep one
hue family in both schemes, drawn from the shared ramps (amber, blue, ember,
grass, indigo, lime, orange, teal, tomato, violet; red stays reserved for
destructive). Studio Utility draws only from blue, grass, indigo, lime, teal and
violet, so its accents stay restrained: no copper, orange or red. Every choice
passes these gates in both schemes:

- 3:1 against every chart surface;
- OKLCH lightness 0.43–0.78 in Light and 0.48–0.70 in Dark, chroma at least 0.10;
- adjacent pairs 5–6, 6–7 and 7–8 at least ΔE 15 (OKLab × 100) under normal
  vision, and at least ΔE 6 under simulated protanopia, deuteranopia and
  tritanopia (Machado 2009);
- no slot closer than ΔE 6 to any other slot under normal vision.

Within the gates, the selection lifts the weakest simulated pair involving slots
6–8 to at least ΔE 2 where the ramps allow, then keeps the fewest such pairs
under ΔE 6, the fewest normal-vision pairs under ΔE 10 and the fewest under the
target of ΔE 8.

The sequential hue is the preset's first chromatic slot: `chart-2` in NS One and
the Studio flavors, whose `chart-1` is ink, and `chart-1` elsewhere. Low steps
recede toward the surface in both schemes. In Dark the ramp rises toward the
light ink and the diverging poles use the Dark ramp steps (orange 9, blue 10
instead of 11 and 11), so each scheme has its own selected values rather than an
inversion. Neutrals mix in sRGB so gridlines stay visible on a pure black ground.

Text in a chart wears text roles (`fg`, `muted-fg`), never a series color.

### Exception pairs need secondary encoding

Ten ramps cannot keep eight hues apart for every reader, and the shared ramps
have no pink or cyan hue. `chart-cvd-exceptions.json` lists every pair involving
slots 6–8 that falls under ΔE 8 in any of the three simulations, with the
weakest simulation and its measured ΔE. The token tests rebuild every preset and
scheme and fail on an unlisted, unused, changed or duplicate entry.

Wherever both slots of an exception pair can appear in one chart, the chart must
identify its series without color: direct labels on the series, keyed patterns
or marker shapes, or a labelled data table. A color-only legend is not enough. In
every preset but Filigrane an exception pair appears from the sixth series, and
in Filigrane from the seventh, so in practice every chart that uses slot 6 or
later carries one of these encodings.

| Preset | From series | Pairs | Light | Dark |
| --- | --- | --- | --- | --- |
| `ns-one` | 6 | 4 | 3–7, 2–8 | 2–6, 4–6 |
| `studio-utility` | 6 | 12 | 2–7, 5–7, 3–8, 4–8, 6–8 | 2–6, 4–6, 5–7, 2–8, 3–8, 4–8, 6–8 |
| `studio-cloud` | 6 | 15 | 4–6, 2–7, 3–7, 4–7, 2–8, 5–8, 7–8 | 2–6, 4–6, 2–7, 3–7, 4–7, 6–7, 2–8, 5–8 |
| `studio-workshop` | 6 | 14 | 4–6, 2–7, 3–7, 4–7, 2–8, 4–8, 6–8, 7–8 | 2–6, 4–6, 2–7, 3–7, 4–7, 6–7 |
| `studio-playful` | 6 | 5 | 4–6, 3–7, 2–8 | 2–6, 4–6 |
| `studio-ledger` | 6 | 4 | 3–7, 2–8 | 2–6, 4–6 |
| `studio-atelier` | 6 | 5 | 4–6, 3–7, 2–8 | 2–6, 4–6 |
| `studio-signal` | 6 | 5 | 4–6, 3–7, 2–8 | 2–6, 4–6 |
| `ledger` | 6 | 4 | 3–7, 5–7, 1–8 | 2–6 |
| `signal` | 6 | 9 | 3–6, 1–7, 4–7, 1–8, 2–8, 5–8 | 3–6, 2–8, 5–8 |
| `glass` | 6 | 11 | 2–6, 4–6, 1–7, 2–7, 3–7, 5–7, 1–8, 3–8 | 2–6, 3–7, 5–7 |
| `macos-27` | 6 | 10 | 2–6, 4–6, 1–7, 2–7, 5–7, 3–8, 5–8 | 1–7, 1–8, 3–8 |
| `apple-classic` | 6 | 8 | 2–6, 4–6, 1–7, 2–7, 3–8, 5–8 | 1–7, 2–7 |
| `fluent-2-web` | 6 | 9 | 1–6, 3–6, 3–7, 4–8 | 1–6, 4–6, 3–7, 1–8, 5–8 |
| `tonal` | 6 | 12 | 3–6, 2–7, 3–8, 4–8, 5–8, 6–8 | 3–6, 1–7, 2–8, 3–8, 5–8, 6–8 |
| `bloom` | 6 | 5 | 2–7, 4–7, 1–8 | 3–6, 1–8 |
| `cupertino` | 6 | 14 | 1–6, 3–6, 2–7, 4–7, 1–8, 2–8, 3–8, 5–8 | 1–6, 3–6, 2–7, 4–7, 3–8, 5–8 |
| `liquid` | 6 | 18 | 1–6, 2–6, 5–6, 2–7, 4–7, 1–8, 2–8, 4–8, 5–8, 6–8, 7–8 | 2–7, 4–7, 1–8, 2–8, 4–8, 6–8, 7–8 |
| `fluent` | 6 | 12 | 3–6, 2–7, 5–7, 1–8, 3–8, 5–8, 6–8 | 1–6, 3–6, 5–7, 1–8, 4–8 |
| `brutal` | 6 | 13 | 2–6, 3–6, 4–6, 1–7, 3–7, 4–7, 2–8 | 3–6, 1–7, 3–7, 4–7, 5–8, 6–8 |
| `filigrane` | 7 | 3 | 3–7, 6–8 | 6–8 |
| `terminal` | 6 | 9 | 3–6, 1–7, 4–7, 1–8, 2–8, 5–8 | 3–6, 2–8, 5–8 |
| `pixel` | 6 | 12 | 2–6, 1–7, 3–7, 5–7, 4–8 | 2–6, 4–6, 1–7, 3–7, 5–7, 4–8, 5–8 |
| `tactile` | 6 | 15 | 1–6, 3–6, 4–7, 1–8, 2–8, 5–8, 6–8 | 1–6, 3–6, 4–7, 1–8, 2–8, 3–8, 5–8, 6–8 |

### Threshold halo

The dashed `chart-threshold` line meets 3:1 against every chart surface, but on
a mark of similar luminance it can fall to about 1:1. Draw `chart-threshold-halo`
as a solid stroke a few pixels wider directly under it: the line keeps at least
3:1 against the halo, and the halo at least 3:1 against every categorical slot,
in every preset and scheme. The halo follows `card`; a chart plotted on `bg` can
point it at `{semantic.bg}` through an app override.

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

## Theme of the documentation

`theme-netscript` is the look of the NetScript documentation. Its source is
`tokens/netscript.tokens.json`, written by hand, and its contrast pairs are in
`tokens/netscript-contrast.json`. `scripts/netscript-theme.ts` builds the theme with the same
resolver and formats as the other themes. `tokens:build` writes `registry/theme/presets/netscript.css`
and `netscript.json`. `tokens:check` fails when they are old, and `tokens:validate` fails when a pair
is below its minimum.

The theme is for the documentation alone. It has no entry in `TOKEN_PRESETS`, so `/create/`,
`ui:theme` and the lists of themes do not offer it. Its registry items `theme-netscript`,
`style-netscript` and `netscript-icons` are in `registry.docs.json`, not in `registry.json`. The
packages, the MCP server, the hosted registry and `/design` read `registry.json`, so they do not
have them.

It adds two families of names to the shared roles:

| Names | Use |
| --- | --- |
| `--ns-depth-*` | Surfaces, edges and the two sides of a raised surface in four tones: quiet, full, signal and ink |
| `--ns-plot-*` | Marks of a chart that the chart roles do not name |

A value that has a shared role is written there and has no second name:

| In the design | Role |
| --- | --- |
| `--ns-depth-code-function` | `--ns-code-syntax-function` |
| `--ns-plot-band` | `--ns-chart-track` |
| `--ns-plot-mark-edge` | `--ns-chart-7` |
| `--ns-plot-next-bottom` | `--ns-depth-bottom-signal` |
| `--ns-plot-blue`, `-ochre`, `-violet`, `-green` | `--ns-chart-3`, `-4`, `-5`, `-6` |
| `--ns-plot-heat-0` to `-5` | `--ns-chart-heatmap-0` to `-5` |
| `--ns-plot-blue-0` to `-5` | `--ns-chart-sequential-1` to `-6` |
| `--ns-plot-on-signal-heat` | `--ns-plot-on-heat` |

`style-netscript` adds the surfaces. A raised surface has a left and a bottom side of 3 px, or 6 px
under the pointer. The sides are pseudo-elements, so they take no space, and a surface inside a
raised one stays flat. Text inputs are recessed. In high contrast, borders of 2 px replace the sides.
Under a finger, every control reacts in an area of 44 px and keeps its visible size. Each file in
`registry/styles/netscript/` holds the rules for one registry item, and the installer adds them to
the styles of that item.

`netscript-icons` copies the icons and marks of the theme to `lib/netscript-icons.ts`. Pass
`NETSCRIPT_ICONS` to `IconProvider`, and `NETSCRIPT_MARKS` to the `iconSet` prop of an `Icon` of
32 px or more.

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

The examples use `my-app-web`, the app created by `netscript init my-app`. Pass its name to
`--app` or pass its directory to `--project-root`.

```sh
netscript tokens init --app my-app-web --preset studio-utility
netscript tokens build --app my-app-web
netscript tokens clean --app my-app-web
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
uncompressed package sources. Default NS One token CSS has a 6,800-byte gzip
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
