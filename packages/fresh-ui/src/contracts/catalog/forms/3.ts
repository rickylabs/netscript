import type { ComponentContract } from '../../component-contract.ts';

/** Owner-approved component specification data. */
export const forms_3: readonly ComponentContract[] = [
  {
    'name': 'switch',
    'specId': 'F7',
    'category': 'Forms',
    'priority': 'P0',
    'shipped': true,
    'props': {
      'size': {
        'kind': 'enum',
        'values': [
          'sm',
          'md',
        ],
      },
      'checked': {
        'kind': 'boolean',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'state': {
        'kind': 'enum',
        'values': [
          'rest',
          'hover',
          'focus',
          'disabled',
          'invalid',
        ],
      },
      'children': {
        'kind': 'slot',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'defaultChecked': {
        'kind': 'boolean',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'error': {
        'kind': 'boolean',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'disabled': {
        'kind': 'boolean',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'label': {
        'kind': 'boolean',
      },
      'description': {
        'kind': 'boolean',
      },
      'textOn': {
        'kind': 'text',
        'description':
          'Translated word for the on state, in data-on of the track. Drawn only by themes that write the state.',
      },
      'textOff': {
        'kind': 'text',
        'description': 'Translated word for the off state, in data-off of the track.',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'control',
      },
      {
        'name': 'track',
      },
      {
        'name': 'thumb',
      },
      {
        'name': 'body',
      },
      {
        'name': 'label',
      },
      {
        'name': 'description',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'focus-ring',
        'representation': 'pseudo',
        'when': 'matching CSS interaction or variant',
      },
    ],
    'attributes': {
      'data-size': {
        'values': [
          'sm',
          'md',
        ],
        'plannedValues': [
          'sm',
        ],
      },
      'data-checked': {
        'values': [
          'false',
          'true',
        ],
        'description':
          'Initial/controlled render value. Uncontrolled live state follows the native input checked property and :checked, without listener-based attribute synchronization.',
      },
      'data-state': {
        'values': [
          'rest',
          'hover',
          'focus',
          'disabled',
          'invalid',
        ],
        'description':
          'Transient hover, focus and pressed behavior also uses native CSS pseudo-classes.',
      },
    },
    'booleans': [
      'label',
      'description',
    ],
    'slots': [],
    'apg': 'https://www.w3.org/WAI/ARIA/apg/patterns/switch/',
    'keyboard': [
      {
        'key': 'Space',
        'action': 'Toggle checked',
      },
    ],
    'tokenRoles': [
      'border/control',
      'border/input',
      'primary/default',
      'surface/card',
      'surface/muted',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
    ],
  },
  {
    'name': 'field',
    'specId': 'F8',
    'category': 'Forms',
    'priority': 'P0',
    'shipped': true,
    'props': {
      'orientation': {
        'kind': 'enum',
        'values': [
          'vertical',
          'horizontal',
        ],
      },
      'variant': {
        'kind': 'enum',
        'values': [
          'legend',
          'label',
        ],
      },
      'state': {
        'kind': 'enum',
        'values': [
          'rest',
          'invalid',
          'disabled',
        ],
      },
      'name': {
        'kind': 'text',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'children': {
        'kind': 'slot',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'error': {
        'kind': 'text',
        'description':
          'What is wrong with the value. FieldGroup: what is wrong with the whole group.',
      },
      'helpText': {
        'kind': 'text',
        'description': 'Supported Utility public prop; native attributes pass through separately.',
      },
      'description': {
        'kind': 'slot',
        'description': 'FieldGroup: a text below the legend that describes the group.',
      },
      'required': {
        'kind': 'boolean',
      },
      'control': {
        'kind': 'slot',
      },
      'counter': {
        'kind': 'slot',
        'description': 'Length or limit of the value, at the end of the help text row.',
      },
      'legend': {
        'kind': 'slot',
        'description':
          'FieldGroup: the visible name of the group, announced for every field in it.',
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
      {
        'name': 'control',
      },
      {
        'name': 'description',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'error-row',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'error-icon',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'error',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'counter',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'legend',
        'when': 'FieldGroup',
      },
      {
        'name': 'group',
        'when': 'FieldGroup',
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
    ],
    'attributes': {
      'data-orientation': {
        'values': [
          'vertical',
          'horizontal',
        ],
      },
      'data-variant': {
        'values': [
          'legend',
          'label',
        ],
        'parts': [
          'root',
          'group',
        ],
      },
      'data-state': {
        'values': [
          'rest',
          'invalid',
          'disabled',
        ],
        'description':
          'Transient hover, focus and pressed behavior also uses native CSS pseudo-classes.',
      },
    },
    'booleans': [
      'required',
    ],
    'slots': [
      {
        'name': 'description',
        'part': 'description',
      },
      {
        'name': 'control',
        'part': 'control',
      },
      {
        'name': 'counter',
        'part': 'counter',
      },
      {
        'name': 'legend',
        'part': 'legend',
      },
    ],
    'apg': 'native label and form controls',
    'keyboard': [],
    'tokenRoles': [
      'destructive/text',
      'space/inline/gap',
      'space/stack/gap',
      'text/fg',
      'text/muted',
    ],
    'notes': [
      'Native DOM attributes pass through where the implementation accepts them.',
      'Field is the contract name; FormField is the compatible source API.',
      'Label, control, message and counter are direct children of the root, so a theme can place each of them.',
    ],
  },
  {
    'name': 'input-group',
    'specId': 'F9',
    'category': 'Forms',
    'priority': 'P1',
    'shipped': true,
    'props': {
      'align': {
        'kind': 'enum',
        'values': [
          'inline-start',
          'inline-end',
          'block-start',
          'block-end',
        ],
      },
      'state': {
        'kind': 'enum',
        'values': [
          'rest',
          'focus',
          'disabled',
          'invalid',
        ],
      },
      'control': {
        'kind': 'slot',
        'required': true,
      },
      'addon': {
        'kind': 'slot',
      },
      'text': {
        'kind': 'slot',
      },
    },
    'parts': [
      {
        'name': 'root',
      },
      {
        'name': 'addon',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'control',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'text',
        'when': 'when the corresponding content or subcomponent is supplied',
      },
      {
        'name': 'focus-ring',
        'representation': 'pseudo',
        'when': 'matching CSS interaction or variant',
      },
    ],
    'attributes': {
      'data-align': {
        'values': [
          'inline-start',
          'inline-end',
          'block-start',
          'block-end',
        ],
      },
      'data-state': {
        'values': [
          'rest',
          'focus',
          'disabled',
          'invalid',
        ],
        'description':
          'Transient hover, focus and pressed behavior also uses native CSS pseudo-classes.',
      },
    },
    'booleans': [],
    'slots': [
      {
        'name': 'control',
        'part': 'control',
      },
      {
        'name': 'addon',
        'part': 'addon',
      },
      {
        'name': 'text',
        'part': 'text',
      },
    ],
    'apg': 'native input group',
    'keyboard': [],
    'tokenRoles': [
      'surface/card',
      'text/fg',
    ],
    'notes': [
      'Native controls own keyboard/form behavior. Transient focus/hover is CSS/native; data-state also supports deliberate preview. Client visual/controlled updates require an island.',
      'For invalid state, callers supply aria-invalid and aria-describedby on the native control slot; a fieldset cannot propagate invalid semantics.',
    ],
  },
];
