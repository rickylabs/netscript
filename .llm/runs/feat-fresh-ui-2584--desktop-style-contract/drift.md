# #2584 drift

Drift between the S3 phase-2b checkpoint (closed PR #2538, `3249723`), the issue text and the
branch as merged onto current `main`. Each entry states the resolution.

1. **Budget rule.** The checkpoint's "x1.02 headroom" rule is gone. `payload-budgets.ts` now
   carries the only CSS growth policy: raise in the change that adds components, round up to the
   next 1,000 raw / 100 gzip bytes, name the items. `componentCss` 325,000/42,400 ->
   384,000/51,500 and `blocksCss` 25,000/4,000 -> 36,000/6,000 follow that rule. No parallel rule.
2. **SidebarShell.** Main (#2612, #2830) replaced the checkpoint's native-disclosure plus hydrated
   modal drawer with an off-canvas drawer opened by `SidebarToggle`. Dropped from the port: the
   checkpoint shell's `sidebarOpen`/`defaultSidebarOpen`/`onSidebarOpenChange`, sidebar events,
   the toggle's `sidebar-support` dependency, and the shell browser cases for disclosure, hydrated
   modal and controlled dismissal. Kept: nested navigation groups, level/count/marker/chevron,
   docs/chat layouts, rail and floating/inset variants. `gap-tests/shell.spec.ts` and the
   contracts README shell section now describe the drawer.
3. **StatsGrid narrow layout.** Main #2783 made the automatic grid two-up below 36rem. Kept main's
   rule; the ported spec now expects two columns there (explicit `columns` still auto-fit to one).
4. **CodeBlock selectors.** Main added `data-part="code"` on `<code>`; six ported gap selectors
   updated.
5. **Docs component generator.** Main #2560 (after the checkpoint base) requires a preview for any
   registry item whose required props cannot be synthesized. Added previews for anchor-nav,
   attachment, attribute-chip, file-tree, hero, questionnaire, trace, toc, resizable and
   file-path-chip.
6. **K3 DesktopDialog keyboard/APG.** The catalog claimed the modal dialog pattern (focus cycle,
   restore trigger focus). The browser surface is a native `<dialog open>` rendered in flow; the
   host owns modality and removal. K3 apg/keyboard now say exactly that.
7. **Figma-only Desktop states.** The ledger's notification tone axis and meta line, and the
   update prompt's available/downloading/error states, have no shipped API: the SDK ready event
   exposes only `applyMode` automatic/manual. Not invented; recorded as design-only.
8. **DesktopOnly browser proof.** Workspace member resolution maps `@netscript/sdk/*` to the local
   SDK (pulling `@orpc`) inside the gap bundle, so DesktopOnly is proven by SSR/unit tests and
   `isDesktopBindingAvailable`, not the browser fixture.
9. **Native OS proof.** No native dialog/notification/update UI is opened by any test (#859).
10. **Doc-lint debt (#2531).** The checkpoint recorded 123 TS + 1 JSON. Current `main` is 124 TS +
    1 JSON (the +1 comes from main's combobox changes, files identical to main here). This branch
    adds 0. A private-type-ref introduced by `getStyleExtensions` was fixed by exporting
    `StyleExtension`/`StyleExtensionType` from `registry-v2.ts`.
11. **Modifier-class guard.** The dialog surface first used BEM modifier classes; the
    legacy-modifier guard rejects them. Styling now keys on the existing `data-kind` axis and
    `type='button'`.
12. **Branch base.** Work started on `dc61736c4`; `main` gained #2838 (generated MCP docs files
    only) and is merged before the generated carriers are rebuilt.
13. **Mobile sidebar trigger.** The port carried the checkpoint's 32px inline-flex trigger into the
    `max-width: 1024px` block. Main's gallery geometry expects the control-height-sm trigger
    (28px); main's `display: flex` sizing is restored.
14. **Base selected nav state.** The checkpoint gave the theme-agnostic
    `.ns-dashboard__nav-item[data-state='selected']` rule a `--ns-nav-active` fill and dropped the
    `[aria-current='page']` selector. NS One maps `--ns-nav-active` to solid `--ns-primary`, so the
    current link failed contrast in dark (3.41:1). Main's base rule (foreground and weight only,
    both selectors) is restored; the Studio Utility scoped fill is unchanged.
15. **Figma token-role grammar.** The StatsGrid KPI role `kpi/bg-1..4` is not a legal range (a
    range must be a whole numeric segment); it is now the sibling shorthand `kpi/bg-1|2|3|4`.
16. **Reference exports.** `docs:exports-drift` requires every export on the Fresh UI reference
    page; `StyleExtension`, `StyleExtensionType`, `getStyleExtensions` and
    `STYLE_EXTENSIONS_META_KEY` are now listed, with a style-extension subsection.
17. **README fences.** The ported README examples imported copied components from
    `@/components/ui/*` or relative paths, which neither the scaffold (`@app/`) nor the README
    fence gate resolves: 9 new type errors over a ceiling `main` already meets (5 errors, 4
    READMEs). The fences now use `@app/components/ui/` with a reasoned `no-check`; the gate is
    back to `main`'s census (5 errors, 4 READMEs; 5 exempt, 128 checked against a floor of 73) and
    its ceiling is unchanged. The Desktop controls' scope sentence now uses product language
    instead of a test note with an issue reference.
18. **Direction preview.** The docs generator synthesizes a text child for `direction`, which
    `Direction` rejects without `as` (it needs one native element child), so its isolated preview
    threw before signalling ready. A rich preview (`as="section" dir="rtl"`) now mounts it.
19. **Builder JavaScript budget.** The hosted docs browser test counts every JS response on
    `/create`, including the workspace preview. The 17 added identities add one lazy loader entry
    each to `preview.js` (+292 gzip, measured by stripping them), and the audited StatsGrid and
    DataTable parts render in the workspace preview: 38,506 gzip against 38,000. Neither chunk has
    module-load code to tree-shake, so `builderJavaScript` gzip follows the growth rule at the
    constant (next 100 bytes: 38,600, items named); raw stays 120,000 (105,441 measured).
20. **Budget ceilings accepted for this wave (round 2).** The coordinator accepted
    `componentCss` 51,500 gzip, `blocksCss` 6,000 gzip and `builderJavaScript` 38,600 gzip as
    raised, with no further growth this round beyond what the review fixes and the `main` merge
    need; any overshoot is clawed back, not raised. Payload reclaim (cn.ts tailwind-merge, Utility
    CSS tail dedupe or pack split) is a separate follow-up and is not done here. With #2844
    (`/create` builder, 37,875 / 38,000), whichever lands second inherits the 38,600 ceiling; the
    combination is estimated at about 38,4xx gzip, under it.
21. **Round-2 review fixes and byte reclaim.** DesktopDialog's secondary action used
    `--ns-border-control`, which equals `--ns-primary-stroke` in dark; it now uses the outline
    button roles (`--ns-border`, `--ns-border-hover`). The three Utility action blocks reset
    `padding-block` so `min-height` resolves to the 28px small control, and the notification
    action keeps `flex-basis: auto` below 30rem. These pushed `componentCss` to 51,503 gzip (3
    over); removing resets of properties the base rules never set (`box-shadow`/`transform` on the
    dialog, notification and update-prompt rest states, `box-shadow`/`transform` on the dialog
    hover, all three on the notification hover, `opacity` on the update-prompt hover) brings it to
    383,417 raw / 51,481 gzip, below the post-merge 51,483. The ceiling is unchanged.
22. **Style-extension slot target.** The reference page described slots as
    `slot:<style-item>/<name>`; the reader emits `slot:<name>` and scopes only blocks
    (`block:<style-item>/<name>`). The page now matches the code and the registry README.
23. **`main` merge (#2837).** `gap-fixture.tsx` keeps this branch's route chain and adds #2837's
    standalone `?fixture=toast` branch after `foundations`; the generated carriers took `main`'s
    side and were rebuilt in order after the merge.
24. **Round 3: builder budget overrun after the #2844 merge.** Merging `main` 7ceaea816 (two-pane
    `/create` builder) put browser-measured initial `/create` JavaScript at 39,098 gzip against
    38,600. Per-file growth vs `main` (37,879): SidebarShell plus `lib/sidebar-navigation.tsx`
    +666, StatsGrid audited parts +261, primitives icon table (`grip-vertical`) +105, DataTable
    parts +103, Preact core (`cloneElement`, from `direction.tsx`) +80, other files +4. The
    preview loader table was already lazy (preview.js identical on both sides), and a lazy
    `ICON_SETS` import made things worse (39,222): `deno bundle` splits at file granularity, and
    the icon sets share `primitives.tsx` with `Icon`. Deferring only overview-unrendered component
    code bottomed out at 39,006, so the coordinator approved two options outside component scope
    instead of raising the ceiling.
25. **Search palette on first use.** `base.vto` no longer loads `docs/search.js`. `shell.js`
    owns the dialog lifecycle (trigger click and Space, Cmd/Ctrl+K toggle, Enter guard, Escape,
    backdrop click, focus return, reload button) and imports `search.js` on the first open; the
    input is focused before the import, so an early query is searched once the module arrives
    (`opened()`), and a result opening closes with `returnValue` `navigate` instead of a module
    flag. A failed import shows the same unavailable state and resets the cached promise, so the
    trigger stays usable. Shell +723 gzip, search.js −3,162 from initial requests. This also
    completes the search.js deferral listed under #2863.
26. **Direction without cloneElement.** The child boundary is built with
    `h(type, { key, ref, ...props, ...attributes })`, the same result for a native element, which
    keeps `cloneElement` out of the shared Preact chunk (−80 gzip). A contract test now pins key,
    children and `boundaryRef` replacing the child ref on the child path. Result: 100,236 raw /
    36,567 gzip initial `/create` JavaScript; all ceilings unchanged (#2863 owns lowering them).
