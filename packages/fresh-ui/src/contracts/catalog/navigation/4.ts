import type { ComponentContract } from '../../component-contract.ts';

/** Owner-approved component specification data. */
export const navigation_4: readonly ComponentContract[] = [
  {
    'name': 'sidebar-toggle',
    'specId': 'N10',
    'category': 'Navigation',
    'priority': 'P2',
    'shipped': true,
    'props': {
      'class': {
        'kind': 'text',
      },
      'sidebarSelector': {
        'kind': 'text',
        'default': '[data-sidebar]',
      },
      'backdropSelector': {
        'kind': 'text',
        'default': '[data-sidebar-backdrop]',
      },
      'openLabel': {
        'kind': 'text',
        'default': 'Open sidebar',
      },
      'closeLabel': {
        'kind': 'text',
        'default': 'Close sidebar',
      },
      'openIcon': {
        'kind': 'slot',
      },
      'closeIcon': {
        'kind': 'slot',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
    ],
    'attributes': {
      'data-open': {
        'values': [
          'false',
          'true',
        ],
      },
      'data-state': {
        'values': [
          'rest',
        ],
        'default': 'rest',
      },
      'data-variant': {
        'values': [
          'ghost',
        ],
        'default': 'ghost',
      },
      'data-size': {
        'values': [
          'sm',
        ],
        'default': 'sm',
      },
      'data-icon': {
        'values': [
          'true',
        ],
        'default': 'true',
      },
    },
    'booleans': [],
    'slots': [],
    'apg': 'https://www.w3.org/WAI/ARIA/apg/patterns/button/',
    'keyboard': [
      {
        'key': 'Enter',
        'action': 'Activate',
      },
      {
        'key': 'Space',
        'action': 'Activate button; links use native Enter',
      },
    ],
    'tokenRoles': [
      'surface/card',
      'text/fg',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
      'Audited baseline: open is derived native state, never an accepted prop. Default selectors connect to the nearest shell; explicit overrides retain standalone behavior. aria-controls is absent until the owned target is connected; controlled refusal does not flip aria-expanded.',
    ],
  },
  {
    'name': 'link-preview',
    'specId': 'registry:link-preview',
    'category': 'Navigation',
    'priority': 'P2',
    'shipped': true,
    'props': {
      'read': {
        'kind': 'callback',
        'description':
          'Reads what a preview shows from the loaded page and the link. Without a result, the link has no preview.',
      },
    },
    'parts': [
      {
        'name': 'root',
        'representation': 'context',
      },
      {
        'name': 'content',
        'when': 'after the first contact with a marked link',
      },
    ],
    'attributes': {
      'data-state': {
        'values': [
          'closed',
          'open',
        ],
        'default': 'closed',
        'parts': [
          'content',
        ],
      },
    },
    'booleans': [],
    'slots': [],
    'apg': 'native links, each with its preview as the description',
    'keyboard': [
      {
        'key': 'Tab',
        'action': 'Moves to the next link and opens its preview',
      },
      {
        'key': 'Enter',
        'action': 'Opens the page',
      },
      {
        'key': 'Escape',
        'action': 'Closes the preview. The focus stays on the link',
      },
    ],
    'tokenRoles': [
      'border/default',
      'code/syntax/*',
      'font/mono',
      'radius/card',
      'surface/raised',
      'text/fg',
      'text/muted',
    ],
    'notes': [
      'One element serves all pages of a layout. It renders nothing itself, and the browser adds one card for all links.',
      'data-link-preview on an element of the page marks the links in its text, and data-link-preview=false takes the mark away.',
      'The card shows the text of the loaded page as text and never as markup.',
    ],
  },
];
