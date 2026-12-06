import type { ComponentContract } from '../../component-contract.ts';

/** Owner-approved component specification data. */
export const desktop_2: readonly ComponentContract[] = [
  {
    'name': 'desktop-notification',
    'specId': 'K4',
    'category': 'Desktop',
    'priority': 'P2',
    'shipped': true,
    'props': {
      'state': {
        'kind': 'enum',
        'values': [
          'rest',
          'disabled',
        ],
      },
      'action': {
        'kind': 'boolean',
        'default': true,
        'description': 'Render the request action; a preview without it is read-only.',
      },
      'actionLabel': {
        'kind': 'text',
        'description': 'Request action label; defaults to Notify me.',
      },
      'notification': {
        'kind': 'collection',
        'description': 'Title, body, icon and native options passed unchanged to onRequest.',
        'required': true,
      },
      'disabled': {
        'kind': 'boolean',
        'description': 'Disables the request action when notifications are unavailable.',
      },
      'onRequest': {
        'kind': 'callback',
        'description': 'Receives the notification after an explicit activation only.',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'icon',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'copy',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'title',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'body',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'action',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
    ],
    'attributes': {
      'data-state': {
        'values': [
          'rest',
          'disabled',
        ],
        'description':
          'Transient hover, focus and pressed behavior also uses native CSS pseudo-classes. Utility retains these existing runtime values on the listed parts; canonical Figma values remain unchanged.',
        'compatibilityValues': [
          'ready',
        ],
        'parts': [
          'root',
        ],
      },
    },
    'booleans': [
      'action',
    ],
    'slots': [],
    'apg': 'native buttons and links',
    'keyboard': [
      {
        'key': 'Tab/Shift+Tab',
        'action': 'Move between native controls',
      },
      {
        'key': 'Enter/Space',
        'action': 'Activate focused button; links use Enter',
      },
    ],
    'tokenRoles': [
      'space/stack/gap',
      'text/muted',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
      'Compatibility values describe already-shipped headless or Utility state hooks. They are separate from the settled canonical design vocabulary and must be retained by styles serving these public APIs.',
    ],
  },
  {
    'name': 'update-prompt',
    'specId': 'K5',
    'category': 'Desktop',
    'priority': 'P2',
    'shipped': true,
    'props': {
      'state': {
        'kind': 'enum',
        'values': [
          'automatic',
          'manual',
        ],
        'description': 'Derived from the ready event applyMode; there is no separate state input.',
      },
      'event': {
        'kind': 'collection',
        'description':
          'Ready event from the SDK auto-update module; automatic and manual branches are exhaustive.',
        'required': true,
      },
      'onRestart': {
        'kind': 'callback',
        'description':
          'Optional automatic-branch restart port; the manual branch links to the installer instead.',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'copy',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'title',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'description',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'action',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
    ],
    'attributes': {
      'data-state': {
        'values': [
          'automatic',
          'manual',
        ],
        'description':
          'Transient hover, focus and pressed behavior also uses native CSS pseudo-classes.',
      },
    },
    'booleans': [],
    'slots': [],
    'apg': 'native buttons and links',
    'keyboard': [
      {
        'key': 'Tab/Shift+Tab',
        'action': 'Move between native controls',
      },
      {
        'key': 'Enter/Space',
        'action': 'Activate focused button; links use Enter',
      },
    ],
    'tokenRoles': [
      'border/default',
      'info/border',
      'radius/card',
      'space/stack/gap',
      'surface/card',
      'text/muted',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
    ],
  },
  {
    'name': 'desktop-only',
    'specId': 'K6',
    'category': 'Desktop',
    'priority': 'P2',
    'shipped': true,
    'props': {
      'children': {
        'kind': 'slot',
        'description': 'Mounted only after the desktop binding is detected in the webview.',
      },
      'fallback': {
        'kind': 'slot',
        'description': 'Browser output before or without the binding; defaults to nothing.',
      },
      'bindingName': {
        'kind': 'text',
        'description': 'Binding to detect; defaults to the merged NetScript desktop RPC binding.',
      },
    },
    'parts': [
      {
        'name': 'root',
        'representation': 'context',
      },
    ],
    'attributes': {},
    'booleans': [],
    'slots': [
      {
        'name': 'children',
        'part': 'root',
      },
    ],
    'apg': 'noninteractive presentation',
    'keyboard': [],
    'tokenRoles': [
      'surface/card',
      'text/fg',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
      'Nonvisual conditional wrapper.',
      'Server and first client render always emit the fallback, so hydration never mismatches.',
    ],
  },
];
