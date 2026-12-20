import type { ComponentContract } from '../../component-contract.ts';

/** Owner-approved component specification data. */
export const layout_blocks_2: readonly ComponentContract[] = [
  {
    'name': 'detail-layout',
    'specId': 'L4',
    'category': 'Layout & blocks',
    'priority': 'P2',
    'shipped': true,
    'props': {
      'breakpoint': {
        'kind': 'enum',
        'values': [
          'desktop',
          'mobile',
        ],
      },
      'children': {
        'kind': 'slot',
      },
      'aside': {
        'kind': 'slot',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'main',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'aside',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
    ],
    'attributes': {
      'data-breakpoint': {
        'values': [
          'desktop',
          'mobile',
        ],
      },
    },
    'booleans': [],
    'slots': [
      {
        'name': 'children',
        'part': 'main',
      },
      {
        'name': 'aside',
        'part': 'aside',
      },
    ],
    'apg': 'noninteractive presentation',
    'keyboard': [],
    'tokenRoles': [
      'space/section/gap',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
    ],
  },
  {
    'name': 'filter-form',
    'specId': 'L5',
    'category': 'Layout & blocks',
    'priority': 'P2',
    'shipped': true,
    'props': {
      'layout': {
        'kind': 'enum',
        'values': [
          'inline',
          'stacked',
        ],
        'description':
          'One row above a list, or a column beside it. Both fold into a sheet on a phone. Without it, the form is a plain card.',
      },
      'variant': {
        'kind': 'enum',
        'values': [
          'card',
          'plain',
        ],
        'default': 'card',
        'description': 'With a layout: in a card, or directly on the page.',
      },
      'title': {
        'kind': 'text',
        'default': 'Filters',
      },
      'search': {
        'kind': 'slot',
        'description': 'A search field that stays visible on a phone.',
      },
      'active': {
        'kind': 'slot',
        'description': 'FilterForm.Active with the filters in use.',
      },
      'count': {
        'kind': 'number',
        'description': 'Number of filters in use, on the button of a phone.',
      },
      'closeLabel': {
        'kind': 'text',
        'default': 'Close filters',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'title',
        'when': 'with a layout',
      },
      {
        'name': 'search',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'panel',
        'when': 'with a layout',
      },
      {
        'name': 'header',
        'when': 'with a layout',
      },
      {
        'name': 'body',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'actions',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'active',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'chip',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
    ],
    'attributes': {
      'data-layout': {
        'values': [
          'inline',
          'stacked',
        ],
      },
      'data-variant': {
        'values': [
          'card',
          'plain',
        ],
        'default': 'card',
      },
    },
    'booleans': [],
    'slots': [
      {
        'name': 'search',
        'part': 'search',
      },
      {
        'name': 'active',
        'part': 'active',
      },
    ],
    'apg': 'native form, buttons and links; the panel is a native popover on a phone',
    'keyboard': [
      {
        'key': 'Tab/Shift+Tab',
        'action': 'Move between native controls',
      },
      {
        'key': 'Enter/Space',
        'action': 'Activate focused button; links use Enter',
      },
      {
        'key': 'Escape',
        'action': 'Close the sheet',
      },
    ],
    'tokenRoles': [
      'space/stack/gap',
      'radius/card',
      'surface/overlay',
      'surface/card',
      'text/fg',
    ],
    'notes': [
      'FilterForm.Active takes clearHref and clearLabel. FilterForm.Chip takes label, removeLabel and either href or onRemove.',
      'Native DOM attributes pass through where the implementation accepts them.',
    ],
  },
  {
    'name': 'panel',
    'specId': 'L6',
    'category': 'Layout & blocks',
    'priority': 'P2',
    'shipped': true,
    'props': {
      'variant': {
        'kind': 'enum',
        'values': [
          'default',
          'muted',
          'raised',
        ],
      },
      'children': {
        'kind': 'slot',
      },
      'tone': {
        'kind': 'enum',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'footer': {
        'kind': 'boolean',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'header',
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
        'name': 'body',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'footer',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
    ],
    'attributes': {
      'data-variant': {
        'values': [
          'default',
          'muted',
          'raised',
        ],
      },
    },
    'booleans': [
      'footer',
    ],
    'slots': [
      {
        'name': 'children',
        'part': 'body',
      },
    ],
    'apg': 'noninteractive presentation',
    'keyboard': [],
    'tokenRoles': [
      'border/default',
      'radius/card',
      'space/stack/gap',
      'surface/card',
      'surface/muted',
      'surface/raised',
      'text/muted',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
      'variant is canonical; tone remains a compatibility prop.',
    ],
  },
];
