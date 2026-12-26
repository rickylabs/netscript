---
layout: layouts/base.vto
title: '@netscript/fresh-ui'
---

# `@netscript/fresh-ui`

Runtime helpers, interactive primitives, the generative-UI renderer and design-token tooling for
NetScript Fresh apps. Copy-source registry components and islands are not package exports: they are
copied into your app with `netscript ui:add` and stay yours to evolve. The package exports only the
helpers that are safe as runtime dependencies, plus build tooling.

## Sub-path exports

| Export                               | Entrypoint               | Purpose                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@netscript/fresh-ui`                | `./mod.ts`               | Stable runtime helpers: [`cn`](#class-name-helper), [redirect-flash toast helpers](#redirect-flash-toast-helpers), the [`Icon` primitive](#icon-primitive), [status/risk tone helpers](#status-and-risk-tone-helpers) and [`DataGrid`](#datagrid).                                                                             |
| `@netscript/fresh-ui/a2ui`           | `./src/a2ui/mod.ts`      | [Fresh-UI A2UI v1.0 catalog compiler, macro builders, and Preact + `@preact/signals` renderer](#fresh-ui-a2ui-catalog-and-builders-netscriptfresh-uia2ui) (`FRESH_UI_A2UI_CATALOG`, `compileFreshUiA2uiCatalog`, `composeA2uiCatalogs`, `freshUiComponents`, `A2uiSurface`, `createFreshUiA2uiRegistry`, `mountA2uiInMcpApp`). |
| `@netscript/fresh-ui/ai/render-ui`   | `./src/ai/render-ui.tsx` | `@deprecated` [Safe, bounded legacy generative-UI renderer and A2UI adapter](#generative-ui-renderer-netscriptfresh-uiairender-ui) (`renderUiPayload`, `RenderUiSurface`, `adaptRenderUiPayloadToA2ui`).                                                                                                                       |
| `@netscript/fresh-ui/css`            | `./css.ts`               | [Build-time scoped theme and registry CSS selection](#scoped-registry-css-selection-netscriptfresh-uicss) (`buildRegistryCss`, `RegistryCssOptions`).                                                                                                                                                                          |
| `@netscript/fresh-ui/desktop`        | `./desktop.ts`           | [Browser-safe native desktop chrome helpers](#desktop-chrome) and IPC bridge definitions (`createDesktopChrome`).                                                                                                                                                                                                              |
| `@netscript/fresh-ui/interactive`    | `./interactive.ts`       | [Package-owned interactive compound namespaces](#interactive-namespaces-and-contracts) (`Accordion`, `Dialog`, `Drawer`, `Popover`, `Sheet`, `Tabs`, `Tooltip`).                                                                                                                                                               |
| `@netscript/fresh-ui/mcp-apps`       | `./src/mcp-apps/mod.ts`  | [Two-origin MCP Apps Preact host, declarative `McpApp` host-policy binding, and Tier 3 opt-in HTML widget](#mcp-apps-preact-host-and-tier-3-widgets-netscriptfresh-uimcp-apps) (`McpAppFrame`, `createMcpAppComponent`, `HtmlWidgetFrame`, `OriginCheckedPostMessageTransport`).                                               |
| `@netscript/fresh-ui/primitives`     | `./primitives.tsx`       | [L0 platform-contract primitives](#l0-primitives) (`Show`, `VisuallyHidden`, `SrOnly`) and shared [status/risk tone contracts](#status-and-risk-tone-helpers).                                                                                                                                                                 |
| `@netscript/fresh-ui/registry`       | `./registry.ts`          | [Embedded copy-registry manifest and file content](#embedded-registry) (`freshUiRegistryManifest`, `FRESH_UI_REGISTRY_CONTENT`).                                                                                                                                                                                               |
| `@netscript/fresh-ui/registry-v2`    | `./registry-v2.ts`       | [Portable JSON registry contracts, validation and static build](#registry-protocol).                                                                                                                                                                                                                                           |
| `@netscript/fresh-ui/theme`          | `./theme.ts`             | Edit [JSON theme documents](/web-layer/how-to/theme-your-app/#edit-a-theme-as-json), validate settings and share a preview or a preset code.                                                                                                                                                                                   |
| `@netscript/fresh-ui/token-config`   | `./token-config.ts`      | Lightweight `APP_TOKEN_FILES`, `GUEST_TOKEN_FILES`, `PREVIEW_TOKEN_FILES`, `TOKEN_PRESETS`, `BRAND_RADIUS_PRESETS`, `MCP_UI_STYLE_VARIABLE_KEYS`, and browser-safe `resolveMcpUiHostStyles` metadata, with no Style Dictionary or source corpus.                                                                               |
| `@netscript/fresh-ui/tokens`         | `./tokens.ts`            | [DTCG sources, language presets and the IO-free Style Dictionary token builder](#token-build-tooling) for CLI and build tooling.                                                                                                                                                                                               |
| `@netscript/fresh-ui/contracts`      | `./contracts.ts`         | Shared component types, catalog and JSON serializer.                                                                                                                                                                                                                                                                           |
| `@netscript/fresh-ui/contracts.json` | `./contracts.json`       | JSON module containing the same catalog.                                                                                                                                                                                                                                                                                       |

For visual design, see the [Design system](/design-system/):
[guidelines](/design-system/guidelines/), [theme gallery](/design-system/#design-catalogue),
[token contract](/design-system/token-contract/) and
[theme authoring](/design-system/create-your-own-theme/).

## Component contracts

`@netscript/fresh-ui/contracts` is a pure-data tooling subpath. It describes the shared interface
that every style preserves: props, `data-part` anatomy, data-attribute values, visibility booleans,
slots, APG/native semantics, keyboard operations and token roles. It performs no IO and contains no
token values. Utility availability is explicit: `shipped`, planned values and native/pseudo/context
parts distinguish a specification from a rendered implementation.

| Symbol                        | Kind              | Description                                                                           |
| ----------------------------- | ----------------- | ------------------------------------------------------------------------------------- |
| `ComponentContract`           | interface         | Per-component shared interface and Figma spec identity.                               |
| `ComponentContractCatalog`    | interface         | Versioned collection of component contracts.                                          |
| `ContractAttribute`           | interface         | Allowed data-attribute values, defaults, parts and planned values.                    |
| `ContractKey`                 | interface         | Keyboard chord and observable operation.                                              |
| `ContractPart`                | interface         | Stable anatomy name, condition and element/native/pseudo/context representation.      |
| `ContractProp`                | interface         | Public prop kind, values, default and behavior description.                           |
| `ContractSlot`                | interface         | Content seam and receiving part.                                                      |
| `ContractValue`               | type              | Serializable scalar prop default.                                                     |
| `StyleExtension`              | interface         | One additive style declaration: `component`, `name`, `type`, `default` and `maps-to`. |
| `StyleExtensionType`          | type              | Extension kind: `boolean`, `string`, `number`, `slot` or `block`.                     |
| `componentContracts`          | const             | Typed catalog covering shipped components and six approved Figma categories.          |
| `serializeComponentContracts` | function          | Deterministically serialize a catalog to JSON with a trailing newline.                |
| `default`                     | JSON module value | `./contracts.json` exports the versioned catalog as its default value.                |

```ts
import { componentContracts, serializeComponentContracts } from '@netscript/fresh-ui/contracts';
import catalog from '@netscript/fresh-ui/contracts.json' with { type: 'json' };

const button = componentContracts.components.find((component) => component.name === 'button');
console.log(button?.parts, catalog.schemaVersion);
console.log(serializeComponentContracts(componentContracts));
```

The JSON module exports the catalog as its default value. Contracts for unshipped designs in the six
built Figma categories are data only; additional components and styles ship in later phases.

## Class-name helper

| Symbol | Kind     | Signature                                      | Description                                                 |
| ------ | -------- | ---------------------------------------------- | ----------------------------------------------------------- |
| `cn`   | function | `function cn(...inputs: ClassValue[]): string` | Combines clsx and tailwind-merge for optimal class merging. |

## Icon primitive

`Icon` is a stroke-SVG icon primitive, re-exported at the package root with its supporting types
from `@netscript/fresh-ui/primitives`.

| Symbol                                                                                               | Kind                     | Description                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `Icon`                                                                                               | component                | Renders a named stroke-SVG icon (`IconName`) at a given `IconSize`, forwarding standard SVG attributes.                     |
| `ICON_PATHS`                                                                                         | const                    | The Lucide stroke paths for every built-in icon name.                                                                       |
| `ICON_SETS`                                                                                          | const                    | Curated built-in icon sets: `lucide` (default), `minimal`, `geometric` and `sharp`.                                         |
| `defineIconSet`                                                                                      | function                 | Validates an icon set (SVG-number `viewBox`, glyphs, stroke defaults) and returns a frozen deep copy.                       |
| `IconProvider` / `useIconSet`                                                                        | component / hook         | Provide an icon set to descendant icons, and read the provided set.                                                         |
| `IconNameRegistry`                                                                                   | interface                | Declaration-merging seam that widens `IconName` with application glyph names.                                               |
| `IconSet` / `IconGlyph` / `IconGlyphDefinition` / `IconProviderProps`                                | types                    | Icon set, glyph and provider shapes, including per-glyph grid, cap, join, fill rule, solid fill and the color of each path. |
| `IconName` / `IconSize` / `IconProps` / `IconSvgAttributes` / `IconSvgAttributeValue`                | type aliases / interface | Supporting types for the `Icon` primitive.                                                                                  |
| `BuiltInIconName` / `BuiltInIconSetId` / `IconStrokeLinecap` / `IconStrokeLinejoin` / `IconFillRule` | type aliases             | Built-in names and set identifiers, and SVG paint values accepted by icon sets.                                             |

Glyph paths use `vector-effect="non-scaling-stroke"`, so `--ns-icon-stroke-width` is drawn in CSS
pixels at every icon size. An icon takes its glyphs from its `iconSet` prop, else the nearest
`IconProvider`, else the Lucide set; a name that a custom set does not define falls back to Lucide.
The root and glyph parts and the accessibility rule stay the same for every set: an icon is
decorative unless it has a `title`, `aria-label` or `aria-labelledby`, which make it `role="img"`.

To ship application glyphs, widen `IconName` and provide the set:

```tsx
import { defineIconSet, Icon, IconProvider } from '@netscript/fresh-ui/primitives';

declare module '@netscript/fresh-ui/primitives' {
  interface IconNameRegistry {
    'brand-mark': true;
  }
}

const appIcons = defineIconSet({
  id: 'app',
  viewBox: '0 0 16 16',
  glyphs: { 'brand-mark': ['M2 2h12v12H2Z'] },
});

<IconProvider iconSet={appIcons}>
  <Icon name='brand-mark' title='Brand' />
</IconProvider>;
```

`defineIconSet` copies the glyph table and every path list before freezing them, so later changes to
the arrays or objects you passed in never alter a registered set.

`IconProvider` is Preact context, and context does not cross a Fresh server-to-island boundary. An
island hydrates from its serialized props alone: a provider in a route or layout reaches the
island's server-rendered markup, but icons the hydrated island renders fall back to Lucide. Provide
the set inside the island instead, either by importing it in the island module or by passing it as a
serializable prop (an icon set is plain data) and wrapping the island's content:

```tsx
// islands/Toolbar.tsx
import { Icon, IconProvider, type IconSet } from '@netscript/fresh-ui/primitives';

export default function Toolbar({ iconSet }: { iconSet: IconSet }) {
  return (
    <IconProvider iconSet={iconSet}>
      <Icon name='brand-mark' title='Brand' />
    </IconProvider>
  );
}

// routes/index.tsx renders the island with the set as a prop
<Toolbar iconSet={appIcons} />;
```

## Status and risk tone helpers

Shared L1 status-to-tone and risk-to-tone contracts keep status chips, pipeline stages, approval
cards, and agent surfaces semantically consistent across every theme and color scheme. Exported from
both `@netscript/fresh-ui` and `@netscript/fresh-ui/primitives`.

| Symbol                                             | Kind         | Description                                                                                                                                                               |
| -------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STATUS_TONE_BY_KEY`                               | const        | Authoritative map from normalized `SharedStatusKey` values (`running`, `done`, `error`, `pending`, `awaiting-approval`, `queued`, etc.) to canonical `StatusTone` tokens. |
| `RISK_TONE_BY_LEVEL`                               | const        | Authoritative risk-to-tone map (`low` -> `neutral`, `medium` -> `warning`, `high` -> `destructive`).                                                                      |
| `resolveStatusTone`                                | function     | Resolves a status string to its canonical `StatusTone` (defaults to `'muted'`).                                                                                           |
| `resolveRiskTone`                                  | function     | Resolves a risk level string to its canonical `StatusTone` (defaults to `'warning'`).                                                                                     |
| `StatusTone` / `SharedStatusKey` / `SharedRiskKey` | type aliases | Canonical union types for status tones, normalized status keys, and approval risk keys.                                                                                   |

## DataGrid

`DataGrid` is a generic, templated data-grid component exported from the package root. Unlike the
copy-source registry items, it is a runtime export you import directly; you don't `netscript ui:add`
it. It renders a native table from `columns` and `rows`, with independent native checkboxes, buttons
and Fresh links. Install its stylesheet with `netscript ui:add data-table`. A static DataTable frame
needs no package runtime; using DataGrid also requires the package mapping
(`deno add jsr:@netscript/fresh-ui`). The table adds no grid keyboard navigation engine.

### DataGrid props

| Prop                  | Type                                                                    | Description                                                                                          |
| --------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `columns`             | `readonly DataGridColumn<T>[]`                                          | Ordered column definitions (required).                                                               |
| `rows`                | `readonly DataGridRow<T>[]`                                             | Ordered row definitions (required).                                                                  |
| `label`               | `string`                                                                | Accessible label applied to the native table.                                                        |
| `class`               | `string`                                                                | Additional class names appended to the `ns-data-grid` root.                                          |
| `state`               | `DataGridState`                                                         | Optional default/selection/empty/loading presentation; derives from rows and selection when omitted. |
| `empty` / `loading`   | `DataGridRenderable`                                                    | Caller-owned content in a spanning body cell; absent content stays empty.                            |
| `selectedIds`         | `ReadonlySet<string>`                                                   | Controlled row selection; visible counts ignore stale identities.                                    |
| `onSelectionChange`   | `(ids: ReadonlySet<string>) => void`                                    | Proposes a complete next set; refusal preserves checked and mixed properties.                        |
| `renderBulkActions`   | `(context: DataGridSelectionContext) => DataGridRenderable`             | Visible selection actions outside the native table.                                                  |
| `renderRowActions`    | `(data: T, context: DataGridRowActionContext<T>) => DataGridRenderable` | Independent row-action controls.                                                                     |
| `[attribute: string]` | `unknown`                                                               | Any further native attributes are forwarded to the grid root.                                        |

### `DataGridColumn<T>`

| Field         | Type                                                  | Description                                                                                |
| ------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `key`         | `string`                                              | Property key used for fallback cell content and stable cell identity.                      |
| `header`      | `DataGridRenderable`                                  | Header text or caller-owned native sort control.                                           |
| `headerLabel` | `string`                                              | Noninteractive mobile label; defaults to a string header or the key.                       |
| `sort`        | `"none"` / `"ascending"` / `"descending"` / `"other"` | Native header `aria-sort`; the host owns sorting.                                          |
| `width`       | `string`                                              | CSS grid track width, e.g. `2fr` or `minmax(0, 12rem)`. Defaults to `minmax(0, 1fr)`.      |
| `cell`        | `DataGridCellVariant`                                 | Optional built-in cell treatment: `"strong"` (bold) or `"num"` (monospace, right-aligned). |
| `render`      | `(row: T) => DataGridRenderable`                      | Optional per-column template receiving the row payload.                                    |

### `DataGridRow<T>`

Every row carries a stable `id`, a caller-owned `data: T` payload, and an optional `selected` flag.
A row renders according to its navigation field. The three shapes are mutually exclusive: supply at
most one of `onSelect` or `href`.

| Shape  | Distinguishing field          | Renders as                                            |
| ------ | ----------------------------- | ----------------------------------------------------- |
| Plain  | neither `onSelect` nor `href` | a native `<tr>` with no activation.                   |
| Button | `onSelect: () => void`        | a native `<tr>` containing an independent button.     |
| Link   | `href: string`                | a native `<tr>` containing an independent Fresh link. |

A row's optional `label` names its native activation and can localize the fallback `Open row <id>`.
Primary body clicks activate that control; descendant controls and text selection remain
independent. Control/Meta primary link-body clicks use the owned native link to open a new tab and
restore its previous target. Shift, Alt and combined-modifier body clicks are not forwarded; direct
links retain raw native event semantics. Middle-click and the native link context menu operate
directly on its visible arrow, rather than the row body. Tab/Shift+Tab visit native controls; Enter
activates links/buttons and Space activates buttons/checkboxes.

Compatibility: this corrects the previous `role=grid` without grid navigation and whole-row action
elements carrying `role=row`. The callback/data API stays available; static table rows no longer
claim `aria-selected`. Header strings still work, but code reading the widened `header` value must
narrow it before string operations or use `headerLabel`.

### DataGrid symbols

| Symbol                                                        | Kind               | Description                                                                                |
| ------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------ |
| `DataGrid`                                                    | component          | Generic templated data grid; renders `DataGridColumn` definitions over `DataGridRow` data. |
| `DATA_GRID_CELL_VARIANTS`                                     | const              | The supported cell-treatment names: `["strong", "num"]`.                                   |
| `DataGridColumn<T>` / `DataGridProps<T>` / `DataGridRow<T>`   | interfaces / types | Column, props, and row contracts.                                                          |
| `DataGridNode` / `DataGridRenderable` / `DataGridCellVariant` | types              | Structural node, renderable cell content, and the cell-variant union.                      |
| `DataGridRowActionContext` / `DataGridSelectionContext`       | interfaces         | Context passed to row actions and selection observers.                                     |
| `DataGridState`                                               | type               | Presentation union: default, selection, empty, loading.                                    |

### DataGrid example

```tsx
import { DataGrid, type DataGridColumn, type DataGridRow } from '@netscript/fresh-ui';

interface Invoice {
  id: string;
  customer: string;
  total: number;
}

const columns: DataGridColumn<Invoice>[] = [
  { key: 'customer', header: 'Customer', width: '2fr', cell: 'strong' },
  { key: 'total', header: 'Total', cell: 'num', render: (row) => `$${row.total.toFixed(2)}` },
];

const rows: DataGridRow<Invoice>[] = [
  {
    id: 'inv-1',
    label: 'Open Acme invoice',
    data: { id: 'inv-1', customer: 'Acme', total: 420 },
    href: '/invoices/inv-1',
  },
  {
    id: 'inv-2',
    label: 'Open Globex invoice',
    data: { id: 'inv-2', customer: 'Globex', total: 130 },
    selected: true,
    href: '/invoices/inv-2',
  },
];

export function InvoiceGrid() {
  return <DataGrid label='Invoices' columns={columns} rows={rows} />;
}
```

A column with `cell: "num"` renders monospace and right-aligned; `cell: "strong"` renders bold. A
column without `render` falls back to `row.data[column.key]` when that key holds a string, number,
bigint, boolean, `null`, or `undefined`.

> [!IMPORTANT]
> Rows are keyed by `id`. Supply a stable `id` per row so Preact can reconcile rows across
> re-renders. A link row navigates through Fresh (`f-client-nav`) rather than a full page load.

## Dropzone (registry component)

`Dropzone` is a copy-source registry component, not a package export. Install it with
`netscript ui:add dropzone`; it then lives at `components/ui/dropzone.tsx` in your app and is yours
to edit. It renders a dashed file-drop target (`<label class="ns-dropzone">`) that ingests files
from drag-and-drop, focused clipboard paste and the native file picker, and filters each ingest
through a shared `accept` / `multiple` policy before calling back.

### Dropzone props

| Prop                                | Type                                                                               | Description                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `label`                             | `string`                                                                           | Primary call-to-action text. Defaults to `"Drop files or click to upload"`.  |
| `hint`                              | `string`                                                                           | Secondary hint line (accepted types, size limits).                           |
| `icon`                              | `Renderable`                                                                       | Leading glyph or icon node. Defaults to `↑`.                                 |
| `active`                            | `boolean`                                                                          | Forces the drag-over (`data-active`) visual state.                           |
| `accept`                            | `string`                                                                           | Native `accept` string applied to drop, paste, **and** picker ingest.        |
| `multiple`                          | `boolean`                                                                          | Whether one ingest event may accept more than one file. Defaults to `false`. |
| `onFile`                            | `(file: File, details: DropzoneIngestDetails) => void`                             | Called with the first accepted file — the simple single-file path.           |
| `onFiles`                           | `(files: readonly File[], details: DropzoneIngestDetails) => void`                 | Called with every accepted file.                                             |
| `onReject`                          | `(files: readonly DropzoneRejectedFile[], details: DropzoneIngestDetails) => void` | Called with every rejected file.                                             |
| `onDrop` / `onDragOver` / `onPaste` | event handlers                                                                     | Optional passthrough handlers invoked after the built-in ingest runs.        |
| `children`                          | `Renderable`                                                                       | Additional content rendered inside the label.                                |
| `class`                             | `string`                                                                           | Additional class names appended to the `ns-dropzone` root.                   |

`DropzoneProps` also extends `JSX.HTMLAttributes<HTMLLabelElement>` (minus `class`, `onDrop`,
`onDragOver`, and `onPaste`, which the component owns), so standard label attributes pass through.

### Dropzone ingest types

| Symbol                      | Kind       | Description                                                                      |
| --------------------------- | ---------- | -------------------------------------------------------------------------------- |
| `DROPZONE_INGEST_SOURCES`   | const      | The ingest source names: `["drop", "paste", "picker"]`.                          |
| `DROPZONE_REJECTED_REASONS` | const      | The rejection reason names: `["type", "too-many"]`.                              |
| `DropzoneIngestSource`      | type alias | `"drop" \| "paste" \| "picker"`.                                                 |
| `DropzoneRejectedReason`    | type alias | `"type" \| "too-many"`.                                                          |
| `DropzoneRejectedFile`      | interface  | A rejected `file`, its `reason`, and the ingest `source` that supplied it.       |
| `DropzoneIngestDetails`     | interface  | `acceptedFiles`, `rejectedFiles`, the ingest `source`, and the original `event`. |
| `DropzoneProps`             | interface  | The full prop contract documented above.                                         |

### Dropzone example

```tsx
import { Dropzone, type DropzoneIngestDetails } from '@app/components/ui/dropzone.tsx';

export function AvatarUpload() {
  function handleFiles(files: readonly File[], details: DropzoneIngestDetails) {
    console.log(`Accepted ${files.length} file(s) via ${details.source}`);
    for (const rejected of details.rejectedFiles) {
      console.warn(`Rejected ${rejected.file.name}: ${rejected.reason}`);
    }
  }

  return (
    <Dropzone
      label='Drop images or click to upload'
      hint='PNG or JPG, up to 5 MB'
      accept='image/png,image/jpeg'
      multiple
      onFiles={handleFiles}
    />
  );
}
```

Rejections are reported, not silent: a file whose type falls outside `accept` is rejected with
reason `"type"`, and when `multiple` is `false`, every file after the first is rejected with reason
`"too-many"`. Each ingest also updates a visually-rendered `aria-live` status node so assistive
technology hears how many files were accepted or rejected.

> [!NOTE]
> Clipboard paste only fires while the dropzone (or a child) holds focus, so pair it with a
> focusable affordance. The picker `<input>` clears its value after each selection, so re-selecting
> the same file still triggers `onFile` / `onFiles`.

## Redirect-flash (toast) helpers

| Symbol                      | Kind     | Signature                                                                           | Description                                                                        |
| --------------------------- | -------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `getToast`                  | function | `function getToast(url: URL): RegistryToast \| undefined`                           | Reads a toast payload from a URL when redirect-flash query parameters are present. |
| `withToast`                 | function | `function withToast(path: string, toast: RegistryToast): string`                    | Appends a toast payload to a relative application path.                            |
| `stripToastFromUrl`         | function | `function stripToastFromUrl(url: URL): string`                                      | Removes all toast query parameters from a URL while preserving path and hash.      |
| `REGISTRY_TOAST_QUERY_KEYS` | const    | `const REGISTRY_TOAST_QUERY_KEYS: { message: string; title: string; type: string }` | Query-string keys reserved by the redirect-flash helpers.                          |

### Toast types

| Symbol              | Kind       | Description                                                                                     |
| ------------------- | ---------- | ----------------------------------------------------------------------------------------------- |
| `RegistryToast`     | interface  | Redirect-flash payload persisted in URL query parameters (`message`, optional `title`, `type`). |
| `RegistryToastType` | type alias | Toast semantic variants: `"success" \| "error" \| "warning" \| "info"`.                         |

## Interactive namespaces and contracts

Exported from `@netscript/fresh-ui/interactive`. Each is a compound namespace bundling a root
component with its structural subcomponents. Popover.Root accepts `focusOnOpen={false}` for
informational previews that preserve trigger focus. The namespace, props, event, and shared
structural contracts in this section are also public exports.

| Symbol       | Kind  | Signature                               | Description                                                                   |
| ------------ | ----- | --------------------------------------- | ----------------------------------------------------------------------------- |
| `Accordion`  | const | `const Accordion: AccordionNamespace`   | Compound accordion namespace with root and item subcomponents.                |
| `ActionMenu` | const | `const ActionMenu: ActionMenuNamespace` | Keyboard-accessible action menu with intent-aware items and separators.       |
| `Combobox`   | const | `const Combobox: ComboboxNamespace`     | Filterable listbox combobox with input, content, item, and empty-state parts. |
| `Dialog`     | const | `const Dialog: DialogNamespace`         | Compound dialog namespace with root and structural subcomponents.             |
| `Drawer`     | const | `const Drawer: DrawerNamespace`         | Compound drawer namespace with root and structural subcomponents.             |
| `Popover`    | const | `const Popover: PopoverNamespace`       | Compound popover namespace with root and positioning subcomponents.           |
| `Sheet`      | const | `const Sheet: SheetNamespace`           | Compound sheet namespace — side-docked inspection panel.                      |
| `Tabs`       | const | `const Tabs: TabsNamespace`             | Compound tabs namespace with root, list, trigger, and content subcomponents.  |
| `Tooltip`    | const | `const Tooltip: TooltipNamespace`       | Compound tooltip namespace with root and positioning subcomponents.           |

### Action menu and combobox behavior

`ActionMenu` exposes item intents through `ACTION_MENU_ITEM_INTENTS` and semantic roles through
`ACTION_MENU_ITEM_ROLES` / `ActionMenuItemRole`: `menuitem`, `menuitemcheckbox`, and
`menuitemradio`. Checkable items receive caller-owned `aria-checked`; `closeOnSelect={false}` keeps
the menu open for repeated adjustments. `ActionMenuContentProps.initialFocus` selects first or last
entry, supporting application-menu ArrowDown/ArrowUp, and `none` leaves the focus where it is. With
`inFlow` the menu opens at its place in the page and not in a layer above it. Escape and explicit
close restore trigger focus; outside dismissal preserves the destination focus.
`ActionMenuOpenChangeReason` reports why the open state changed. `Combobox` exposes its controlled
filtering seam through `UseComboboxOptions` and `UseComboboxReturn`; its compound namespace includes
input, content, item, and empty-state parts.

### Interactive public contract inventory

| Symbol                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Kind                                      | Family             | Description                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AccordionNamespace` / `AccordionRootProps` / `AccordionItemProps` / `AccordionItemTriggerProps` / `AccordionItemContentProps` / `AccordionItemIndicatorProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | type alias                                | Accordion          | Public compound namespace and root/item contracts.                                                                                                                                                                                                                                 |
| `ACTION_MENU_ITEM_INTENTS` / `ACTION_MENU_ITEM_ROLES` / `ActionMenuNamespace` / `ActionMenuRootProps` / `ActionMenuTriggerProps` / `ActionMenuContentProps` / `ActionMenuItemProps` / `ActionMenuSeparatorProps` / `ActionMenuItemIntent` / `ActionMenuItemRole` / `ActionMenuOpenChangeReason`                                                                                                                                                                                                                                                                                                                                                                                                                                           | const / interface / type alias            | Action menu        | Public namespace, part props, supported intents and roles, and open-state reason.                                                                                                                                                                                                  |
| `ComboboxNamespace` / `ComboboxRootProps` / `ComboboxInputProps` / `ComboboxContentProps` / `ComboboxItemProps` / `ComboboxEmptyProps` / `UseComboboxOptions` / `UseComboboxReturn`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | type alias / interface                    | Combobox           | Public namespace, part props, and controlled filtering contracts.                                                                                                                                                                                                                  |
| `DialogNamespace` / `DialogRootProps` / `DialogTriggerProps` / `DialogContentProps` / `DialogTitleProps` / `DialogDescriptionProps` / `DialogCloseProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | type alias                                | Dialog             | Public namespace and structural-part props.                                                                                                                                                                                                                                        |
| `DrawerNamespace` / `DrawerRootProps` / `DrawerTriggerProps` / `DrawerContentProps` / `DrawerTitleProps` / `DrawerDescriptionProps` / `DrawerCloseProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | type alias / reference                    | Drawer             | Public namespace and structural-part props.                                                                                                                                                                                                                                        |
| `PopoverNamespace` / `PopoverRootProps` / `PopoverTriggerProps` / `PopoverAnchorProps` / `PopoverPositionerProps` / `PopoverContentProps` / `PopoverTitleProps` / `PopoverDescriptionProps` / `PopoverCloseProps` / `PopoverArrowProps` / `PopoverArrowTipProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | type alias                                | Popover            | Public namespace, positioning, content, and arrow contracts.                                                                                                                                                                                                                       |
| `SheetNamespace` / `SheetRootProps` / `SheetTriggerProps` / `SheetContentProps` / `SheetTitleProps` / `SheetDescriptionProps` / `SheetCloseProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | type alias                                | Sheet              | Public namespace and structural-part props.                                                                                                                                                                                                                                        |
| `TabsNamespace` / `TabsRootProps` / `TabsListProps` / `TabsTriggerProps` / `TabsContentProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | type alias                                | Tabs               | Public namespace and tab/list/content props.                                                                                                                                                                                                                                       |
| `TooltipNamespace` / `TooltipRootProps` / `TooltipTriggerProps` / `TooltipPositionerProps` / `TooltipContentProps` / `TooltipArrowProps` / `TooltipArrowTipProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | type alias                                | Tooltip            | Public namespace, positioning, content, and arrow contracts.                                                                                                                                                                                                                       |
| `useSecretField` / `deriveSecretFieldState` / `deriveSecretFieldAction` / `resolveSecretHiddenValue` / `resolveSecretFieldSubmission` / `SECRET_FIELD_STATES` / `SECRET_FIELD_UNCHANGED_TOKEN` / `SECRET_FIELD_CLEAR_TOKEN`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | function / const                          | Secret field       | Write-only credential state machine, form-submit scrubbing, sentinel constants, and server-side keep/replace/clear resolver.                                                                                                                                                       |
| `SecretFieldState` / `SecretFieldUnchangedMode` / `SecretFieldAction` / `SecretFieldSubmission` / `DeriveSecretFieldStateInput` / `ResolveSecretFieldOptions` / `UseSecretFieldOptions` / `UseSecretFieldReturn` / `SecretFieldInputElementProps` / `SecretFieldHiddenInputProps` / `SecretFieldButtonElementProps`                                                                                                                                                                                                                                                                                                                                                                                                                       | type alias / interface                    | Secret field       | Public options, return shape, prop getters, and server submission contracts for write-only secrets.                                                                                                                                                                                |
| `keyValueFieldName` / `validateKeyValueRows` / `parseKeyValueFormData` / `HTTP_HEADER_NAME_PATTERN` / `KeyValueFormSubfield` / `KeyValueRowBase` / `KeyValuePlainRow` / `KeyValueSecretRow` / `KeyValueRow` / `KeyValueRowError` / `KeyValueRowErrorCode` / `KeyValueValidationOptions` / `ParseKeyValueFormDataOptions` / `KeyValueParsedRow`                                                                                                                                                                                                                                                                                                                                                                                            | function / const / type alias / interface | Key-value editor   | Indexed form field naming (`${name}[${index}][key\|value\|secret\|id\|action]`), write-only discriminated row contracts, duplicate/empty/pattern validation (including RFC 9110 HTTP header token syntax), and fail-closed server `FormData` parser with per-row secret semantics. |
| `splitChipText` / `validateEmailChip` / `evaluateChipValidation` / `normalizeChipSuggestions` / `commitChipTokens` / `ChipsInputItem` / `ChipsInputSuggestion` / `ChipsInputRejection` / `ChipValidator` / `ChipsInputInvalidBehavior` / `ChipsInputSubmitFormat` / `CommitChipTokensOptions` / `CommitChipTokensResult`                                                                                                                                                                                                                                                                                                                                                                                                                  | function / type alias / interface         | Chips input        | Delimiter/paste tokenization, per-chip validation, suggestion normalization, and commit helpers backing `ChipsInput`.                                                                                                                                                              |
| `useNotificationInbox` / `useNotificationPreferences` / `usePushSubscription` / `createInMemoryInboxDataSource` / `isNotificationExpired` / `inboxEpochMs` / `inboxNowMs` / `inboxInstantIso` / `inboxLocalMinute` / `inboxLocalDate` / `inboxAddDays` / `inboxGroupDateLabel` / `formatInboxDateTime` / `notificationAge` / `resolveSnoozeTime` / `safeNotificationUrl` / `quietHoursError` / `notificationFeedKey` / `notificationParts` / `notificationAnatomy`                                                                                                                                                                                                                                                                        | function / const                          | Notifications      | Transport-agnostic L0 hooks, in-memory standalone data source, Temporal-first timezone/date/DST-safe snooze & quiet-hours helpers, URL guard, and anatomy/part builders for the composable Notification Inbox.                                                                     |
| `NotificationLayer` / `NotificationMenu` / `NotificationTabList` / `NotificationRowActions` / `NotificationLayerProps` / `NotificationMenuProps` / `NotificationTabProps` / `NotificationAnatomy`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | function / interface                      | Notifications      | Structural layer, menu, tablist, and action-row primitives backing `NotificationInbox` and its registry components.                                                                                                                                                                |
| `InboxCounts` / `InboxMode` / `InboxNotificationAction` / `InboxNotificationItem` / `InboxPage` / `InboxPreferencesDocument` / `InboxPreferencesPatch` / `InboxQuietHoursConfig` / `InboxRealtimeEvent` / `InboxTab` / `InboxInstantLike` / `InboxClockFn` / `NotificationLabels` / `NotificationInboxDataSource` / `PushDeviceSummary` / `PushEnrollmentState` / `PushPermissionState` / `PushSubscriptionController` / `InMemoryInbox` / `InMemoryInboxOptions` / `SnoozeTime` / `NotificationInboxModel` / `NotificationInboxOptions` / `NotificationInboxSnapshot` / `NotificationPreferencesModel` / `NotificationPreferencesOptions` / `PreferencesSnapshot` / `PushSnapshot` / `PushSubscriptionModel` / `PushSubscriptionOptions` | interface / type alias                    | Notifications      | Browser-safe DTOs, Temporal-compatible clock types, overridable i18n label contracts, data-source contracts, preferences/push controller interfaces, and signal snapshot types shared between standalone inboxes and `@netscript/plugin-notifications-core/sdk`.                   |
| `useWebOtpAutofill` / `UseWebOtpAutofillOptions`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | function / interface                      | WebOTP             | Progressive-enhancement WebOTP hook pairing with `InputOTP` (`autoComplete="one-time-code"`) in HTTPS secure contexts.                                                                                                                                                  |
| `enhanceStaticUi` / `StaticUiOptions` / `DialogDisclosure` / `SheetDisclosure` / `DisclosureProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | function / interface                      | Static enhancement | Progressive enhancement for server-rendered disclosures, tabs, code copy buttons and type-card triggers outside Preact islands.                                                                                                                                                    |
| `FreshUiAttributeValue` / `FreshUiChild` / `FreshUiChildren` / `FreshUiElementProps` / `FreshUiEventHandler` / `FreshUiStyle`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | type alias                                | Shared             | Framework-neutral child, attribute, event, element-prop, and style contracts shared by the interactive primitives.                                                                                                                                                                 |

### Secret field, key-value editor, and chips input registry components

Install the `forms-core` collection with `netscript ui:add forms-core`, or install individual items
one at a time (`netscript ui:add secret-field`, `netscript ui:add key-value-editor`,
`netscript ui:add chips-input`).

- **`SecretField`** renders a write-only credential input
  (`data-state="unset | set | rotating | invalid | readonly"`) that never displays a stored secret
  and exposes no reveal toggle. The native password input enforces `autocomplete="new-password"` and
  `spellcheck={false}`, rejects untyped `value`/`defaultValue` props fail-closed, never places a
  secret value in `data-*` or `aria-*` attributes, and scrubs replacement drafts after form
  serialization (`formdata`) or `reset`. When a stored secret is untouched, it submits
  `SECRET_FIELD_UNCHANGED_TOKEN` (`__ns_secret_unchanged__`) by default or omits the field when
  `unchangedMode="omit"`; explicit clear submits `SECRET_FIELD_CLEAR_TOKEN` (`__ns_secret_clear__`).
  Interpret submitted values on the server with
  `resolveSecretFieldSubmission(formData.get('api_key'), { hadStoredSecret, action })` and reject
  `{ mode: 'invalid' }` results. `preview` shows a shortened form such as `whsec_****cdef` that the
  server made, so a person can tell two secrets apart.
- **`KeyValueEditor`** renders an accessible key-value table with per-row write-only secret mode
  (backed by `useSecretField`), discriminated `KeyValuePlainRow | KeyValueSecretRow` contracts,
  duplicate/empty/pattern validation (`HTTP_HEADER_NAME_PATTERN` for HTTP headers), keyboard focus
  management on add/remove, and indexed form inputs
  (`${name}[${index}][key|value|secret|id|action]`). Parse submissions fail-closed on the server
  with `parseKeyValueFormData(formData, 'headers', { storedSecretIds })`, deriving `storedSecretIds`
  strictly from server-owned authorized records.
- **`ChipsInput`** renders a wrapping multi-value input that commits tokens on `Enter`, comma, or
  paste-split (`[,;\r\n]+`), removes chips via `Backspace` on an empty input or `Delete`/`Backspace`
  on a focused chip, announces changes in a polite live region, supports per-chip validation
  (`validateEmailChip`), and optionally pairs with L1 `Combobox` suggestions.

```ts
import {
  parseKeyValueFormData,
  resolveSecretFieldSubmission,
} from '@netscript/fresh-ui/interactive';

const formData = new FormData();
formData.set('webhook_secret', '__ns_secret_unchanged__');
formData.set('webhook_secret_action', 'keep');
const secretResult = resolveSecretFieldSubmission(formData.get('webhook_secret'), {
  hadStoredSecret: true,
  action: formData.get('webhook_secret_action'),
});
if (secretResult.mode === 'invalid') {
  throw new Error(secretResult.reason);
}
// secretResult.mode === 'keep' -> keep existing encrypted secret unchanged

// Derive storedSecretIds from server-owned records authorized for the current caller.
const authorizedStoredSecretIds = new Set(['hdr-auth']);
formData.set('headers[0][id]', 'hdr-auth');
formData.set('headers[0][key]', 'Authorization');
formData.set('headers[0][secret]', 'true');
formData.set('headers[0][value]', '__ns_secret_unchanged__');
formData.set('headers[0][action]', 'keep');
const headers = parseKeyValueFormData(formData, 'headers', {
  storedSecretIds: authorizedStoredSecretIds,
});
for (const row of headers) {
  if (row.secret && row.secretSubmission?.mode === 'invalid') {
    throw new Error(row.secretSubmission.reason);
  }
}
```

## Desktop chrome

Exported from `@netscript/fresh-ui/desktop`. `createDesktopChrome` detects the available
browser/native bridge and returns an active or disabled capability surface instead of assuming a
desktop host. Window, menu, tray, notification, dialog, and event-target seams remain explicitly
capability-checked.

| Symbol                                                                                                                                                                                                                                                           | Kind                   | Family       | Description                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------ | ----------------------------------------------------------------------------------------------- |
| `createDesktopChrome` / `CreateDesktopChromeOptions`                                                                                                                                                                                                             | function / interface   | Factory      | Creates the capability-aware desktop chrome facade and configures bridge discovery.             |
| `DESKTOP_CHROME_DISABLED_REASONS` / `DESKTOP_CHROME_STATUSES` / `DESKTOP_MENU_SOURCES` / `DESKTOP_OPERATION_REASONS` / `DESKTOP_OPERATION_STATUSES` / `DESKTOP_WINDOW_ACTIONS`                                                                                   | const                  | Vocabularies | Runtime constants for capability state, menu provenance, operation results, and window actions. |
| `DesktopChromeActive` / `DesktopChromeCapability` / `DesktopChromeDisabled` / `DesktopChromeDisabledReason` / `DesktopChromeLifecycle` / `DesktopChromeStatus`                                                                                                   | interface / type alias | Lifecycle    | Active/disabled discriminants and lifecycle contracts returned by the factory.                  |
| `DesktopDialogCapability` / `DesktopEventTargetCapability` / `DesktopNotificationCapability` / `DesktopNotificationHandle` / `DesktopNotificationOptions` / `DesktopTrayCapability` / `DesktopTrayConfig` / `DesktopTrayConstructor` / `DesktopWindowCapability` | interface              | Capabilities | Optional native feature contracts exposed only when the host provides them.                     |
| `DesktopMenuActionEvent` / `DesktopMenuActionItem` / `DesktopMenuItem` / `DesktopMenuRoleItem` / `DesktopMenuSeparator` / `DesktopMenuSource` / `DesktopMenuSubmenu` / `DesktopNativeMenuItem`                                                                   | interface / type alias | Menus        | Discriminated native menu definitions and action-event payloads.                                |
| `DesktopOperationReason` / `DesktopOperationResult` / `DesktopOperationStatus` / `DesktopWindowAction`                                                                                                                                                           | type alias             | Operations   | Result and reason contracts for requested native window operations.                             |

## L0 primitives

Exported from `@netscript/fresh-ui/primitives`. L0 stays small: prefer Preact intrinsic elements and
platform attributes, using these helpers only where they encapsulate real behavior.

| Symbol           | Kind     | Signature                                                                                    | Description                                                                |
| ---------------- | -------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `Show`           | function | `function Show<T>({ when, fallback, children }: ShowProps<T>): PrimitiveChildren`            | Conditionally renders children without introducing an extra DOM wrapper.   |
| `VisuallyHidden` | function | `function VisuallyHidden({ children, style, ...props }: VisuallyHiddenProps): PrimitiveNode` | Renders content for assistive technology while keeping it visually hidden. |
| `SrOnly`         | function | `function SrOnly(props: VisuallyHiddenProps): PrimitiveNode`                                 | Alias for `VisuallyHidden` using the common screen-reader naming.          |

### Primitive types

| Symbol                | Kind       | Description                                                                                  |
| --------------------- | ---------- | -------------------------------------------------------------------------------------------- |
| `PrimitiveNode`       | interface  | Structural node returned by element-producing L0 primitives (`type`, `props`, `key`).        |
| `ShowProps<T>`        | interface  | Props accepted by `Show` (`when`, optional `fallback`, `children`).                          |
| `VisuallyHiddenProps` | interface  | Props accepted by `VisuallyHidden` and `SrOnly` (`children`, `style`, arbitrary attributes). |
| `PrimitiveChild`      | type alias | Primitive value that can be rendered by an L0 helper.                                        |
| `PrimitiveChildren`   | type alias | Renderable content accepted by L0 primitives (a child or readonly array of children).        |
| `VisuallyHiddenStyle` | type alias | Inline style accepted by visually-hidden primitives.                                         |

## Generative UI renderer (@netscript/fresh-ui/ai/render-ui)

A safe, bounded generative-UI renderer that converts structured `render_ui` tool payloads into
standard Preact DOM nodes.

> [!CAUTION]
> The renderer consumes input already validated by `@netscript/ai/tools` (`RenderUiToolInput`). It
> does not validate arbitrary model output: parse and validate raw model payloads with
> `@netscript/ai/tools` before passing them to the renderer.

### Allowed block categories

The renderer restricts markup generation to a curated 8-block allowlist across three categories
(`RENDER_UI_BLOCK_CATEGORIES`):

| Category | Allowed block types        | Description                                          |
| -------- | -------------------------- | ---------------------------------------------------- |
| `layout` | `stack`, `grid`, `section` | Container elements that layout child blocks.         |
| `viz`    | `chart`, `metric`          | Visual presentation blocks for stats and trend data. |
| `data`   | `table`, `list`, `card`    | Data presentation blocks for tabular and item lists. |

### Depth bounds and fallback reasons

To protect against deeply nested or malformed model payloads, rendering is bounded by `maxDepth`
(defaults to `RENDER_UI_MAX_DEPTH` = `6`). When a payload cannot be rendered safely, a styled
fallback element is emitted with a specific `RenderUiFallbackReason`:

- `'max-depth'`: Payload nesting exceeded the configured maximum depth limit.
- `'unknown-type'`: Block type is outside the accepted 8-block allowlist.
- `'invalid-node'`: Node payload is malformed or unrenderable.

### Renderer symbols

| Symbol                                                         | Kind                 | Description                                                                                                                                                       |
| -------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderUiPayload`                                              | function             | `@deprecated` `function renderUiPayload(payload: RenderUiToolInput, options?: RenderUiOptions): RenderUiNode` — Renders a validated payload into safe Preact DOM. |
| `RenderUiSurface`                                              | component            | `@deprecated` `function RenderUiSurface(props: RenderUiSurfaceProps): RenderUiNode` — JSX component wrapper around `renderUiPayload`.                             |
| `adaptRenderUiPayloadToA2ui` / `RenderUiAdaptedSurfaceMessage` | function / interface | `@deprecated` Compatibility adapter translating legacy 8-block `render_ui` payloads into deterministic A2UI v1.0 `createSurface` messages.                        |
| `RENDER_UI_MAX_DEPTH`                                          | const `6`            | Default maximum recursive block depth.                                                                                                                            |
| `RENDER_UI_BLOCK_CATEGORIES`                                   | const                | Map of accepted categories to block type names (`layout`, `viz`, `data`).                                                                                         |
| `RenderUiToolInput`                                            | type alias           | Re-exported validated payload type from `@netscript/ai/tools`.                                                                                                    |
| `RenderUiOptions` / `RenderUiSurfaceProps`                     | interfaces           | Renderer configuration and component prop contracts (`maxDepth`, `payload`).                                                                                      |
| `RenderUiFallbackReason`                                       | type alias           | Union of fallback reasons: `'max-depth' \| 'unknown-type' \| 'invalid-node'`.                                                                                     |
| `RenderUiBlockCategory` / `RenderUiBlockType` / `RenderUiNode` | types                | Category and block vocabularies plus the renderer's structural output node.                                                                                       |

### Renderer example

```tsx
import { renderUiPayload, RenderUiSurface } from '@netscript/fresh-ui/ai/render-ui';

const payload = {
  component: 'section',
  title: 'System Performance',
  props: {
    children: [
      {
        type: 'grid',
        props: {
          children: [
            {
              type: 'metric',
              props: { label: 'P99 Latency', value: '24 ms', detail: 'healthy' },
            },
            {
              type: 'metric',
              props: { label: 'Error Rate', value: '0.01%', detail: 'normal' },
            },
          ],
        },
      },
      {
        type: 'table',
        title: 'Active Services',
        props: {
          columns: [
            { key: 'name', header: 'Service' },
            { key: 'status', header: 'Status' },
          ],
          rows: [
            { name: 'auth-service', status: 'healthy' },
            { name: 'payment-gateway', status: 'healthy' },
          ],
        },
      },
    ],
  },
};

export function PerformanceWidget() {
  return <RenderUiSurface payload={payload} maxDepth={6} />;
}
```

## Data display registry components

`ui:add item kbd collapsible` installs three copy-source components. `Item` composes native content
and action slots (`title`, `description`, `media`, `actions`, `header`, `footer`) with `variant` and
`size`; its wrapper adds no focus target, and `Item.Group separators` adds row dividers. `Kbd`
renders native key notation, and `Kbd.Group` joins keys with decorative separators
(`separator={false}` omits them). Neither handles shortcuts. `Collapsible` composes native
details/summary with `label`, `children`, `open`/`defaultOpen`, `onOpenChange` and `disabled`.
Enter/Space toggles the summary; controlled callers may refuse the requested state, and disabled
summaries leave the tab order. State refusal and disabled activation blocking apply after hydration;
before hydration, summaries retain native disclosure behavior.

New apps import `OverTime`, `Ranking` and `Share` from `@netscript/charts` subpaths. Existing copies
of `chart`, `chart-block` and `donut` keep working. Run `netscript ui:migrate charts --dry-run` to
see which calls the CLI can convert and where you need to choose columns. The command leaves your
component files and their stylesheets in place.

`ui:add carousel` installs a manual carousel. Carousel accepts `label`, `slides` (`label`,
`content`), `orientation`, `controls`, `dots`, `counter`, `defaultIndex` and `onIndexChange`. Native
scrolling, snap points and ResizeObserver keep slides aligned. Boundary controls use guarded
`aria-disabled` to preserve focus; inactive slide content becomes inert after hydration. Visible
square dots keep the handoff’s 8px geometry within 24px pointer targets.

When native carousel scrolling moves away from a focused slide link, focus moves to the existing
scroll viewport before that slide becomes inert; previous/next/dot focus stays on its native
control.

## Embedded registry

Items that import package-owned runtime subpaths declare the matching Fresh UI package dependency,
so `ui:add` contributes its root import mapping in a clean Deno project.

Exported from `@netscript/fresh-ui/registry`. It embeds the copy-source manifest and file contents
used by the Fresh UI installer, so consumers can inspect the manifest without reading package files
at runtime.

`FRESH_UI_REGISTRY_CONTENT` merges two generated carriers: components, islands, styles, libs and the
core theme files from this package, and theme presets, the generated token catalog and theme
documentation from [`@netscript/fresh-ui-themes`](/reference/fresh-ui-themes/). Keys are source
paths relative to this package root either way. The split keeps both JSR tarballs under the 5 MB
publish limit.

| Symbol                                                                                                         | Kind              | Description                                                                              |
| -------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------- |
| `freshUiRegistryManifest` / `FreshUiRegistryManifest`                                                          | value / interface | Embedded registry manifest and its public contract.                                      |
| `FRESH_UI_REGISTRY_CONTENT`                                                                                    | const             | Embedded file-content lookup referenced by manifest entries.                             |
| `FreshUiRegistryCollection` / `FreshUiRegistryCssContribution` / `FreshUiRegistryFile` / `FreshUiRegistryItem` | interfaces        | Collection, stylesheet contribution, file, and item contracts that make up the manifest. |

## Registry protocol

`@netscript/fresh-ui/registry-v2` validates source catalogs and individual items against pinned
published shadcn JSON schemas. The canonical `registry.json` also supplies the compatibility
manifest on `@netscript/fresh-ui/registry`.

| Symbol                                             | Kind                 | Description                                                                                                                                                                                           |
| -------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `freshUiRegistryJson`                              | const                | Canonical Fresh UI JSON catalog, available on `/registry`.                                                                                                                                            |
| `REGISTRY_ITEM_TYPES` / `RegistryItemType`         | const / type         | The twelve supported `registry:*` item categories.                                                                                                                                                    |
| `Registry` / `RegistryItem`                        | interfaces           | Portable catalog and individual item contracts.                                                                                                                                                       |
| `RegistryFile` / `RegistryFont`                    | interfaces           | File payload and font-provider metadata.                                                                                                                                                              |
| `RegistryCss`                                      | type                 | Nested CSS properties, selectors and at-rules.                                                                                                                                                        |
| `REGISTRY_SCHEMA_URL` / `REGISTRY_ITEM_SCHEMA_URL` | constants            | Published schema URIs used by source catalogs and built items.                                                                                                                                        |
| `validateRegistry`                                 | function             | Validates a catalog and rejects duplicate or unsafe item names.                                                                                                                                       |
| `validateRegistryItem`                             | function             | Validates one untrusted item before installation or publication.                                                                                                                                      |
| `buildRegistry` / `RegistryBuildInput`             | function / interface | Reads contained source files and returns deterministic static catalog and item JSON bytes.                                                                                                            |
| `RegistryPack` / `RegistryPackSource`              | interfaces           | A first-party modular pack and the catalog plus copy bytes its `load()` returns. The CLI resolves pack items as `<namespace>/<item>` beside the core registry and loads each pack once, on first use. |
| `RegistryPackNamespace`                            | type                 | Scoped package name that prefixes a pack's item references.                                                                                                                                           |
| `isRegistryPackNamespace`                          | function             | Whether a string is a lowercase scoped package name other than the core namespace.                                                                                                                    |
| `FRESH_UI_CORE_REGISTRY_NAMESPACE`                 | const                | `@netscript/fresh-ui`: lets a pack depend on a core item as `@netscript/fresh-ui/<item>`; bare pack dependencies resolve inside the pack.                                                             |
| `getStyleExtensions`                               | function             | Reads and validates a source `registry:style` item's extension declarations; returns a frozen list, or throws for malformed, duplicate or misplaced declarations.                                     |
| `STYLE_EXTENSIONS_META_KEY`                        | const                | `netscriptStyleExtensions`: the item `meta` key that holds the declarations.                                                                                                                          |
| `getStyleSheets`                                   | function             | Reads and validates the stylesheets that a source `registry:style` item adds to components; returns a frozen map from item reference to file path.                                                    |
| `joinStyleSheet`                                   | function             | Writes the stylesheet of a style behind the stylesheet of its component, as one file.                                                                                                                 |
| `STYLE_SHEETS_META_KEY`                            | const                | `netscriptStyleSheets`: the item `meta` key that holds the map.                                                                                                                                       |
| `StyleExtension` / `StyleExtensionType`            | interface / type     | Re-exported declaration types (see [Component contracts](#component-contracts)).                                                                                                                      |

### Style extensions

A source style (a `registry:style` item with `meta.components`) may add presentation hooks without
changing any component's base contract. It lists them under `meta.netscriptStyleExtensions`; an
empty list means the style adds nothing. Each entry names an x-prefixed hook and the only target it
may render: a `data-x-*` attribute for `boolean`, `string` and `number`, an optional named part for
`slot` (`slot:<name>`), or a block scoped to the declaring style (`block:<style-item>/<name>`). Base
props, parts, variants and keyboard behavior stay identical across styles, and any hook that two
styles declare belongs in the base contract.

```json
{
  "component": "badge",
  "name": "x-tone",
  "type": "string",
  "default": "neutral",
  "maps-to": "data-x-tone"
}
```

```ts
import { getStyleExtensions, validateRegistry } from '@netscript/fresh-ui/registry-v2';

const registry = validateRegistry(source);
const style = registry.items.find((item) => item.name === 'style-utility');
const extensions = style ? getStyleExtensions(style) : [];
```

### Stylesheets of a style

A source style can redraw a component with one CSS file. `meta.netscriptStyleSheets` maps the
component to a CSS file of the style item, without a `target`:

```json
{
  "name": "style-example",
  "type": "registry:style",
  "files": [{ "path": "styles/example/button.css", "type": "registry:style" }],
  "meta": {
    "components": {},
    "netscriptStyleSheets": { "button": "styles/example/button.css" }
  }
}
```

The installer writes these rules to the end of the component's own stylesheet, so an app has one CSS
file for each component. A component that the style does not name keeps the shared look. Give a rule
the selector of the shared rule that it replaces. It then has the same weight and wins because it
comes later, and the shared rules for variants, sizes and states keep their effect. A theme names
its style as `meta.preset.style`, and `ui:apply --preset <theme>` installs both.

## Token build tooling

`@netscript/fresh-ui/tokens` builds the DTCG 2025.10 three-tier contract through Style Dictionary
5.7.1. It returns output content and resolved contexts; the caller chooses where to write files.
Import this entrypoint in CLI or build code. The runtime UI entrypoints stay independent of the
build engine.

The builder covers all 24 presets, both schemes and both requested densities. Theme set routes A to
Theme and B to Theme B. Bloom, Cupertino, Liquid and Terminal each select their own Theme B mode;
`macos-27`, `apple-classic` and `fluent-2-web` resolve the faithful modes. Each preset fixes its
effective geometry. Studio Utility is the default for new applications; NS One remains selectable as
a legacy preset. An app override applies last and can only reassign semantic roles to typed aliases.
Unknown roles, type mismatches, raw semantic values and reference cycles fail before output is
returned.

| Symbol                                                                                                                          | Kind                           | Description                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buildTokens`                                                                                                                   | function                       | Builds all contexts and returns deterministic CSS, bridge, JSON, fonts, registry and Figma output bytes. Accepts optional preset, semantic override and caller-owned sources; target app skips Figma output, and previews explicitly includes optional design styles.                                                                                                                                                |
| `figmaTokenSources`                                                                                                             | function                       | Composes approved Figma variable values with the code-derived resolver and authored component tokens.                                                                                                                                                                                                                                                                                                                |
| `FigmaCollection`                                                                                                               | interface                      | One local collection with its ordered modes and variable snapshots.                                                                                                                                                                                                                                                                                                                                                  |
| `FigmaVariable`                                                                                                                 | interface                      | Name, type, scopes, WEB syntax, description and per-mode literal or alias values.                                                                                                                                                                                                                                                                                                                                    |
| `exportFigmaTokenBundle`                                                                                                        | function                       | Converts the nine-collection snapshot to DTCG 2025.10 mode documents and a resolver, retaining oklch in extensions.                                                                                                                                                                                                                                                                                                  |
| `importFigmaTokenBundle`                                                                                                        | function                       | Validates a portable DTCG variable bundle and restores the exact Figma snapshot shape.                                                                                                                                                                                                                                                                                                                               |
| `FigmaTokenBundle`                                                                                                              | interface                      | Ordered Figma identity metadata plus DTCG mode documents and their resolver.                                                                                                                                                                                                                                                                                                                                         |
| `assertFigmaTokenNames`                                                                                                         | function                       | Rejects unknown collection/variable identities and WEB names against the independent code registry.                                                                                                                                                                                                                                                                                                                  |
| `defaultTokenSources`                                                                                                           | function                       | Returns the bundled resolver and DTCG source documents. Clone before editing caller-owned inputs.                                                                                                                                                                                                                                                                                                                    |
| `PREVIEW_TOKEN_FILES`                                                                                                           | const                          | The 18 optional design preview stylesheets. Install with ui:add theme-previews or tokens build --previews. Also exported from token-config without the compiler.                                                                                                                                                                                                                                                     |
| `APP_TOKEN_FILES`                                                                                                               | const                          | The five core app files: tokens.css, theme-bridge.css, tokens.json, fonts.json and theme-preset.json. Also available from the lightweight token-config entrypoint.                                                                                                                                                                                                                                                   |
| `GUEST_TOKEN_FILES`                                                                                                             | const                          | Standalone sandboxed guest token outputs: `guest-tokens.css` (`netscript/guest-css`) and `mcp-ui-styles.json` (`netscript/mcp-ui-styles`). Also exported from `token-config`.                                                                                                                                                                                                                                        |
| `MCP_UI_STYLE_VARIABLE_KEYS`                                                                                                    | const array                    | Exact 76 standard MCP Apps (`2026-01-26`) CSS variable keys mapped from NetScript DTCG semantic roles.                                                                                                                                                                                                                                                                                                               |
| `resolveMcpUiHostStyles`                                                                                                        | function                       | Resolves all 76 concrete MCP Apps CSS variables for a Fresh-UI preset and scheme (`light` or `dark`), accepting an optional custom `McpUiHostStylesBundle`.                                                                                                                                                                                                                                                          |
| `McpUiStyleVariableKey` / `McpUiStyleVariables` / `McpUiPresetStyles` / `McpUiHostStylesBundle` / `McpUiResolvedHostStyles`     | type / interfaces              | Typed contracts for the 76-key `mcp-ui-styles.json` bundle and resolved host context styles.                                                                                                                                                                                                                                                                                                                         |
| `ThemeDocument`                                                                                                                 | interface                      | A version 2 document holds a theme ID and the settings that override it.                                                                                                                                                                                                                                                                                                                                             |
| `listThemeDocuments` / `buildTheme`                                                                                             | functions                      | List built-in starting documents and apply settings to a document, theme ID or code.                                                                                                                                                                                                                                                                                                                                 |
| `parseThemeDocument` / `readThemeJson` / `writeThemeJson`                                                                       | functions                      | Validate an object, read JSON text or write a canonical file.                                                                                                                                                                                                                                                                                                                                                        |
| `themeDocumentSchema` / `themeSettingsSchema`                                                                                   | functions                      | Get JSON Schema for a complete document or its settings.                                                                                                                                                                                                                                                                                                                                                             |
| `themePreviewFragment` / `readThemeFragment`                                                                                    | functions                      | Write and read the local `#theme=` part of a preview link.                                                                                                                                                                                                                                                                                                                                                           |
| `THEME_BUILDER_URL` / `THEME_JSON_LIMIT`                                                                                        | constants                      | The public builder address and maximum number of characters in a JSON document.                                                                                                                                                                                                                                                                                                                                      |
| `parseThemeCode` / `formatThemeCode`                                                                                            | functions                      | Read and write a theme code such as `ns2_studio-cloud.primary-0f7a5a`: a preset id and the settings that differ from it. Equal choices give equal codes. Exported from `token-config`.                                                                                                                                                                                                                               |
| `COMPONENT_FORMS` / `FORM_NAMES` / `FormName` / `ComponentForms` / `componentForms`                                             | constants / types / function   | The [forms of each component group](/web-layer/how-to/theme-your-app/#choose-component-forms), their names in theme code order and a function that selects and validates them. Exported from `token-config`.                                                                                                                                                                                                         |
| `THEME_SETTINGS` / `ThemeSettingRule` / `ThemeSettingName`                                                                      | const array / interface / type | Every setting of a theme code in its order, with the values to choose from and the value that a code leaves out. Exported from `token-config`.                                                                                                                                                                                                                                                                       |
| `CHART_RULES` / `ChartChoices`                                                                                                  | const array / type             | The chart fields of a theme code and their allowed values, such as `chart-time` with `bars`. Exported from `token-config`.                                                                                                                                                                                                                                                                                           |
| `ChartSettings`                                                                                                                 | interface                      | The marks, axis, grid, readout, curve, highlight and forms of the charts in a theme or an app. `ChartProvider` of `@netscript/charts` takes it. Exported from `token-config` and `tokens`.                                                                                                                                                                                                                           |
| `chartSettings`                                                                                                                 | function                       | Converts those fields to settings for `ChartProvider`. For example, `chart-time-bars` sets `forms.time` to `bars`. Exported from `token-config`.                                                                                                                                                                                                                                                                     |
| `ThemeChoice` / `ThemeSettings` / `ThemeCodeError`                                                                              | interfaces / class             | A preset id with its settings, and the error for a code that cannot be read. Its message names the part and lists the values. Exported from `token-config`.                                                                                                                                                                                                                                                          |
| `THEME_CODE_PREFIX` / `THEME_CODE_MAX_LENGTH`                                                                                   | consts                         | The first characters and the longest length of a theme code. Exported from `token-config`.                                                                                                                                                                                                                                                                                                                           |
| `TOKEN_PRESETS`                                                                                                                 | const array                    | The registered language presets with their fixed Figma modes, density, chart settings and optional Studio flavor.                                                                                                                                                                                                                                                                                                                     |
| `TOKEN_SCHEMES`                                                                                                                 | const tuple                    | Supported scheme contexts: light and dark.                                                                                                                                                                                                                                                                                                                                                                           |
| `TOKEN_DENSITIES`                                                                                                               | const tuple                    | Supported density contexts: comfortable and compact.                                                                                                                                                                                                                                                                                                                                                                 |
| `TokenBuildOptions`                                                                                                             | interface                      | Initial preset, optional semantic override and optional caller-owned sources.                                                                                                                                                                                                                                                                                                                                        |
| `TokenBuildResult`                                                                                                              | interface                      | Output filenames/content, every requested resolved context and the selected initial preset.                                                                                                                                                                                                                                                                                                                          |
| `TokenContextOutput`                                                                                                            | interface                      | Effective preset, scheme, requested density and exported tokens for one resolver input.                                                                                                                                                                                                                                                                                                                              |
| `ExportedToken`                                                                                                                 | interface                      | A token's DTCG type, CSS value/name, display category path and optional computed hex/fallback.                                                                                                                                                                                                                                                                                                                       |
| `BuiltToken`                                                                                                                    | interface                      | Exported token metadata plus the resolved DTCG value used by Figma and contrast tooling.                                                                                                                                                                                                                                                                                                                             |
| `TokenSources`                                                                                                                  | interface                      | The single resolver and source documents keyed by their relative reference names.                                                                                                                                                                                                                                                                                                                                    |
| `TokenResolver`                                                                                                                 | interface                      | DTCG version, named source sets, modifier contexts and ordered resolution references.                                                                                                                                                                                                                                                                                                                                |
| `ResolverSource`                                                                                                                | type alias                     | An inline token document or a resolver reference to a document, set or modifier.                                                                                                                                                                                                                                                                                                                                     |
| `TokenDocument`                                                                                                                 | interface                      | Nested token groups, typed tokens and document metadata.                                                                                                                                                                                                                                                                                                                                                             |
| `DesignToken`                                                                                                                   | interface                      | Explicit DTCG type/value with optional description and NetScript extensions.                                                                                                                                                                                                                                                                                                                                         |
| `TokenValue`                                                                                                                    | type alias                     | JSON scalar, array or object used by aliases and typed DTCG composites.                                                                                                                                                                                                                                                                                                                                              |
| `TokenMetadata`                                                                                                                 | interface                      | Registered CSS name, exact legacy spelling, category, derivation and optional Figma provenance.                                                                                                                                                                                                                                                                                                                      |
| `TokenDerivation`                                                                                                               | type alias                     | The supported color-mix or shadow composite recipe.                                                                                                                                                                                                                                                                                                                                                                  |
| `TokenMixDerivation`                                                                                                            | interface                      | Two color paths, first-color weight and interpolation space; CSS retains native color-mix.                                                                                                                                                                                                                                                                                                                           |
| `TokenShadowDerivation`                                                                                                         | interface                      | Themeable shadow color/vertical-offset/blur paths and pixel horizontal-offset/spread values.                                                                                                                                                                                                                                                                                                                         |
| `TokenPreset`                                                                                                                   | interface                      | Preset identity, language/flavor, selected Figma modes, fixed source/public density and `charts`, the chart settings of the theme.                                                                                                                                                                                                                                                                                   |
| `TokenScheme`                                                                                                                   | type alias                     | A supported scheme name derived from TOKEN_SCHEMES.                                                                                                                                                                                                                                                                                                                                                                  |
| `TokenDensity`                                                                                                                  | type alias                     | A supported density name derived from TOKEN_DENSITIES.                                                                                                                                                                                                                                                                                                                                                               |
| `checkTokensCssContrast`                                                                                                        | function                       | Advisory best-effort static check for WCAG AA contrast (`*-fg` >= 4.5:1 and focus ring >= 3:1) on the NetScript-generated theme blocks in `assets/tokens.css` across scheme, OS preference, and `@supports` combinations; app CSS in that file that redeclares a checked token is reported as `cannot verify`. Other stylesheets and inline styles are not checked, and a pass does not guarantee rendered contrast. |
| `assertTokensCssContrast`                                                                                                       | function                       | Throws a diagnostic naming every failing pair when a CSS contrast report falls below WCAG AA thresholds or reports unverifiable constructs.                                                                                                                                                                                                                                                                          |
| `CheckTokensCssContrastOptions` / `CssTokenContrastReport` / `CssContrastMeasurement` / `CssContrastFailure` / `CssTokenScheme` | interfaces / type              | Optional preset override, result summary, per-pair measurement, failure detail, and scheme (`light` or `dark`) contracts for CSS token contrast checks.                                                                                                                                                                                                                                                              |
| `generateBrandTheme`                                                                                                            | function                       | Applies colors, fonts, corners, density, shadows and borders. Returns CSS, font imports, adjustments and contrast measurements for the page and selected areas. The generator checks brand colors against the chosen surfaces in both modes. It reports the closest passing shade when a role falls below its static WCAG AA minimum. Check the rendered controls too.                                               |
| `stripBrandThemeBlock`                                                                                                          | function                       | Returns the stylesheet without the block that `ui:theme` writes. Throws when only one of the two markers of the block is there.                                                                                                                                                                                                                                                                                      |
| `BRAND_RADIUS_PRESETS` / `BrandRadiusPreset` / `radiusToCorners`                                                                | const tuple / type / function  | Legacy `--radius` corner-radius scales (`sharp`, `default`, `soft`) and the helper mapping them to canonical `ThemeCornerPreset` values (`sharp`, `medium`, `large`). Also exported from `token-config` without the compiler.                                                                                                                                                                                        |
| `THEME_CORNER_PRESETS` / `ThemeCornerPreset`                                                                                    | const tuple / type             | Corner-radius scales (`sharp`, `small`, `medium`, `large`, `round`) for `corners`, `card-corners`, `button-corners`, and `field-corners`. Also exported from `token-config` without the compiler.                                                                                                                                                                                                                    |
| `THEME_DENSITY_PRESETS` / `ThemeDensityPreset`                                                                                  | const tuple / type             | Density presets (`dense`, `compact`, `comfortable`, `chunky`, `airy`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                                       |
| `THEME_SHADOW_PRESETS` / `ThemeShadowPreset`                                                                                    | const tuple / type             | Shadow styles (`none`, `menus`, `soft`, `float`, `deep`, `offset`, `block`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                                 |
| `THEME_BORDER_PRESETS` / `ThemeBorderPreset`                                                                                    | const tuple / type             | Border-width presets (`thin`, `medium`, `thick`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                                                            |
| `THEME_LINE_PRESETS` / `ThemeLinePreset`                                                                                        | const tuple / type             | Line-contrast presets (`quiet`, `clear`, `ink`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                                                             |
| `THEME_GRAY_NAMES` / `ThemeGrayName`                                                                                            | const tuple / type             | Named neutral gray families (`neutral`, `slate`, `zinc`, `stone`, `sand`, `mauve`, `olive`, `mist`, `rose`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                 |
| `isThemeGray`                                                                                                                   | function                       | Whether a value is one of these names or an own hue from `hue-0` to `hue-359`. Exported from `token-config`.                                                                                                                                                                                                                                                                                                         |
| `THEME_TINT_LEVELS` / `ThemeTintLevel`                                                                                          | const tuple / type             | Supported neutral tint strengths (`low`, `medium`, `high`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                                                  |
| `THEME_GROUND_PRESETS` / `ThemeGroundPreset`                                                                                    | const tuple / type             | How light the page and the cards on it can be (`white`, `soft`, `tinted`, `paper`, `deep`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                  |
| `THEME_AREA_SURFACES` / `ThemeAreaSurface` / `THEME_AREA_NAMES` / `ThemeAreaName`                                               | const tuples / types           | Colors of the sidebar and the top bar (`page`, `light`, `dark`, `brand`) and the names of these two areas. Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                   |
| `THEME_INITIAL_SCHEMES` / `ThemeInitialScheme`                                                                                  | const tuple / type             | Mode for a visitor who has not chosen one (`device`, `light`, `dark`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                                       |
| `THEME_ERROR_PALETTES` / `ThemeErrorPalette`                                                                                    | const tuple / type             | Colors for errors and delete buttons (`orange`, `crimson`, `magenta`). Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                                       |
| `FONT_CATALOG` / `THEME_FONT_IDS` / `TEXT_FONT_IDS` / `CatalogFont`                                                             | const / interface              | The fonts that a theme code and `ui:theme` can choose by id, each with its family, kind, weights and fallback. `TEXT_FONT_IDS` are the ones with a bold weight, for the text of a page. Also exported from `token-config` without the compiler.                                                                                                                                                                      |
| `FONT_KINDS` / `FontKind`                                                                                                       | const tuple / type             | The kinds of fonts in the catalog: `sans`, `mono`, `serif` and `display`. Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                                    |
| `findCatalogFont` / `findCatalogFontByFamily`                                                                                   | functions                      | The entry of a font by its id or by its family name, without regard to upper and lower case, or `undefined`. Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                 |
| `loadedFontWeights` / `closestFontWeight`                                                                                       | functions                      | The weights from 300 to 800 that an app loads for a font, and the closest of them to a weight that the font does not have. Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                   |
| `formatCatalogFontStack` / `catalogFontImportUrl`                                                                               | functions                      | The value of `font-family` for a font with its fallback, and the address of its stylesheet. Also exported from `token-config` without the compiler.                                                                                                                                                                                                                                                                  |
| `BrandThemeInput` / `BrandThemeResult`                                                                                          | interfaces                     | Settings and results for `generateBrandTheme`. `similarErrors` lists the modes in which brand and error colors may look alike. `suggestedErrors` names a candidate palette when it improves the minimum separation across both modes.                                                                                                                                                                                |
| `BrandColorAdjustment`                                                                                                          | interface                      | One color that `generateBrandTheme` moved to reach its contrast minimum: scheme, area (`sidebar` or `topbar`, if it is one), role, requested color, applied color, and minimum ratio.                                                                                                                                                                                                                                |
| `mergeManagedTokensCss`                                                                                                         | function                       | Replaces only the managed token block in `assets/tokens.css`, preserving local edits, legacy in-place overrides, brand blocks, and original line endings while reporting token-level changes.                                                                                                                                                                                                                        |
| `ManagedTokensMergeResult`                                                                                                      | interface                      | Outcome returned by `mergeManagedTokensCss`, listing added, updated, removed, and kept local override tokens.                                                                                                                                                                                                                                                                                                        |
| `preserveRebuiltTokensCss`                                                                                                      | function                       | Preserves an existing `ui:theme` brand block and app-owned sections outside the managed token block across token rebuilds, returning a structured refusal reason when preservation is unsafe without `--force`.                                                                                                                                                                                                      |
| `RebuiltTokensPreserveResult`                                                                                                   | interface                      | Outcome returned by `preserveRebuiltTokensCss`, carrying preserved CSS or an actionable refusal reason.                                                                                                                                                                                                                                                                                                              |

```typescript
import { buildTokens } from '@netscript/fresh-ui/tokens';

const build = await buildTokens({
  preset: 'studio-utility',
  override: {
    semantic: {
      'radius-md': { $type: 'dimension', $value: '{semantic.radius-lg}' },
    },
  },
});
console.log(build.files['tokens.css']);
```

The generated Figma collections keep the original index/collection structure and explicit name
migrations. Dimensions are pixel floats, durations are milliseconds, and composite shadow/transition
values use lossless strings. CSS keeps live semantic references and native mixes with hex fallbacks
guarded by feature support. Existing NS One declarations and the legacy dark selector remain valid.

## Fresh-UI A2UI catalog and builders (`@netscript/fresh-ui/a2ui`)

`@netscript/fresh-ui/a2ui` deterministically compiles `packages/fresh-ui/contracts.json` (plus
optional `fresh-ui.lock.json` filtering and app-owned `ComponentContract` definitions) into the
unified Fresh-UI A2UI v1.0 catalog (`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`) and
colocates typed macro builders (`freshUiComponents`) stamped with that catalog URI.

| Symbol                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Kind                                       | Description                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FRESH_UI_A2UI_CATALOG_ID`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | const                                      | Single canonical catalog URI (`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`).                                                                                                                                                                                                              |
| `FRESH_UI_A2UI_CATALOG`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | const                                      | Precompiled `FreshUiA2uiCatalog` covering all 87 shipped Fresh-UI contracts.                                                                                                                                                                                                                         |
| `compileFreshUiA2uiCatalog`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | function                                   | Compiles `ComponentContractCatalog` or `ComponentContract[]` with optional `installedLock`, `include`/`exclude`, `includeUnshipped`, and `appContracts`.                                                                                                                                             |
| `composeA2uiCatalogs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | function                                   | Composes multiple A2UI v1.0 catalogs in deterministic order, deduplicating identical definitions and rejecting conflicting duplicate IDs.                                                                                                                                                            |
| `contractNameToA2uiName`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | function                                   | Converts a kebab-case Fresh-UI contract name (e.g. `data-table`) into a UAX #31 PascalCase A2UI identifier (`DataTable`).                                                                                                                                                                            |
| `freshUiComponents`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | const                                      | Typed colocated A2UI macro builders (`alert`, `avatar`, `badge`, `button`, `card`, `citationChip`, `codeBlock`, `dataTable`, `detailLayout`, `emptyState`, `inlineNotice`, `item`, `pageHeader`, `panel`, `progress`, `prose`, `sectionDivider`, `separator`, `statsGrid`, `table`, `toolCallCard`). |
| `createFreshUiComponentBuilder`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | function                                   | Creates a catalog-stamped A2UI macro builder for any Fresh-UI or app-owned contract component.                                                                                                                                                                                                       |
| `FreshUiA2uiCatalog` / `FreshUiA2uiComponentSchema` / `CompileFreshUiA2uiCatalogOptions` / `FreshUiLockFilterInput` / `A2uiCatalogLike`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | interfaces                                 | Typed contracts for compiled catalogs, contract provenance (`specId`, `tokenRoles`, `apg`), catalog composition input, and compiler options.                                                                                                                                                         |
| `FreshUiBuilderBaseProps` / `FreshUiComponentsNamespace`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | interfaces                                 | Shared builder base props and namespace type for `freshUiComponents`.                                                                                                                                                                                                                                |
| `FreshUiAlertProps` / `FreshUiAvatarProps` / `FreshUiBadgeProps` / `FreshUiButtonProps` / `FreshUiCardProps` / `FreshUiCitationChipProps` / `FreshUiCodeBlockProps` / `FreshUiDataTableProps` / `FreshUiDetailLayoutProps` / `FreshUiEmptyStateProps` / `FreshUiInlineNoticeProps` / `FreshUiItemProps` / `FreshUiPageHeaderProps` / `FreshUiPanelProps` / `FreshUiProgressProps` / `FreshUiProseProps` / `FreshUiSectionDividerProps` / `FreshUiSeparatorProps` / `FreshUiStatsGridProps` / `FreshUiTableProps` / `FreshUiToolCallCardProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | interfaces                                 | Typed prop contracts for each colocated `freshUiComponents` builder.                                                                                                                                                                                                                                 |
| `A2uiSurface` / `A2uiSurfaceProps` / `A2UI_DEFAULT_MAX_DEPTH` / `A2UI_DEFAULT_MAX_NODES` / `A2uiSurfaceFallbackReason` / `A2uiFallbackRenderer`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | component / interfaces / consts            | Preact + `@preact/signals` reactive surface renderer with depth/node/cycle bounds and action/link security enforcement.                                                                                                                                                                              |
| `createA2uiComponentRegistry` / `createFreshUiA2uiRegistry` / `CreateFreshUiA2uiRegistryOptions` / `BASIC_CATALOG_COMPONENT_ENTRIES` / `FRESH_UI_CATALOG_COMPONENT_ENTRIES` / `A2uiComponentRegistry` / `A2uiComponentRegistryEntry` / `A2uiComponentRenderer`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | functions / consts / interfaces            | Catalog-qualified `(catalogId, componentName)` component registry and pre-built Basic (18) + Fresh-UI (87) bindings.                                                                                                                                                                                 |
| `createA2uiSurfaceSignalBridge` / `A2uiSurfaceSignalBridge` / `A2uiReadonlySignal` / `A2uiRenderContext` / `A2uiRenderNode` / `A2uiRenderChild` / `A2uiRenderChildren` / `A2uiActionDispatchContext` / `A2uiCheckEvaluation`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | function / interfaces / types              | Per-path `@preact/signals` reactivity bridge and structural Preact node contracts for custom renderers.                                                                                                                                                                                              |
| `mountA2uiInMcpApp` / `MountA2uiInMcpAppOptions` / `MountedA2uiMcpApp` / `McpAppGuestClient`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | function / interfaces                      | Browser Pattern 3 helper mounting `<A2uiSurface>` inside an `@modelcontextprotocol/ext-apps` guest app.                                                                                                                                                                                              |
| `A2UI_PROTOCOL_VERSION` / `A2uiAccessibilityAttributes` / `A2uiAction` / `A2uiCatalogDefinition` / `A2uiCheckRule` / `A2uiChildList` / `A2uiComponentNode` / `A2uiComponentSchema` / `A2uiDataBinding` / `A2uiDataScope` / `A2uiDynamicBoolean` / `A2uiDynamicNumber` / `A2uiDynamicString` / `A2uiDynamicValue` / `A2uiEventAction` / `A2uiExtensions` / `A2uiFunctionAction` / `A2uiFunctionAllowedCaller` / `A2uiFunctionCall` / `A2uiFunctionError` / `A2uiFunctionEvalContext` / `A2uiFunctionResponse` / `A2uiFunctionReturnType` / `A2uiFunctionSchema` / `A2uiGenericErrorPayload` / `A2uiProcessResult` / `A2uiStructuredErrorPayload` / `A2uiSurfaceState` / `A2uiSurfaceStore` / `A2uiSurfaceStoreListener` / `A2uiTemplateChildList` / `ActionMessage` / `AgentFunctionResponseMessage` / `AgentToRendererMessage` / `CallAgentFunctionMessage` / `CallRendererFunctionMessage` / `CreateSurfaceMessage` / `DeleteSurfaceMessage` / `ErrorMessage` / `LinkPolicyDecision` / `LinkPolicyEvaluationInput` / `LinkProvenanceSource` / `LinkRejectionReason` / `OriginCheckedLinkPolicy` / `RendererFunctionResponseMessage` / `UpdateComponentsMessage` / `UpdateDataModelMessage` / `A2uiBuilderNode` / `A2uiChildInput` / `A2uiChildrenInput` / `BUILDER_NODE_BRAND` | const / type aliases / interfaces / symbol | Re-exported A2UI v1.0 wire, store, link-policy, and macro-builder contracts referenced by the catalog and renderer signatures.                                                                                                                                                                       |

## MCP Apps Preact host and Tier 3 widgets (`@netscript/fresh-ui/mcp-apps`)

`@netscript/fresh-ui/mcp-apps` hosts hardened two-origin MCP Apps (`io.modelcontextprotocol/ui`,
`2026-01-26`) over `@modelcontextprotocol/ext-apps@2.0.4/app-bridge`, binds the A2UI MCP Catalog
`McpApp` component with fail-closed host-policy intersection, and provides the strictly opt-in Tier
3 `<HtmlWidgetFrame>`.

| Symbol                                                                                                                                                                                                                                                                                                                                                                                  | Kind                                        | Description                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `McpAppFrame` / `McpAppFrameProps` / `McpAppBridgeStatus` / `computeMcpAppFrameAttributes` / `McpAppFrameIframeAttributes` / `MCP_APP_OUTER_PROXY_SANDBOX` / `MCP_APP_INNER_GUEST_SANDBOX` / `MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS`                                                                                                                                                 | component / functions / interfaces / consts | Two-origin MCP Apps Preact host wrapping `AppBridge`, delivering 76-key `McpUiHostStyles` via lightweight `token-config`, clamping `ui/notifications/size-changed`, guarding `ui/open-link` & `ui/download-file`, and mounting iframes with `h('iframe', { key })`. |
| `OriginCheckedPostMessageTransport` / `OriginCheckedTransportOptions` / `PostMessageWindowTarget` / `HostMessageEventTarget` / `TransportRejectionEvent` / `McpAppBridgeJsonRpcMessage` / `McpAppBridgeJsonRpcRequest` / `McpAppBridgeJsonRpcNotification` / `McpAppBridgeJsonRpcResultResponse` / `McpAppBridgeJsonRpcErrorResponse`                                                   | class / interfaces / type alias             | Hardened `postMessage` transport verifying `event.origin` & `event.source`, explicit `targetOrigin`, pre-serialization payload validation, reserved `ui/notifications/sandbox-*` boundaries, and `maxOutstandingRequests`.                                          |
| `createMcpAppComponent` / `McpAppHostPolicy` / `McpAppDeclarativeRequest` / `EffectiveMcpAppGrant` / `McpAppGrantDecision` / `McpAppGrantDenialCode` / `resolveEffectiveMcpAppGrant` / `intersectMcpUiCsp` / `intersectMcpUiPermissions` / `validateTwoOriginSandboxUrl` / `TwoOriginValidationResult` / `McpAppToolCallRequest` / `McpAppToolCallResult` / `McpAppDownloadFileRequest` | functions / interfaces / types              | A2UI MCP Catalog `McpApp` component binding and fail-closed `requested ∩ hostPolicy` capability intersection engine (`htmlContent` denied by default unless `allowModelHtmlApps: true`).                                                                            |
| `HtmlWidgetFrame` / `HtmlWidgetFrameProps` / `buildHtmlWidgetSrcdoc` / `HtmlWidgetSrcdocResult` / `HTML_WIDGET_DEFAULT_MAX_BYTES` / `HTML_WIDGET_ZERO_NETWORK_CSP`                                                                                                                                                                                                                      | component / function / interfaces / consts  | Tier 3 strictly opt-in (`allowUntrustedHtmlWidgets: false` by default) opaque-origin zero-network static HTML/SVG widget frame capped at 32 KiB.                                                                                                                    |
| `McpUiDisplayMode` / `McpUiResourceCsp` / `McpUiResourcePermissions` / `McpUiResourcePermissionsInput`                                                                                                                                                                                                                                                                                  | types / interfaces                          | Re-exported MCP Apps protocol metadata contracts referenced by `<McpAppFrame>` and `McpAppHostPolicy`.                                                                                                                                                              |

## Scoped registry CSS selection (`@netscript/fresh-ui/css`)

`@netscript/fresh-ui/css` emits the stylesheet for one theme and the registry components an
application actually uses, retaining transitive token dependencies, light and dark schemes, and
interactive states without post-hoc selector stripping.

| Symbol               | Kind      | Description                                                                                                               |
| -------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `buildRegistryCss`   | function  | Compiles the active preset or v2 `ThemeDocument` plus selected component and form stylesheets into one scoped CSS string. |
| `RegistryCssOptions` | interface | Selects `theme`, `components`, optional sub-parts and custom-property `readers` preserved in the dependency graph.        |
