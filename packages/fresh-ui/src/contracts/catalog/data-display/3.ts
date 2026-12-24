import type { ComponentContract } from '../../component-contract.ts';

/** Owner-approved component specification data. */
export const data_display_3: readonly ComponentContract[] = [
  {
    'name': 'kbd',
    'specId': 'D7',
    'category': 'Data display',
    'priority': 'P1',
    'shipped': true,
    'props': {
      'size': {
        'kind': 'enum',
        'values': [
          'sm',
          'md',
        ],
      },
      'variant': {
        'kind': 'enum',
        'values': [
          'default',
          'inverse',
        ],
      },
      'children': {
        'kind': 'slot',
        'required': true,
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'label',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
    ],
    'attributes': {
      'data-size': {
        'values': [
          'sm',
          'md',
        ],
      },
      'data-variant': {
        'values': [
          'default',
          'inverse',
        ],
      },
    },
    'booleans': [],
    'slots': [],
    'apg': 'native kbd notation; no keyboard interaction',
    'keyboard': [],
    'tokenRoles': [
      'border/default',
      'font/mono',
      'radius/badge',
      'size/kbd',
      'surface/card',
      'text/inverse',
      'text/muted',
    ],
    'notes': [
      'Native kbd notation is noninteractive; Kbd.Group joins keys with decorative plus separators.',
    ],
  },
  {
    'name': 'code-block',
    'specId': 'D8',
    'category': 'Data display',
    'priority': 'P1',
    'shipped': true,
    'props': {
      'code': {
        'kind': 'text',
        'description':
          'Raw clipboard source; absent text derives from display rows excluding removals.',
      },
      'filename': {
        'kind': 'text',
      },
      'lang': {
        'kind': 'text',
      },
      'tabs': {
        'kind': 'collection',
      },
      'lines': {
        'kind': 'collection',
      },
      'variant': {
        'kind': 'enum',
        'values': [
          'single',
          'tabbed',
          'diff',
          'default',
          'destructive',
          'added',
          'removed',
          'highlighted',
        ],
        'description': 'Ledger modes plus published phase1 aliases.',
      },
      'tone': {
        'kind': 'enum',
        'values': [
          'default',
          'destructive',
        ],
      },
      'size': {
        'kind': 'enum',
        'values': [
          'md',
          'sm',
        ],
      },
      'header': {
        'kind': 'boolean',
        'values': ['none', 'title', 'tabs'],
        'default': true,
        'description':
          'Boolean chrome control with legacy none/title/tabs aliases; tabs without files falls back to title. Essential file tabs remain when chrome is hidden.',
      },
      'copy': {
        'kind': 'boolean',
        'default': true,
      },
      'lineNumbers': {
        'kind': 'boolean',
        'default': false,
      },
      'wrap': {
        'kind': 'boolean',
        'default': false,
        'description': 'Wraps long lines inside the block instead of scrolling.',
      },
      'footer': {
        'kind': 'boolean',
        'default': false,
      },
      'footerContent': {
        'kind': 'slot',
      },
      'scrollbar': {
        'kind': 'boolean',
        'default': true,
      },
      'value': {
        'kind': 'text',
      },
      'defaultValue': {
        'kind': 'text',
      },
      'onValueChange': {
        'kind': 'callback',
      },
      'state': {
        'kind': 'enum',
        'values': [
          'rest',
          'copied',
        ],
      },
      'onCopied': {
        'kind': 'callback',
      },
      'onCopyError': {
        'kind': 'callback',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'head',
        'when': 'header enabled',
      },
      {
        'name': 'name',
        'when': 'filename supplied outside tabbed mode',
      },
      {
        'name': 'lang',
        'when': 'header and lang supplied',
      },
      {
        'name': 'tabs',
        'when': 'tabbed mode',
      },
      {
        'name': 'tab',
        'when': 'tabbed mode',
      },
      {
        'name': 'copy',
        'when': 'header and copy enabled',
      },
      {
        'name': 'content',
      },
      {
        'name': 'line',
      },
      {
        'name': 'line-number',
        'when': 'lineNumbers enabled',
      },
      {
        'name': 'sign',
      },
      {
        'name': 'code',
      },
      {
        'name': 'syntax',
        'when': 'caller supplies Token content',
      },
      {
        'name': 'marker',
        'representation': 'pseudo',
        'when': 'highlighted row',
      },
      {
        'name': 'scrollbar',
        'representation': 'native',
        'when': 'overflow and scrollbar enabled',
      },
      {
        'name': 'thumb',
        'representation': 'native',
        'when': 'overflow and scrollbar enabled',
      },
      {
        'name': 'copy-tooltip',
        'representation': 'native',
        'when': 'browser shows the copy button title',
      },
      {
        'name': 'footer',
        'when': 'footer enabled',
      },
      {
        'name': 'added-count',
        'when': 'diff header enabled',
      },
      {
        'name': 'removed-count',
        'when': 'diff header enabled',
      },
      {
        'name': 'status',
      },
      {
        'name': 'focus-ring',
        'representation': 'pseudo',
        'when': 'native focus-visible',
      },
    ],
    'attributes': {
      'data-variant': {
        'values': [
          'single',
          'tabbed',
          'diff',
        ],
        'compatibilityValues': [
          'default',
          'destructive',
          'added',
          'removed',
          'highlighted',
        ],
      },
      'data-tone': {
        'values': [
          'default',
          'destructive',
        ],
      },
      'data-size': {
        'values': [
          'md',
          'sm',
        ],
      },
      'data-header': {
        'values': [
          'none',
          'title',
          'tabs',
        ],
      },
      'data-state': {
        'values': [
          'rest',
          'copied',
        ],
        'parts': [
          'root',
        ],
      },
      'data-scrollbar': {
        'values': [
          'true',
          'false',
        ],
      },
      'data-wrap': {
        'values': [
          'true',
        ],
      },
      'data-line-variant': {
        'values': [
          'default',
          'added',
          'removed',
          'highlighted',
        ],
        'parts': [
          'line',
        ],
      },
      'data-syntax': {
        'values': [
          'keyword',
          'function',
          'type',
          'string',
          'number',
          'comment',
          'punctuation',
        ],
        'parts': [
          'syntax',
        ],
      },
    },
    'booleans': [
      'header',
      'copy',
      'lineNumbers',
      'wrap',
      'footer',
      'scrollbar',
    ],
    'slots': [
      {
        'name': 'footerContent',
        'part': 'footer',
      },
      {
        'name': 'lines',
        'part': 'line',
      },
    ],
    'apg': 'Tabs APG with native buttons, code and horizontal overflow regions',
    'keyboard': [
      {
        'key': 'Tab/Shift+Tab',
        'action': 'Move between native tabs, copy control and code scroll region',
      },
      {
        'key': 'Enter/Space',
        'action': 'Activate the focused tab or copy button',
      },
      {
        'key': 'ArrowLeft/ArrowRight',
        'action':
          'Navigate horizontal file tabs, respecting direction; code scroll regions retain native arrows',
      },
      {
        'key': 'Home/End',
        'action': 'Select first/last file tab',
      },
    ],
    'tokenRoles': [
      'border/subtle',
      'destructive/border',
      'destructive/subtle',
      'destructive/text',
      'marker/default',
      'radius/card',
      'space/stack/gap',
      'success/subtle',
      'success/text',
      'surface/selected',
      'surface/surface',
      'text/fg',
      'text/muted',
      'code/bg',
      'code/syntax/*',
      'scrollbar/thumb',
      'font/mono',
      'type/code/*',
    ],
    'notes': [
      'Ledger modes single/tabbed/diff and tone replace the old design-only vocabulary; published default/destructive/added/removed/highlighted aliases remain supported.',
      'Legacy header none/title/tabs aliases remain; header=tabs without files renders a title header. Header=false removes file chrome/copy but never removes essential tab controls.',
      'Native horizontal scrollbar/thumb and native copy title tooltip are platform internals, not fabricated layout parts.',
      'Recognized languages use escaped highlight.js common output with whole-source multiline scopes; unknown languages remain escaped text. Explicit Token/row content takes precedence and is never interpreted as highlighter HTML.',
      'Syntax roles apply directly on code/bg. Tinted diff/highlight rows retain each syntax hue with a contextual 80% syntax/20% text foreground mix; no shared token value changes.',
      'Clipboard result callbacks are separate from native onCopy. Actual status ignores stale file/text requests; controlled state may render a chosen visual snapshot.',
    ],
  },
];
