# Changelog

## Unreleased

- Add pluggable icon sets: `defineIconSet`, `IconProvider`, `useIconSet`, an `iconSet` prop on
  `Icon`, `IconName` widening through `IconNameRegistry`, and the curated `ICON_SETS` (`lucide`,
  `minimal`, `geometric`, `sharp`).
- Draw `Icon` strokes with `vector-effect="non-scaling-stroke"`, so `--ns-icon-stroke-width` is
  exact CSS pixels at every size. Themes without the token now draw the `2` fallback as 2 CSS
  pixels at every size instead of scaling it with the icon.
- Keep a loading `Button` focusable: it renders `aria-disabled`, `aria-busy` and `type="button"`
  instead of `disabled`, and ignores activation until loading ends. `disabled` still disables.
- Size a button's spinner by the icon tokens it replaces, add `box-sizing: border-box` to the
  spinner, and keep its track and arc distinct in forced colors.
- Make the closed mobile `SidebarShell` drawer `inert`, move focus into it on open, and return focus
  to `SidebarToggle` on Escape or backdrop close. Navigation anchors keep their link role inside
  `<ul>`/`<li>` lists.

- Add `@netscript/fresh-ui/token-config` for lightweight output-file and preset metadata.
- Bound published assets with one compressed carrier per source and a five-MB publish budget.
- Make design preview styles opt-in and retain only used NS One roles in app CSS.
