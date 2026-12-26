/**
 * Published component CSS and initial builder assets have independent byte ceilings.
 *
 * CSS growth policy:
 *
 * - `componentCss` is the single global ceiling for every shipped non-theme registry stylesheet,
 *   measured as one joined stylesheet. Theme preset CSS ships in `@netscript/fresh-ui-themes` and
 *   is not part of it.
 * - `blocksCss` counts the stylesheets of every {@linkcode BLOCK_CSS_ITEM_TYPE} item.
 *   These stylesheets also count toward the global budget.
 * - Budgets never rise silently. Raise one only in the change that adds the components needing
 *   it: measure the new raw and gzip totals, round them up to at least the next 1,000 raw and
 *   100 gzip bytes, and name the added items in a comment at the constant.
 */
export const PAYLOAD_BUDGETS = {
  // Gap components from #2488 (owner decision 2026-11-01) + #2669 (secret-field, key-value-editor, chips-input)
  // + externalized A2UI/MCP Apps sheets (tool-approval-card, flow-diagram, a2ui-surface, mcp-app-frame).
  // + #2629 spinner box-sizing, icon-token spinner box in buttons and forced-colors track/arc, and
  //   #2612 semantic sidebar nav list: measured 323,536 -> 324,140 raw (+604), 41,973 -> 42,114 gzip
  //   (+141); gzip raised 42,100 -> 42,200, raw unchanged.
  // + #2629 shared default-Icon/spinner slot per button size and busy-button pointer input, and
  //   #2612 pre-hydration hidden mobile drawer: measured 324,140 -> 324,774 raw (+634),
  //   42,114 -> 42,327 gzip (+213); gzip raised 42,200 -> 42,400 (the next 100 gzip bytes, as the
  //   growth policy requires), raw unchanged.
  // + #2584 Layout/AI/Docs identities (scroll-area, aspect-ratio, resizable, marker, trace,
  //   attachment, message-scroller, questionnaire, file-path-chip, attribute-chip, file-tree,
  //   figure, toc, anchor-nav, ruled-grid, hero), the StatsGrid/DataTable and Desktop audits
  //   (window-chrome, tray-menu, desktop-dialog surface, notification, update prompt) and the
  //   SidebarShell docs/chat layouts, nested navigation groups and floating/inset variants
  //   (layouts): measured 324,774 -> 383,349 raw (+58,575), 42,327 -> 51,449 gzip (+9,122);
  //   raised to the next 1,000 raw and 100 gzip bytes.
  // + #2890 notification-styles (inbox, preferences, snooze, toast and browser devices)
  // measured 383,417 -> 393,328 raw and 51,481 -> 53,507 gzip.
  // + #3070 component slots: badge emphasis and icon, link and extra-small button, icons in inputs,
  //   horizontal field, field group and counter, notice actions and close, toggle group count, item
  //   time and dialog summary: measured 388,006 -> 392,150 raw and 53,528 -> 54,714 gzip.
  // + #3070 drawn icons, toast tones, dark switch thumb and right-to-left arrows: measured
  //   392,196 -> 392,164 raw and 54,739 -> 54,922 gzip; gzip raised 54,800 -> 55,000.
  // + #3070 application part (action-bar), figure change and tone (stats-grid), search
  //   end control, navigation in the top bar and search slot (layouts): measured
  //   392,164 -> 398,826 raw and 54,922 -> 56,068 gzip.
  // + #3070 every registry stylesheet formatted, so one-line rules take several lines: measured
  //   398,826 -> 404,936 raw. The theme selectors in :where() add 194 bytes; raw raised to 406,000.
  // + #3070 stacked rows of the table inside its container, value and track of the slider, stepper
  //   titles below the marks, calendar that fills its box, figures that fit their tile, a sidebar
  //   that keeps the place of its mark, the current page in the colors of the theme and a floating
  //   top bar: measured 404,936 -> 413,598 raw and 57,506 gzip.
  // + #3070 shop parts (product-card, price, quantity, facts), the filters above a list with their
  //   sheet on a phone (filter-form), and page numbers in one row, aligned labels of the table and
  //   smaller page margins on a phone, hover and press of plain buttons (button): measured
  //   413,598 -> 426,544 raw and 57,506 -> 60,096 gzip.
  // + #3070 cards, tables and tabs that take their shape from the roles of the theme, with the
  //   states of a row, lines between columns and forced colors (card, data-table,
  //   responsive-table, toggle-group), and tabs in every theme (layouts): measured
  //   426,544 -> 441,256 raw and 60,096 -> 63,999 gzip.
  // #3088 moves charts out of the registry. The remaining CSS measures 425,026 raw / 61,767 gzip.
  // + #3075 finance parts: short secret with its first and last characters (secret-field), wrapped
  //   code (code-block), a closer row for a phone (responsive-table), the arrow and the quiet hint
  //   of a select (form-control-styles), and a centered dialog on a solid ground (alert-dialog):
  //   measured 425,026 -> 427,569 raw and 61,767 -> 62,185 gzip.
  // + #3075 the ground that a chart paints behind its labels, with the page in themes with
  //   see-through cards (card): measured 427,569 -> 427,915 raw and 62,185 -> 62,242 gzip.
  // + #3280 previews of links (link-preview), and the ground, line and shadow of a floating card
  //   in the themes without a style of their own (floating): measured 427,915 -> 442,105 raw and
  //   62,242 -> 65,055 gzip.
  // + #3324 hover card, menu and popover in the look of each theme: one surface for all of them
  //   (floating), and the rows, titles and pictures inside in the 17 themes without a style of
  //   their own (menu-items, hover-card), the distance of a menu to its bar (menubar), and a red
  //   that is readable on the marked row of NS One: measured 442,105 -> 461,927 raw and
  //   65,055 -> 68,848 gzip.
  // + #3328 a submenu below its row: the three parts of the menu, the darker first level, the space
  //   and the motion of each theme, and the place of a submenu beside its menu (menu-items):
  //   measured 461,927 -> 472,510 raw and 68,848 -> 71,256 gzip.
  // + #3333 a long press on the iPhone marks no text and shows no callout (context-menu): measured
  //   472,630 -> 472,733 raw and 71,293 -> 71,326 gzip.
  componentCss: { raw: 473_000, gzip: 71_400 },
  // #2412. The 120 optional forms load on demand. An app copies only the selected sheets.
  // + #3324 the marked row of a menu keeps readable colors in every form: 114,257 raw.
  // + #3328 the menu forms mark the row of an open submenu, and no row after a tap. A checked row
  //   is weaker than the chosen one, and a row has one arrow: measured 114,257 -> 116,981 raw and
  //   10,131 gzip.
  formsCss: { raw: 117_000, gzip: 10_200 },
  // The 11 registry:block items (9 own a stylesheet): 24,445 raw / 3,919 gzip when the budget was set.
  // + #2584 StatsGrid KPI tokens and DataTable/DataGrid audit (stats-grid, data-table): measured
  //   24,445 -> 35,757 raw (+11,312), 3,919 -> 5,949 gzip (+2,030); raised to the next 1,000 raw
  //   and 100 gzip bytes.
  // + #3070 figure change and tone (stats-grid): measured 36,505 raw / 6,120 gzip.
  // + #3070 formatted stylesheets and figures that fit their tile (stats-grid): measured
  //   38,004 raw / 6,653 gzip.
  // + #3070 filters above a list with their sheet on a phone (filter-form) and page numbers in one
  //   row (pagination): measured 43,009 raw / 7,640 gzip.
  // + #3070 rows, lines and states of the data table from the roles of the theme (data-table):
  //   measured 43,009 -> 50,343 raw and 7,640 -> 8,977 gzip.
  // + #3075 the closer row for a phone (responsive-table): measured 50,343 -> 51,934 raw and
  //   8,977 -> 9,112 gzip.
  blocksCss: { raw: 52_000, gzip: 9_200 },
  // + #2584 preview loader entries for the 17 added identities (scroll-area, aspect-ratio,
  //   resizable, marker, trace, attachment, message-scroller, questionnaire, file-path-chip,
  //   attribute-chip, file-tree, figure, toc, anchor-nav, ruled-grid, hero, direction; +292 gzip)
  //   and the audited stats-grid and data-table parts in the workspace preview: measured 38,506
  //   gzip (105,441 raw, within the raw ceiling); gzip raised to the next 100 bytes.
  // + #2584 the docs search palette script now loads on first use (the shell keeps the trigger,
  //   shortcuts and dialog lifecycle) and Direction no longer pulls cloneElement into the shared
  //   Preact chunk: browser-measured initial /create JavaScript 100,236 raw / 36,567 gzip after the
  //   two-pane builder merge (39,098 gzip before); ceilings unchanged.
  // + #3070 six icons in the default set, the navigation and search slots of the sidebar and the
  //   figure change on the overview screen: browser-measured 39,080 gzip together with the theme
  //   code; raised to 39,200.
  // + The first screen is HTML from the site build. Preact, the icon sets and the components of the
  //   screen moved from the first load to `previewJavaScript`, so this ceiling went down from
  //   120,000 raw / 38,600 gzip.
  // + The builder has setting groups, search, undo, locks, shuffle and three kinds of command:
  //   browser-measured 32,885 raw / 12,856 gzip, of which the docs shell is 9,360 / 2,810.
  // + Rows for gray, tint and page, with a slider for a gray of its own and locks for each of them:
  //   browser-measured 36,233 raw / 14,371 gzip.
  // + Rows for a font pair and four fonts. The names in their own fonts are a stylesheet that loads
  //   when the group opens: browser-measured 38,473 raw / 15,202 gzip.
  // + The corrections of its review: browser-measured 38,676 raw / 15,316 gzip.
  // + The page is one app: Preact, which was a part of `previewJavaScript`, draws the front, the
  //   command and the notices. The docs shell, 9,360 raw / 2,810 gzip, is no longer on the page.
  //   After the first screen, the marks on the app and the circle of the next look load too:
  //   80,233 raw / 36,311 gzip.
  // + The corrections of its review: files that failed load again, a press waits for the editor of
  //   the app, and the focus comes back from there: 81,994 raw / 37,043 gzip.
  // + #3075 the app takes the charts of each theme, also in the samples of the choices:
  //   82,113 raw / 37,115 gzip.
  // + The link that did not load stays behind a later message, and a message has the text that
  //   the browser does not copy, and comes into sight: 82,491 raw / 37,266 gzip.
  // + The command fades only while a part of it is out of sight, the front says the name of a pair
  //   with one font once, and the open window takes a new place after a change of its tab or of the
  //   height of the app: 82,580 raw / 37,300 gzip.
  // + The parts of the first builder are gone: 82,363 raw / 37,215 gzip.
  // + The next look is there before the press, and the front and the app show it together:
  //   85,572 raw / 38,521 gzip.
  builderJavaScript: { raw: 86_000, gzip: 38_600 },
  // What only this page has: its stylesheet with the colors and controls of the landing page, the
  // letters of the font names in the front, the marks on the app, and the names of the tokens that
  // move to their next value: 62,499 raw / 21,870 gzip. Of the docs it loads only the font sheet.
  // + #3280 the colors of code in the link preview also move from theme to theme: 62,702 raw /
  //   21,911 gzip.
  builderStyles: { raw: 63_000, gzip: 22_000 },
  // Loads at the first use of the preview: Preact, the icon sets and the default screen.
  // + #3070 the four weekly trends use @netscript/charts/trend on first interaction with Overview.
  //   Measured 106,097 raw / 39,826 gzip. The builder loads no chart code on first paint.
  // + #3088 OverTime, Ranking and ChartProvider on first interaction, 158,140 raw / 62,702 gzip.
  // + The charts of the analytics screen are in chunks of their own, so the shared chart code is in
  //   more files: 157,417 raw / 62,891 gzip.
  // + Preact is in `builderJavaScript`: 142,639 raw / 56,767 gzip.
  // + ChartScope stands in the file of ChartProvider. The samples of the chart forms use it, and
  //   write no second script element of their settings: 143,054 raw / 56,890 gzip.
  // + #3075 the charts of the preview take the settings and forms of each theme, and parts keep their
  //   own colors: 144,306 raw / 57,419 gzip. The overview has the weeks of each category.
  previewJavaScript: { raw: 145_000, gzip: 57_500 },
  // Loads when the page is quiet, so that the first change does not wait: the theme function, the
  // codec, Shuffle, the forms and `previewJavaScript`. The files of a theme or two come on top.
  // Nothing of it loads ahead for a visitor who saves data: 426,891 raw / 143,255 gzip.
  // + #3324 the menu forms in `forms.css`: 427,128 raw / 143,281 gzip. Only the raw
  //   ceiling went up.
  // + #3328 the menu forms in `forms.css`: 429,401 raw / 143,415 gzip.
  builderAhead: { raw: 430_000, gzip: 143_500 },
  // HTML of the first screen: 22,386 raw / 3,417 gzip when the budget was set.
  // + The overview of the shared shop has a full navigation, order figures and a table; its 43 icons
  //   are 25,816 of 62,547 raw bytes: 5,507 gzip. Only the raw ceiling went up, from 40,000.
  // + #3070 four weekly trends and five recent orders, 61,017 raw / 6,111 gzip.
  // + #3070 four bar trends in the StatsGrid blockbars slots, 63,246 raw / 6,322 gzip.
  // + #3088 Weekly revenue and category ranking, including the accessible table, 63,030 raw / 6,892 gzip.
  // + The entry of the analytics screen in the navigation, 63,975 raw / 6,918 gzip.
  finishedScreen: { raw: 64_000, gzip: 7_000 },
  // What the app in the frame needs to show a theme, with its charts: 5,811 raw / 805 gzip.
  builderPresets: { raw: 6_000, gzip: 900 },
  // Each of these loads when somebody opens it: scripts, styles and data together.
  // The window in the app with real components for its choices: 106,379 raw / 40,086 gzip.
  // + The window goes along when the app gets narrow, wide or low: 106,689 raw / 40,241 gzip.
  // + It chooses its side again when the app has another width: 106,729 raw / 40,262 gzip.
  // + #3325 a menu opens at its button, not in the corner of the page: 106,877 raw / 40,329 gzip.
  // + #3328 the menus bring their code for a submenu below its row: 112,528 raw / 42,638 gzip.
  builderEditor: { raw: 113_000, gzip: 42_700 },
  // The list of settings with its pictures and the search. The stylesheets count as the site build
  // minifies them: 46,363 raw / 15,158 gzip.
  builderList: { raw: 47_000, gzip: 15_200 },
  // The wall of themes. Its pictures load as they come into sight: 5,268 raw / 2,384 gzip.
  // + An empty field says what to enter: 5,308 raw / 2,399 gzip.
  builderWall: { raw: 6_000, gzip: 2_500 },
} as const;

/** The steps in which the theme builder and the app of its preview load. */
export type BuilderPayload = Exclude<
  keyof typeof PAYLOAD_BUDGETS,
  'componentCss' | 'formsCss' | 'blocksCss'
>;

/** Registry item type whose stylesheets count toward the `blocksCss` budget. */
export const BLOCK_CSS_ITEM_TYPE = 'registry:block';

/** Measure wire-equivalent gzip per asset, so separate responses cannot share a dictionary. */
export async function payloadBytes(
  assets: readonly Uint8Array<ArrayBuffer>[],
): Promise<{ raw: number; gzip: number }> {
  const sizes = await Promise.all(assets.map(async (bytes) => ({
    raw: bytes.byteLength,
    gzip: (await new Response(
      new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer()).byteLength,
  })));
  return sizes.reduce((sum, size) => ({ raw: sum.raw + size.raw, gzip: sum.gzip + size.gzip }), {
    raw: 0,
    gzip: 0,
  });
}

/** Fail on either raw or gzip growth; callers must supply the complete initial request set. */
export function assertPayloadBudget(
  label: string,
  bytes: { raw: number; gzip: number },
  budget: { raw: number; gzip: number },
): void {
  for (const kind of ['raw', 'gzip'] as const) {
    if (bytes[kind] > budget[kind]) {
      throw new Error(`${label} ${kind} payload ${bytes[kind]} exceeds ${budget[kind]} bytes`);
    }
  }
}
