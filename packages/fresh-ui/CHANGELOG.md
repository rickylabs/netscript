# Changelog

## Unreleased

- Add pluggable icon sets: `defineIconSet`, `IconProvider`, `useIconSet`, an `iconSet` prop on
  `Icon`, `IconName` widening through `IconNameRegistry`, and the curated `ICON_SETS` (`lucide`,
  `minimal`, `geometric`, `sharp`).
- Draw `Icon` strokes with `vector-effect="non-scaling-stroke"`, so `--ns-icon-stroke-width` is
  exact CSS pixels at every size. Themes without the token now draw the `2` fallback as 2 CSS
  pixels at every size instead of scaling it with the icon.
- `defineIconSet` returns a frozen deep copy and accepts only SVG number syntax in a `viewBox`. The
  `geometric` set draws its dots (`info`, `circle-alert`, `alert-triangle`, `shield-alert`) as
  small squares that its butt caps paint.
- Keep a loading `Button` focusable: it renders `aria-disabled` and `aria-busy` instead of
  `disabled`, keeps its `type`, and cancels activation until loading ends, so neither a repeat click
  nor implicit form submission (Enter in a text field) submits again. `disabled` still disables.
- Give a button's default-size `Icon` and its loading spinner one icon-token slot per size, so the
  label and button width stay put while loading. Add `box-sizing: border-box` to the spinner, and
  keep its track and arc distinct in forced colors.
- Hide the closed mobile `SidebarShell` drawer from first paint, before `SidebarToggle` hydrates,
  then keep it `inert`. Move focus into it on open; return focus to the toggle on Escape or backdrop
  close; close it when Tab leaves it, including onto the toggle it covers; and reset it when the
  toggle unmounts. Navigation anchors keep their link role inside `<ul>`/`<li>` lists.

- Add `@netscript/fresh-ui/token-config` for lightweight output-file and preset metadata.
- Bound published assets with one compressed carrier per source and a five-MB publish budget.
- Make design preview styles opt-in and retain only used NS One roles in app CSS.
