import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { buildRegistryCss } from '../../css.ts';
import { buildTheme, listThemeDocuments } from '../../theme.ts';
import { PAYLOAD_BUDGETS } from '../../../../tools/docs-site/fresh-ui/payload-budgets.ts';
import { selectCss } from '../../src/registry/select-css.ts';
import { tokenPreset } from '../../src/tokens/domain/token-presets.ts';

Deno.test('a preset keeps live states in both schemes and only requested parts', async () => {
  const css = buildRegistryCss({
    theme: buildTheme('studio-utility', { corners: 'sharp', buttons: 'lip', paging: 'boxes' }),
    components: [
      'card',
      'alert',
      'button',
      'sidebar-shell',
      'sheet',
      'tabs',
      'command-palette',
      'code-block',
      'file-tree',
      'key-value-editor',
    ],
    parts: { card: [], alert: ['title', 'description', 'body'] },
    readers: ['--ns-icon-stroke-width', '--ns-chart-1'],
  });
  for (
    const expected of [
      ":not([data-scheme='dark'])",
      "[data-scheme='dark']",
      '[aria-invalid=true]',
      "[aria-current='page']",
      "[aria-selected='true']",
      "[data-state='open']",
      ':hover',
      ':focus-visible',
      '.ns-alert__description',
      '.ns-card{',
      '--ns-chart-1:',
      '--ns-icon-stroke-width:',
      "[data-form-buttons='lip']",
      '--ns-code-syntax-keyword:',
      '--ns-radius-control: 0px',
    ]
  ) assertStringIncludes(css, expected);
  for (
    const excluded of [
      'ns-card__',
      '.ns-panel',
      '.ns-inline-notice',
      '.ns-alert__close',
      '.ns-alert__actions',
      'data-form-paging',
      'ns-pagination',
      '.ns-table',
      'ns-hero',
      "data-theme='pixel'",
      "data-theme='liquid'",
      "data-flavor='playful'",
      '--ns-chart-2:',
    ]
  ) assert(!css.includes(excluded), excluded);
  const bytes = new TextEncoder().encode(css);
  const compressed = await new Response(
    new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')),
  ).arrayBuffer();
  assert(bytes.length < PAYLOAD_BUDGETS.componentCss.raw / 2);
  assert(compressed.byteLength < PAYLOAD_BUDGETS.componentCss.gzip / 2);
});

Deno.test('selection walks fallback dependencies across schemes and skips unread cycles', () => {
  const options = { theme: 'studio-cloud', components: ['card'], readers: ['--ns-external'] };
  const css = selectCss(tokenPreset(options.theme), options, new Set(options.components), [{
    name: 'card',
    css: `
      :root { --ns-external:var(--ns-a,var(--ns-b)); --ns-a:var(--ns-c); --ns-b:2; --ns-c:3; --ns-unused:var(--ns-cycle); --ns-cycle:var(--ns-unused); }
      [data-theme='studio'][data-flavor='cloud'][data-scheme='dark'] {--ns-c:4;}
      :root:where([data-theme='studio'][data-flavor='utility']) { .ns-card { color:red; } }
      @media (hover:hover) { .ns-card:hover { --ns-hover:var(--ns-b); color:var(--ns-hover); } }
    `,
  }]);
  for (const declaration of ['--ns-b:2', '--ns-c:3', '--ns-c:4', '--ns-hover:var(--ns-b)']) {
    assertStringIncludes(css, declaration);
  }
  assert(!/unused|cycle|utility/.test(css));
});

Deno.test('every shipped style resolves with its own registry overlays', () => {
  for (const { theme } of listThemeDocuments()) {
    const css = buildRegistryCss({ theme, components: ['button', 'card', 'alert', 'tabs'] });
    assertStringIncludes(css, '.ns-btn');
    assertStringIncludes(css, '--ns-fg:');
    if (theme !== 'studio-utility') assert(!css.includes("data-flavor='utility'"), theme);
    if (!theme.startsWith('studio-')) assert(!css.includes("data-theme='studio'"), theme);
    if (theme === 'fluent') assertStringIncludes(css, '--ns-fluent-');
    assert(!css.includes('.ns-dashboard__sidebar'), theme);
  }
  assertThrows(() => buildRegistryCss({ theme: 'studio-utility', components: ['unknown'] }));
  assertEquals(
    buildRegistryCss({ theme: 'studio-utility', components: ['card', 'card', 'theme-previews'] }),
    buildRegistryCss({ theme: 'studio-utility', components: ['card'] }),
  );
});

Deno.test('each floating part brings its own surface and leaves out the others', () => {
  const parts = ['popover', 'link-preview', 'hover-card', 'menubar', 'context-menu'];
  for (const theme of ['studio-utility', 'studio-cloud', 'glass', 'terminal', 'bloom', 'tactile']) {
    for (const part of parts) {
      const css = buildRegistryCss({ theme, components: [part] });
      // A menu can open another one, and that is a popover.
      const own = part === 'menubar' || part === 'context-menu' ? [part, 'popover'] : [part];
      assertEquals(css.includes('.ns-menu-items'), own.length > 1, `${theme} ${part} rows`);
      for (const other of parts) {
        const name = `${theme} ${part} ${other}`;
        assertEquals(css.includes(`[data-scope='${other}']`), own.includes(other), name);
      }
    }
  }
});

Deno.test('shared forms, control sheets and nested alternatives keep only their owners', () => {
  const theme = buildTheme('studio-utility', {
    dialogs: 'frame',
    messages: 'card',
    focus: 'offset',
    fields: 'sunk',
    tabs: 'cells',
  });
  const css = buildRegistryCss({
    theme,
    components: ['dialog', 'tabs', 'input', 'alert'],
    parts: { alert: ['body', 'title'] },
  });
  for (
    const selector of [
      "dialog:modal[data-scope='dialog']",
      "[data-scope='dialog'][data-part='content']",
      '.ns-input-frame',
      '.ns-alert__title',
      ':focus-visible',
      "[data-form-tabs='cells']",
    ]
  ) assertStringIncludes(css, selector);
  for (
    const other of [
      '.ns-select',
      '.ns-textarea',
      '.ns-switch',
      '.ns-checkbox',
      '.ns-toggle-group',
      '.ns-toast',
      '.ns-notification-item',
      '.ns-inline-notice',
      '.ns-alert-dialog',
      '.ns-desktop-dialog',
      '.ns-sheet',
      'ns-sheet-enter',
      "data-scope='popover'",
      "data-scope='sheet'",
      '.ns-alert__icon',
      '.ns-alert__description',
      "[data-scope='alert'][data-part='description']",
    ]
  ) assert(!css.includes(other), other);
  const sheet = buildRegistryCss({ theme, components: ['sheet'] });
  assertStringIncludes(sheet, '@keyframes ns-sheet-enter-bottom');
  assertStringIncludes(sheet, "dialog:modal[data-scope='sheet']");
  assert(!sheet.includes("data-scope='dialog'"));
  const pagination = buildRegistryCss({ theme, components: ['pagination'] });
  assertStringIncludes(pagination, '.ns-cluster');
  assert(!pagination.includes('.ns-thread'));
});
