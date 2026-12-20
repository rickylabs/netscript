import type { ComponentContract } from '../../component-contract.ts';

/** Owner-approved component specification data. */
export const navigation_1: readonly ComponentContract[] = [
  {
    'name': 'breadcrumb',
    'specId': 'N1',
    'category': 'Navigation',
    'priority': 'P0',
    'shipped': true,
    'props': {
      'type': {
        'kind': 'enum',
        'values': [
          'link',
          'current',
          'ellipsis',
        ],
      },
      'state': {
        'kind': 'enum',
        'values': [
          'rest',
          'hover',
          'focus',
        ],
      },
      'items': {
        'kind': 'collection',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'item',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'link',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'current',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'separator',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'focus-ring',
        'representation': 'pseudo',
        'when': 'matching CSS interaction or variant',
      },
      {
        'name': 'list',
        'when': 'corresponding shipped Utility section is supplied',
      },
    ],
    'attributes': {
      'data-type': {
        'values': [
          'link',
          'current',
          'ellipsis',
        ],
      },
      'data-state': {
        'values': [
          'rest',
          'hover',
          'focus',
        ],
        'description':
          'Transient hover, focus and pressed behavior also uses native CSS pseudo-classes.',
      },
    },
    'booleans': [],
    'slots': [],
    'apg': 'https://www.w3.org/WAI/ARIA/apg/patterns/breadcrumb/',
    'keyboard': [
      {
        'key': 'Tab',
        'action': 'Focus links',
      },
      {
        'key': 'Enter',
        'action': 'Follow link',
      },
    ],
    'tokenRoles': [
      'text/fg',
      'text/muted',
      'type/strong/style',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
      'Utility structural helper parts remain distinct from the single component root.',
    ],
  },
  {
    'name': 'pagination',
    'specId': 'N2',
    'category': 'Navigation',
    'priority': 'P0',
    'shipped': true,
    'props': {
      'variant': {
        'kind': 'enum',
        'values': [
          'numbered',
          'pager',
        ],
        'default': 'numbered',
      },
      'type': {
        'kind': 'enum',
        'values': [
          'page',
          'previous',
          'next',
        ],
        'description': 'Link type; decorative Ellipsis is a separate namespace member.',
      },
      'state': {
        'kind': 'enum',
        'values': [
          'rest',
          'hover',
          'focus',
          'current',
          'disabled',
        ],
        'description':
          'Link/tile snapshot; current/disabled also set native navigation semantics. Transient hover/focus use CSS.',
      },
      'children': {
        'kind': 'slot',
      },
      'href': {
        'kind': 'text',
        'description': 'Required on enabled Link/Previous/Next destinations.',
      },
      'current': {
        'kind': 'boolean',
        'description': 'Link/tile only; emits aria-current=page.',
      },
      'disabled': {
        'kind': 'boolean',
        'description': 'Link/tile only; removes href and tab stop, blocks click callbacks.',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'meta',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'actions',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'previous',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'next',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'direction',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'title',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'focus-ring',
        'representation': 'pseudo',
        'when': 'matching CSS interaction or variant',
      },
      {
        'name': 'key',
        'when': 'numbered Link supplied',
      },
      {
        'name': 'ellipsis',
        'when': 'Ellipsis supplied',
      },
      {
        'name': 'icon',
        'when': 'previous/next key or tile supplied',
      },
      {
        'name': 'label',
        'when': 'previous/next key supplied; visually hidden on a phone',
      },
    ],
    'attributes': {
      'data-variant': {
        'values': [
          'numbered',
          'pager',
        ],
      },
      'data-type': {
        'values': [
          'page',
          'previous',
          'next',
          'ellipsis',
        ],
        'parts': [
          'key',
          'previous',
          'next',
          'ellipsis',
        ],
      },
      'data-state': {
        'values': [
          'rest',
          'hover',
          'focus',
          'current',
          'disabled',
        ],
        'description':
          'Transient hover, focus and pressed behavior also uses native CSS pseudo-classes.',
        'parts': [
          'key',
          'previous',
          'next',
          'ellipsis',
        ],
      },
    },
    'booleans': [
      'current',
      'disabled',
    ],
    'slots': [
      {
        'name': 'children',
        'part': 'root',
      },
      {
        'name': 'Previous.children',
        'part': 'title',
      },
      {
        'name': 'Next.children',
        'part': 'title',
      },
      {
        'name': 'Meta.children',
        'part': 'meta',
      },
      {
        'name': 'Actions.children',
        'part': 'actions',
      },
      {
        'name': 'Link.children',
        'part': 'key',
      },
    ],
    'apg': 'native navigation links',
    'keyboard': [
      {
        'key': 'Tab/Shift+Tab',
        'action': 'Focus enabled native links; skip disabled and decorative keys',
      },
      {
        'key': 'Enter',
        'action': 'Follow the focused enabled destination',
      },
    ],
    'tokenRoles': [
      'border/control',
      'border/subtle',
      'radius/control',
      'space/card/padding',
      'text/fg',
      'text/muted',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
      'Meta/Actions composition remains supported. Pager tiles use native previous/next relations; document direction mirrors their decorative arrows.',
    ],
  },
  {
    'name': 'tabs',
    'specId': 'N3',
    'category': 'Navigation',
    'priority': 'P0',
    'shipped': true,
    'props': {
      'variant': {
        'kind': 'enum',
        'values': [
          'default',
          'line',
        ],
      },
      'selected': {
        'kind': 'enum',
        'values': [
          'false',
          'true',
        ],
      },
      'state': {
        'kind': 'enum',
        'values': [
          'rest',
          'hover',
          'focus',
          'disabled',
        ],
      },
      'orientation': {
        'kind': 'enum',
        'values': [
          'horizontal',
          'vertical',
        ],
      },
      'count': {
        'kind': 'boolean',
      },
      'iconStart': {
        'kind': 'boolean',
      },
      'marker': {
        'kind': 'boolean',
      },
    },
    'parts': [
      {
        'name': 'root',
        'representation': 'context',
      },
      {
        'name': 'list',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'trigger',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'marker',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'icon',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'label',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'count',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'content',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'indicator',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'focus-ring',
        'representation': 'pseudo',
        'when': 'matching CSS interaction or variant',
      },
    ],
    'attributes': {
      'data-variant': {
        'values': [
          'default',
          'line',
        ],
        'plannedValues': [
          'line',
        ],
      },
      'data-selected': {
        'values': [
          'false',
          'true',
        ],
      },
      'data-state': {
        'values': [
          'rest',
          'hover',
          'focus',
          'disabled',
        ],
        'description':
          'Transient hover, focus and pressed behavior also uses native CSS pseudo-classes. Utility retains these existing runtime values on the listed parts; canonical Figma values remain unchanged.',
        'compatibilityValues': [
          'active',
          'inactive',
        ],
        'parts': [
          'trigger',
          'content',
        ],
      },
      'data-orientation': {
        'values': [
          'horizontal',
          'vertical',
        ],
      },
    },
    'booleans': [
      'count',
      'iconStart',
      'marker',
    ],
    'slots': [],
    'apg': 'https://www.w3.org/WAI/ARIA/apg/patterns/tabs/',
    'keyboard': [
      {
        'key': 'ArrowLeft/ArrowRight',
        'action': 'Move between horizontal tabs',
      },
      {
        'key': 'ArrowUp/ArrowDown',
        'action': 'Move between vertical tabs',
      },
      {
        'key': 'Home/End',
        'action': 'Focus first/last tab',
      },
      {
        'key': 'Enter/Space',
        'action': 'Activate focused tab in manual mode',
      },
    ],
    'tokenRoles': [
      'text/fg',
      'text/muted',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
      'Compatibility values describe already-shipped headless or Utility state hooks. They are separate from the settled canonical design vocabulary and must be retained by styles serving these public APIs.',
    ],
  },
];
