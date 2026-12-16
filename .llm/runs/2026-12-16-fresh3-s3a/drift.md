# S3a drift against RFC 0017 §4.1 and #2808

The accepted inventory came from `65652e201a2e400dff19a96fd372eaf001dc48d7`. This
slice starts on `2584589c4a92f3b2ef764de209b3a59dc86afcd8`, including S1c, S2 and
the native history correction. I read #2808 on 2026-12-16. It still points to the
RFC for file lists and gates. S3a depends on S1c. S3d also depends on S2.

## Current surface

| Inventory | RFC | S2 base | S3a action |
| --- | ---: | ---: | --- |
| TS and TSX under Fresh UI `src/` and `registry/` | 259 | 324 | Checked all as a diagnostic control |
| Files using `JSX.*` in presentation and runtime | 19 | 21 | Moved the 19 plus notification anatomy and parts to top-level Preact DOM exports |
| Files using `JSX.*` in A2UI and MCP Apps | 4 | 4 | Verified all four under both versions |
| Files using `JSX.*` in registry components | 63 | 81 | Migrated sidebar-shell only |
| Files using `JSX.*` in registry islands | 1 | 2 | Migrated SidebarToggle only |
| Files using `JSX.*` in registry lib | 0 | 1 | Migrated the extracted sidebar navigation |

The counts use tracked `.ts` and `.tsx` files and a literal `JSX.` scan. The baseline has
109 matching files. That scan alone overstates some work and misses other errors.
The four RFC 0014 files have nine references, all to `JSX.Element`, which both
Preact versions export. The scoped compiler reported zero diagnostics in those files
on the base. Kept the declarations in `basic-components.tsx`, `fresh-ui-components.tsx`,
`render-helpers.ts` and `create-mcp-app-component.tsx` intact and verified the actual
A2UI and MCP Apps entrypoints, SSR and policy tests. This departs from the projected
four edits while keeping this entire local slice under 30 paths.

## Semantics and generated output

- The newer table implementation at the S2 base uses the `DataGridRow<T>` union in
  `src/presentation/data-grid-contract.ts`. That union and the sidebar extraction are
  already present in `9266e0d50`. No grid interface extends `AnchorHTMLAttributes`
  and there is no grid TS2312. The native row link gets its own `href` and keeps its
  implicit link role. The row remains a row. Negative fixtures reject a row role
  override on a link literal and a simultaneous destination and button action.
- SidebarShell now delegates to `registry/lib/sidebar-navigation.tsx`. It already
  emits `<ul role="list"><li><a …>` and its existing test explicitly rejects
  `role="listitem"`. Kept the native list item and verified all four sidebar tests.
- Shared dialog types also serve Drawer. The content getter accepts the same two
  roles as the component. Heading props omit the unbounded generic role. Accordion
  now types the native details element and can drop its casts. Combobox accepts text
  by default and permits search, email, tel and URL with a datalist. Its role is
  constrained to combobox. This narrows compile-time inputs. Both registered
  consumers use text. The notification item helper leaves role to its article.
- The unchanged JSON manifest and two schemas regenerate byte-for-byte in
  `src/registry/assets/registry.generated.ts`. The compressed copy-source barrel
  `registry.generated.ts` changed. Decompressed both revisions and compared all 226
  keys. Only the three sidebar sources differ, each matching the checked-in source.
  The generated MCP corpus changed only the Fresh UI `./interactive` row.
- The tracked implementation has 21 core paths, three sidebar paths, one existing
  consumer test and two changed generated paths. This log and the worklog bring the
  total to 29. There are no manifest, lockfile, catalog, CI or Fresh runtime edits.

## Open boundaries

The all-source Preact 11 control still fails. On the same 324 roots, the baseline
had 304 errors in 112 files. The implementation has 141 errors in 86 files, all in
the registry. Every remaining (file, line, column, diagnostic code) was present at
baseline. Four contextual TS7006 errors outside the 159 scoped errors also cleared
in alert-dialog, command-palette and date-picker without editing them.

| Remaining diagnostics | Count |
| --- | ---: |
| TS2694 | 120 |
| TS2322 | 10 |
| TS2554 | 6 |
| TS7006 | 3 |
| TS2345 | 2 |

Re-inventory the remaining 83 UI component files, the Toast and NotificationToast
islands and `registry/lib/section-navigation.ts` before planning S3b–d. Existing
notification integration tests import unported controls. The S3d DOM fixture still
lacks `remove()`. It blocks the unfiltered Preact 11 A2UI and MCP Apps suites.
No edits to those controls, fixtures, S3d Vite/browser tooling or S4 catalog.
#2808 and #2803 remain open.

The extra combined documentation lint failed for both revisions. The 12 TypeScript
entrypoints produced 354 diagnostics on the base and 346 here. Both had 242 missing
JSDoc diagnostics. Private references decreased from 112 to 104. Seven diagnostic
messages now name the replacement types on already flagged symbols, including
`ComboboxInputElementProps` on `ComboboxInputProps`. No public symbol gained a
higher private-reference count. The package dry run completed with slow types enabled.
