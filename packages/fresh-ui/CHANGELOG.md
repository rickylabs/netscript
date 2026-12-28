# Changelog

## Unreleased

### Tactile components

Tactile now styles the notification inbox, assistant tools, MCP app frames, A2UI surfaces,
desktop controls, commerce components and documentation. Buttons keep a visible edge when
disabled. The Orders preview shows daily sales, weekly trends and a segmented gauge for the
refund limit. You can also review overdue payments and simulate reminders.

### Move charts to the chart package

The registry no longer offers `chart`, `chart-block` or `donut`. Existing copies keep working.
Run `netscript ui:migrate charts --dry-run` to preview the changes. Omit `--dry-run` to
apply them. Review each reported line, then run the app’s checks.

| Previous component | Replacement |
| --- | --- |
| `Chart` | `OverTime` with `form='line'` or `form='area'`. Give each series a named numeric column. |
| `ChartBlock` | `Ranking` for horizontal bars or `OverTime` with `form='bars'` for columns. |
| `Donut` | `Share` with `form='ring'`. |
| Chart blocks in `Message` | Pass a `chart` component or keep the default list of values. |
| `render_ui` charts | Pass `chartCatalogId: CHARTS_CATALOG_ID` from `@netscript/charts/a2ui` for `Ranking`. Otherwise the adapter builds a list. |
| Chat fences | Use `Share` for `donut` and `OverTime` for `line`. |

```tsx
import { OverTime } from '@netscript/charts/over-time';
import { Ranking } from '@netscript/charts/ranking';
import { Share } from '@netscript/charts/share';

const rows = [{ label: 'May', value: 42 }, { label: 'June', value: 61 }];
const orders = (
  <>
    <OverTime title='Monthly orders' data={rows} x='label' y='value' label='Orders' form='bars' />
    <Ranking title='Busiest months' data={rows} name='label' value='value' />
    <Share title='Share of orders' data={rows} name='label' value='value' form='ring' />
  </>
);
```

For A2UI surfaces, add the catalog and renderers from `@netscript/charts/a2ui` and replace
the former `Chart`, `ChartBlock` and `Donut` nodes with nodes from that catalog.

- Charts follow `ui:theme --primary`. The first series takes your color, and so do the shades of heat
  maps and other scales. With a gray, the shades keep the first other series that has a hue. A series
  that looks too much like your color gets the former first color, or a new one. Run the command
  again to update an app that already has a color of its own.
- `--shadows` also sets the shadow of `Questionnaire` and `ToolApprovalCard`.
- `SidebarToggle` in a frame does not take the focus from the page around the frame. When the frame
  gets so narrow that its sidebar becomes a drawer, `SidebarToggle` takes the focus only if it was in
  that sidebar.

- `link-preview` shows the page behind a link while the pointer or the focus is on it. Run
  `netscript ui:add link-preview`, put one `<LinkPreview />` in the layout and mark a text with
  `data-link-preview`. The click then opens the page that the preview has loaded.
- `HoverCard`, the menus and `Popover` have the look of each theme. They share one surface with the
  link preview, so a theme sets its background, border, corners and shadow in one place. The rows of
  a menu follow the theme too, and the highlighted row stays readable with every choice of
  `--menus`.
- `HoverCard` shows a large picture, or the initials of the title if you pass no `avatar`.
- `Popover` and `Tooltip` with a placement such as `bottom-start` or `right-end` line up with that
  edge of their trigger.
- The menus of `Menubar` open under their button and submenus open beside their row. The row of an
  open submenu stays highlighted, and an arrow key pressed right after the opening keeps its row. A
  long menu scrolls inside the page.
- A submenu opens below its row when the window has no room beside the menu, as on a phone. The rest
  of the menu goes darker, and a second tap on the row closes the submenu. With room beside the menu
  it opens there, level with its row, and a mouse opens it by resting on the row.
- `ContextMenu` stays open when the finger or the mouse button goes up. A right click in Firefox and
  WebKit, and a right click or a long press in Chromium before version 156, closed it again. A second
  right click beside an open menu opens it at the new place, with its submenus closed and the focus
  on the first row that is not disabled. Closing it no longer scrolls the page when part of the
  area is outside the window. Touch no longer marks the text of the area.
- `ContextMenu` opens by a long press on the iPhone and the iPad, where Safari sends no `contextmenu`
  event. The component sends it after half a second, so your `onContextMenu` hears it as in every
  other browser. A tap on a link or a button in the area works as before. A text field keeps the long
  press of Safari, and a part with `touch-action: none`, such as a slider, keeps the finger.
- The menu of a `ContextMenu` with another `ContextMenu` inside opens at the pointer. It opened in the
  corner of the window.
- `ActionMenu.Content` takes `inFlow`, which opens the menu at its place in the page, and
  `initialFocus='none'`, which leaves the focus where it is.

- Tactile now has raised buttons and recessed fields. A blue light marks the selected row.
  In Orders, a ring shows the refund rate against the shop’s limit.

- Brutal adds black outlines and offset shadows in both light and dark mode. In Orders,
  the bars below each figure show five weeks of data. Selected rows turn yellow.

- Bloom adds pastel cards, round controls and a floating selection bar. On Orders, open a
  figure to see its weekly values or select an order to edit it beside the list.

- The Liquid preset adds a translucent sidebar, a wide revenue chart and a floating order editor.
  In the Orders preview, select a row to edit it. On a phone the editor opens below the list.

- The Fluent preset adds a tinted sidebar, selection marks in navigation and tables, and a
  blue edge on focused text fields. In the Orders preview, select one order to open its
  settings beside the table on wide screens or below it on a phone. Choosing a brand color
  also changes the Shipped badge. Avatars, alerts and other order statuses keep their colors.
- Choosing Cupertino or Tonal in the builder or with `ui:apply` gives the sidebar, search, avatars,
  badges, tables, summaries, grouped fields, switches and alerts the shapes of that theme.
  Tonal adds a floating pill for actions and a wave to the standard progress bar.
  The Orders preview keeps edits for each selected order while you try different themes.
  Switch to a theme without its own component style to restore the shared rules.
- `ResponsiveTable` accepts `isRowSelected(row, index)`. It marks the rows an app selects.
  The app supplies a labeled checkbox or another control in a cell.
- A `Badge` with `preferDot` lets Cupertino use a status dot in place of the icon. Setting
  `dot={false}` keeps the icon. Charts in A2UI no longer change the bars of other charts on the page.
- Subtle badges use the text color of their tone in NS One. Menu items keep a focus ring under
  the pointer. Sidebar links keep theirs when a theme leaves the ring dimensions unset.
- A surface can set `--ns-button-quiet-hover` and `--ns-button-quiet-active` for ghost and outline
  buttons. Both use the theme’s state opacity when the surface supplies no fill.

- The registry and `ui:list --json` describe what each component, style and theme does. Copied files
  with a description in the header use the same wording.
- Cards, tables and tabs get their shape from the theme. Frame, distance, row height, lines, stripes,
  rounded rows and the form of the chosen tab come from the roles `--ns-card-*`, `--ns-table-*` and
  `--ns-tabs-*`. Before, only Studio Utility used them and the other themes shared one shape. Cards
  and tables of NS One do not change.
- A card is one surface without lines between title, content and buttons. The Studio themes keep a
  quiet line between them and a footer with its own ground.
- Studio Utility: rows of `ResponsiveTable` and `DataGrid` are 44 px high, and the lines between them
  go from edge to edge.
- `Tabs` has a style in every theme, also in NS One. It had one in Studio Utility only.
- `ToggleGroup`: in a narrow place a joined row scrolls sideways, separate buttons wrap, and a count
  stays beside its label. The count of an idle choice has enough contrast to read. The items of a
  vertical group have one width and start on one line.
- `DataGrid`: the header of a number column stands above its numbers. The header cell has the
  `data-variant` of its column.
- A row of `DataGrid` and `ResponsiveTable` shows hover in every theme. In seven themes the pointer
  changed nothing.
- `Button`: the variants `secondary` and `destructive` take the hover colors of their theme. Under the
  pointer, a secondary button lost its fill and its border, and a destructive button turned pale red
  with white text. NS One does not change.
- `ResponsiveTable` and the A2UI `Table` keep columns at every width with `layout='row'`. The default
  `auto` layout turns rows into labeled cards when the table gets narrow. Existing A2UI tables with
  `layout='stacked'` keep that responsive behavior.
- Rows and chosen tabs stay visible with forced colors, and the lines between rows are printed.
- The title of a card without a description stands in the middle of its action.
- Liquid and macOS 27: the window has another ground than its cards and its sidebar. The cards were
  hard to see.
- The examples of `MessageScroller`, `Resizable` and `ScrollArea` give the height with a unit,
  `style={{ height: '320px' }}`. Preact 11 ignores a plain number, so the area had no height limit.
- Add four parts for lists and records: `ProductCard` (picture, name and price in one link), `Price`
  (an amount, a lowest amount or a range in the format of a language), `Quantity` (a number with one
  button less and one more) and `Facts` (labels with their values in rows).
- `Quantity` works without JavaScript. With `mode='submit'` each button sends the form with the new
  number, otherwise it is a number field and its buttons appear in the browser.
- `FilterForm`: `layout` puts the filters in one row above a list or in a column beside it. On a phone
  they open as a sheet from a button that shows the number of filters in use. `search` and `active`
  stay visible there, and `FilterForm.Active` with `FilterForm.Chip` lists the filters in use. A form
  without `layout` does not change.
- `IconButton`: `size` sets the same heights as the other controls, and each size reacts on at least
  44 px with touch. `done` shows a check and announces `doneLabel` after an action such as copying.
  `useDone` ends this state after two seconds. `data-size` is the size now, it was always `icon`
  before. `data-icon` marks a button that shows an icon alone.
- `Button` has the corners of its theme at every size, except in NS One. Small and large buttons had
  fixed ones. An icon alone in a button has the icon size of the theme and stands in the middle.
- `Button`: the variants `ghost` and `outline` show hover and press with the strengths of their theme.
  Hover was hard to see in dark themes, and press had no sign.
- Pages fit on a phone in every theme. The margin of `SidebarShell` is at most 24 px on a small
  screen, a long title in `PageHeader` gets smaller instead of breaking inside a word, and the buttons
  of an `AlertDialog` wrap.
- `Pagination` shows arrows without words on a phone, so the pages stand in one row. The links keep
  their names for screen readers. The current page has the fill of a chosen element.
- `ResponsiveTable`: in rows with labels, the longest label sets the width of all labels, up to half of
  the row.
- `Calendar` gets narrower with its container. It kept a minimum width before.
- `Input`, `Textarea`, `Select`, `Checkbox` and `Switch` with `error` set `aria-invalid` on the native
  control.
- `CommandPalette` without a dialog says that Esc clears the search. It said "to close".
- `Message`: `children` places content below the text, such as rendered Markdown, and `actions`
  places buttons or forms below the message. Without `actions` there are no buttons. The old "Copy"
  and "Regenerate" did nothing, so they and the style `ns-msg-action` are gone.
- `PromptInput` without `onSubmit` lets the browser send the form, with the text, the model and the
  toggles. `fieldName` is the name of the text, by default `message`. While `busy`, the next text can
  be written and the field keeps the focus, but nothing can be sent. `defaultText` is the text at the
  start, such as one that the server could not accept. With `models`, a `model` that is missing or not
  in the list means the first model, in the picker, in the form and in `onSubmit`.
- `ToolApprovalCard`: `actions` takes controls of the app, such as a form for each answer, in a card
  without `intentId`. The app disables them while the state is `submitting`. `children` shows more
  about the request, such as the text that will be saved.
- Add `fills` to `IconGlyphDefinition`: a color for each path of a filled glyph, or `undefined` for a
  path that keeps the text color. `defineIconSet` rejects a list with another length.
- Add `ActionBar`, a bar with the actions of a page or a selection. It floats above the content or
  stands in its row.
- `StatsGrid.Card`: `change` writes the value of the change next to its arrow, `deltaTone` sets its
  meaning (a rising refund rate is not good), and `tone` colors one figure.
- `Search`: `end` places another control, such as an account menu, inside the same frame. Without
  `onOpen` it attaches no handler, so a page outside an island can render it.
- `SidebarShell`: `sidebar` and `sidebarVariant` have the new default `auto`, which leaves the place
  and the frame of the navigation to the theme. `top` puts the navigation in the top bar, `search`
  places the search of the app, and `data-part='brand-name'` marks the text that an icon sidebar
  hides.
- A `registry:style` item can redraw components with CSS files of its own: `netscriptStyleSheets`,
  `getStyleSheets`. A theme names its style as `meta.preset.style`. In this repository
  `deno task styles:check` lists the components that changed since somebody looked at them in a style.
- The Studio Utility rules in the component stylesheets weigh less, so a size or a setting of a
  component wins over them. Figures in a joined `StatsGrid` keep their distance to the frame,
  `ButtonGroup` with the size `sm` or `lg` changes the height of its buttons, and a `Card` with the
  variant `rule` has no tint behind its footer.
- `ResponsiveTable` follows the width of its container instead of the screen. In a narrow column it
  shows rows with labels, and a table of medium width no longer loses its last column. Inside a `Card`
  it draws no second frame, and its text starts in line with the title. In Studio Utility the lines
  between the rows start there, and the text stands one cell padding inside. The text of a column
  heading stays on one line, so a cell can wrap instead. `captionHidden` keeps the caption for screen
  readers only.
- `Stepper` writes the titles below the steps when its container is narrow, and a step keeps the width
  of the longest word in its title.
- `Calendar` uses the width of its container up to 22rem, the days of a range join, and the number of
  today is heavier.
- `Slider` writes its value above the track. It covered the next element before. The track has more
  contrast with the page.
- Show the chosen state in dark Studio themes: the dot of `RadioGroup`, the thumb and range of
  `Slider`, the chosen days of `Calendar` and the steps of `Stepper` had almost the color of the page.
  In the other themes, a chosen radio button has the fill of a chosen checkbox.
- `Badge`: `dot={false}` removes the status dot for a plain count. Studio Utility draws the dot as a
  square.
- Every `Button` has the look of Studio Utility, also when another component uses it as its part. The
  buttons of `AlertDialog` and the trigger of a menu had smaller text.
- Parts of `AlertDialog`, `RadioGroup` and `Stepper` no longer change a component inside them, such as
  a checkbox in the dialog.
- The body of a `RadioGroup` option fills its row, so a price can stand at the end.
- The box of `Checkbox` and the track of `Switch` stand at the middle of the first line of the label.
- `Progress` with the variant `secondary` stands out from its track in light and dark themes.
- The separators of `Item.Group` stay straight when the items have round corners.
- The figure of `StatsGrid.Card` becomes smaller in a narrow card. It broke inside the number. Four
  cards that do not fit in one row stand two and two, and the arrow of a change stands beside it in
  an application with Tailwind. In Studio Utility a card has more space above and below its text.
- A top bar with round corners floats inside the frame of its theme, as in Studio Cloud. It touched the
  edge of the window, so the page showed in its corners. With navigation in the top bar, the bar is one
  surface behind the navigation and the search.
- The current page in the navigation has the background `--ns-nav-active` of its theme. Only the style
  of Studio Utility used this color before, and there it is transparent. The rows of the sidebar keep a
  distance to its edges, and the name of the app stands in line with their labels. `ns-one` and pages
  without a theme do not change.
- `ButtonGroup` marks the chosen button with the color of a selection: set `aria-current` on a link or
  `aria-pressed` on a button. The button keeps this color under the pointer.
- The title of a page header becomes smaller on a phone, so a long word fits.
- `Avatar` has the corners of its theme. It was a circle in every theme except Studio Utility.
- A small icon button is square at the size `sm` in Studio Utility, also the one that opens the sidebar.
- The corner of `Checkbox` follows the theme. In Studio Cloud the box was a circle, like a radio
  button.
- `CommandPalette`: `icon` of an item accepts a drawn icon.
- The sidebar of Studio Utility keeps the place of the mark in every item, so the name of the current
  page stands in line with the others. The rows are lower on a desktop screen. The icon sidebar draws
  a frame around the current page.
- `Badge` in Studio Utility has the monospace font of the small headings, and its `outline` has the
  color of the text.
- `Card.Action` next to a title without a description adds no height.
- A link in the actions of `Alert` and `InlineNotice` starts in line with the text.
- `ResponsiveTable`: `compact` for each column. On a narrow screen, the table becomes a list with
  values at the start and at the end of a row, and leaves out the values that only the wide table
  shows. Tables without it look as before.
- `CodeBlock`: `wrap` shows a long line in full instead of scrolling it.
- `SecretField`: `preview` shows a shortened form of the stored secret, such as `whsec_****cdef`, in
  place of the dots.
- `FieldGroup`: `error` says what is wrong with the whole group, such as no choice where one is needed.
- `Select` draws its own arrow, so it looks the same in every browser. The first entry of a required
  select has the color of a placeholder until somebody chooses.
- A field with a mistake keeps its red border while it has the focus.
- `AlertDialog` and `Sheet` have a solid ground in themes with translucent cards.
- `InputGroup` draws one frame around its input. The input had a second one.
- The account in the top bar of Bloom and Brutal has no line above it.
- Each theme has its own charts: `charts` in `theme-preset.json` holds the marks, the axis, the grid,
  the readout, the curve, the highlighted value and a form for each question. A new app gives them to
  `ChartProvider`, and `netscript ui:theme --chart` changes one of them. An app that exists already
  draws its charts as before until it takes over `lib/theme.ts` and `routes/_app.tsx`.
- A label in a chart stands on the color of its card in every theme.
- Format every stylesheet of the registry. `deno fmt` in an application no longer changes a copied
  component, so the copy does not count as edited.
- Add component slots that a theme can place and draw:
  - `Badge`: `emphasis` (`subtle`, `strong`, `outline`) and `iconStart`.
  - `Button`: the variant `link` and the size `xs`.
  - `Input`: `iconStart` and `iconEnd`. Only an input with an icon gets a wrapper.
  - `FormField`: `orientation`, `counter` and one element around the control. `FieldGroup` renders
    related fields as a native `fieldset` with a legend.
  - `InlineNotice`: the variant `neutral`, `actions`, `onClose` and `closeLabel`. `icon={false}` hides
    the icon.
  - `ToggleGroup`: `count` for each item. `Item`: `time`. `AlertDialog`: `summary`.
  - `Switch`: `textOn` and `textOff`, translated words for themes that write the state on the track.
- Draw every icon of the registry with `Icon`. They were text characters, so their shape depended on
  the font. This also adds the icons `arrow-down-right`, `arrow-up-right`, `circle-dot`, `rotate-cw`,
  `square` and `upload` to every icon set. An application that pins an older package version needs
  to raise it before it copies these components.
- Shorten a long link of `Breadcrumb` with an ellipsis. On a phone it ran into the next one.
- Mirror the previous and next arrows of `Calendar` and the chevrons of the sidebar in right-to-left
  pages, and move the thumb of `Switch` the right way.
- Keep the thumb of `Switch` visible in dark themes, and write primary-colored text in
  `ModelSelector`, `Spinner`, `CitationChip` and `PromptInput` with the text role.
- Read the colors of `Toast` from the roles of its tone. A notice toast had no visible icon or
  progress bar in themes with a pale secondary color.
- Read the icon colors of `InlineNotice` from the text roles of its tone. The icon for information
  was almost invisible in themes with a pale secondary color.
- Give every `Badge` and `InlineNotice` the border width of the theme. Only the `info` badge had it.
- Wrap the control of `FormField` in `.ns-field__control`. An application style that selects the
  control as a direct child of `.ns-field` needs `.ns-field__control >` instead.
- Give the messages of `FormField` the ids `<name>-description`, `<name>-error` and
  `<name>-counter`, for `aria-describedby` of the control.
- `generateBrandTheme` and `ui:theme` accept every opaque color that is written as a value: hex, a
  color name, `rgb()`, `hsl()`, `oklch()`. Buttons keep the exact color in light mode. Where a role
  needs more contrast, such as link text or the focus ring, the closest passing shade is used, and
  the result lists it in `adjustments`. Colors that were refused before now work.
- A translucent color is refused in every notation. `hsl(h, s, l, a)` was read as opaque before. A
  color outside sRGB becomes the closest sRGB color.
- Add `primaryDark` to `BrandThemeInput` and `--primary-dark` to `ui:theme` for a separate brand color
  in dark mode. Without it, dark mode uses the same color and lightens it only when it would be hard
  to see on the dark page.
- A brand color now also reaches `brand`, the marker, the switch knob, the solid accent hover, and
  the selected, tab and navigation tints of themes that draw them in their own brand hue. Chart,
  status and gray tokens keep the values of the theme.
- Add theme codes to `@netscript/fresh-ui/token-config`: `parseThemeCode` and `formatThemeCode` read
  and write one readable word for a theme and the settings that differ from it, for example
  `ns2_studio-cloud.primary-0f7a5a.icons-sharp`. `THEME_SETTINGS` lists the settings.
- `generateBrandTheme` without a setting returns the stylesheet of the theme, without the brand
  block. It threw an error before.
- Add the surface settings `gray`, `tint` and `ground` to `generateBrandTheme`, `ThemeSettings`,
  `THEME_SETTINGS` and `ui:theme` (`--gray`, `--tint`, `--ground`). `gray` sets the hue of every
  gray in a theme: surfaces, lines, text and shadows. It takes `neutral`, `slate`, `zinc`, `stone`,
  `sand`, `mauve`, `olive`, `mist`, `rose`, or `hue-0` to `hue-359`. `tint` (`low`, `medium`, `high`)
  sets how strong that hue is. `ground` (`white`, `soft`, `tinted`, `paper`, `deep`) sets how light
  the page and the cards are. Brand, status, chart and code colors stay. A text, line or chart color
  with too little contrast on the new surfaces moves to the nearest shade that passes, and
  `adjustments` lists it.
- Theme codes read settings in any order and write `primary`, `primary-dark`, `gray`, `tint`,
  `ground` and `icons` in that order, for example
  `ns2_studio-utility.primary-c2500a.gray-sand.tint-high.ground-tinted`. Export `THEME_GRAY_NAMES`,
  `THEME_TINT_LEVELS`, `THEME_GROUND_PRESETS`, `ThemeGrayName`, `ThemeTintLevel` and
  `ThemeGroundPreset` from `@netscript/fresh-ui/token-config` and `@netscript/fresh-ui/tokens`, and
  the check `isThemeGray` from `token-config`.
- Add `sidebar`, `topbar`, `scheme` and `errors` to `ThemeSettings`, `THEME_SETTINGS` and `ui:theme`
  (`--sidebar`, `--topbar`, `--scheme`, `--errors`). `sidebar` and `topbar` (`page`, `light`, `dark`,
  `brand`) set the colors of `SidebarShell` navigation and its top bar. `checkTokensCssContrast`
  measures these areas too. `scheme` (`device`, `light`, `dark`) sets the start mode. `errors`
  (`orange`, `crimson`, `magenta`) changes the color of errors and delete buttons. The new exports of
  `@netscript/fresh-ui/token-config` and `@netscript/fresh-ui/tokens` are `THEME_AREA_SURFACES`,
  `THEME_AREA_NAMES`, `THEME_INITIAL_SCHEMES`, `THEME_ERROR_PALETTES` and their types.
  `BrandThemeResult.similarErrors` lists the modes where brand and error colors may look alike.
  `suggestedErrors` names a candidate palette when one improves the result across both modes.
- Add `corners`, `card-corners`, `button-corners`, `field-corners`, `density`, `shadows`, `borders` and
  `lines` to `ThemeSettings`, `THEME_SETTINGS` and `ui:theme`. `corners` (`sharp`, `small`, `medium`,
  `large`, `round`) counts for every part, and the next three change one of them. `density` (`dense`,
  `compact`, `comfortable`, `chunky`, `airy`) sets heights and spaces. `shadows` (`none`, `menus`,
  `soft`, `float`, `deep`, `offset`, `block`), `borders` (`thin`, `medium`, `thick`) and `lines`
  (`quiet`, `clear`, `ink`) set the edges. The input `radius` is the earlier name of `corners`.
- Components draw their borders with `--ns-border-width` instead of `1px`, so a theme can set the
  width for all of them.
- Add the font settings `body`, `heading`, `label-font` and `number-font` to `ThemeSettings`,
  `THEME_SETTINGS` and `ui:theme` (`--body`, `--heading`, `--label-font`, `--number-font`), for
  example `ns2_studio-cloud.body-figtree.heading-newsreader`. The options of `generateBrandTheme` are
  `body`, `heading`, `labelFont` and `numberFont`. Each takes the id of a font in `FONT_CATALOG`,
  which lists 42 open fonts, and `body` only one of `TEXT_FONT_IDS`, which have a bold weight. A font that does not have a weight of the
  theme gets the closest one that it has. `BrandThemeResult.fontImports` lists the stylesheets to
  load. The new exports of `@netscript/fresh-ui/token-config` and `@netscript/fresh-ui/tokens` are
  `FONT_CATALOG`, `FONT_KINDS`, `THEME_FONT_IDS`, `TEXT_FONT_IDS`, `CatalogFont`, `FontKind`, `findCatalogFont`,
  `findCatalogFontByFamily`, `formatCatalogFontStack`, `closestFontWeight`,
  `loadedFontWeights` and `catalogFontImportUrl`.
- The bars and columns of `ChartBlock` have the role `primary-text` instead of `primary`. In some
  themes the button color was hard to see on a card, for example in Studio Signal.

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
