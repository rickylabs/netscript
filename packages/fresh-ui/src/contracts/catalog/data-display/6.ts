import type { ComponentContract } from '../../component-contract.ts';

/** Contract for the shipped Registry v2 flow diagram. */
export const data_display_6: readonly ComponentContract[] = [{
  name: 'flow-diagram',
  specId: 'registry:flow-diagram',
  category: 'Data display',
  priority: 'P2',
  shipped: true,
  props: {
    nodes: { kind: 'collection', required: true },
    edges: { kind: 'collection' },
    direction: { kind: 'enum', values: ['horizontal', 'vertical'], default: 'horizontal' },
    title: { kind: 'text' },
    summary: {
      kind: 'text',
      description: 'Optional summary overriding the derived progress summary.',
    },
    state: {
      kind: 'enum',
      values: ['running', 'done', 'error'],
      description: 'Optional aggregate state overriding derivation from nodes.',
    },
    onSelectNode: { kind: 'callback' },
    class: { kind: 'text' },
  },
  parts: [
    { name: 'root' },
    { name: 'header' },
    { name: 'title', when: 'a nonempty caption is supplied' },
    { name: 'summary', when: 'summary is supplied or nodes are nonempty' },
    { name: 'status-badge' },
    { name: 'badge-icon' },
    { name: 'nodes' },
    { name: 'node-item', when: 'per node' },
    { name: 'node', when: 'per node' },
    { name: 'node-head', when: 'per node' },
    { name: 'node-icon', when: 'per node' },
    { name: 'node-duration', when: 'the node has a duration' },
    { name: 'node-status', when: 'per node' },
    { name: 'node-label', when: 'per node' },
    { name: 'node-subtitle', when: 'the node has a subtitle' },
    { name: 'connector', when: 'the node precedes another node or has a valid outgoing edge' },
    { name: 'legend', when: 'nodes are nonempty' },
    { name: 'legend-item', when: 'per distinct status present in nodes' },
    { name: 'edges', when: 'edges are supplied' },
    { name: 'edge', when: 'per supplied edge' },
  ],
  attributes: {
    'data-direction': {
      values: ['horizontal', 'vertical'],
      default: 'horizontal',
      parts: ['root', 'nodes', 'node-item', 'connector'],
    },
    'data-state': {
      values: ['running', 'done', 'error'],
      default: 'running',
      parts: ['root', 'status-badge'],
    },
    'data-status': {
      values: ['idle', 'active', 'done', 'error'],
      default: 'idle',
      parts: ['badge-icon', 'node-item', 'node', 'node-icon', 'node-status', 'legend-item'],
      description: 'Node status from nodes[].status or derived badge icon state.',
    },
    'data-tone': {
      values: ['info', 'success', 'destructive', 'muted'],
      parts: ['status-badge', 'node-status', 'legend-item'],
    },
    'data-interactive': {
      values: ['true'],
      parts: ['node'],
    },
  },
  booleans: [],
  slots: [],
  apg: 'native figure and lists with optional native node buttons',
  keyboard: [
    { key: 'Tab', action: 'Move through node buttons when selection is enabled.' },
    { key: 'Enter / Space', action: 'Select the node represented by the focused button.' },
  ],
  tokenRoles: [
    'border/control',
    'border/default',
    'border/hover',
    'border/ring',
    'border/strong',
    'border/subtle',
    'destructive/border',
    'destructive/default',
    'destructive/subtle',
    'destructive/text',
    'font/eyebrow',
    'font/mono',
    'font/sans',
    'info/border',
    'info/subtle',
    'info/text',
    'radius/badge',
    'radius/card',
    'success/border',
    'success/default',
    'success/subtle',
    'success/text',
    'surface/card',
    'surface/hover',
    'surface/raised',
    'surface/surface',
    'text/fg',
    'text/muted',
  ],
  notes: [
    'Node parts carry data-node-id as open-ended record identity. Without onSelectNode, nodes render as static content.',
    'Studio Utility routes the legacy radius values through its card and input roles.',
  ],
}, {
  name: 'product-card',
  specId: 'registry:product-card',
  category: 'Data display',
  priority: 'P2',
  shipped: true,
  props: {
    href: {
      kind: 'text',
      required: true,
      description: 'Address of the product. The whole card is this link.',
    },
    name: {
      kind: 'slot',
      required: true,
    },
    price: {
      kind: 'slot',
      description: 'The price, usually a Price.',
    },
    detail: {
      kind: 'slot',
      description: 'One quiet line, such as the variants.',
    },
    image: {
      kind: 'text',
      description: 'Address of the picture. Without one, the frame stays empty.',
    },
    eager: {
      kind: 'boolean',
      description: 'Loads the picture at once.',
    },
  },
  parts: [
    {
      name: 'root',
    },
    {
      name: 'picture',
    },
    {
      name: 'image',
      when: 'when an image is supplied',
    },
    {
      name: 'body',
    },
    {
      name: 'name',
    },
    {
      name: 'price',
      when: 'when the corresponding content or subcomponent is supplied',
    },
    {
      name: 'detail',
      when: 'when the corresponding content or subcomponent is supplied',
    },
  ],
  attributes: {
    'data-empty': {
      values: [
        'true',
      ],
      parts: [
        'picture',
      ],
    },
  },
  booleans: [],
  slots: [
    {
      name: 'name',
      part: 'name',
    },
    {
      name: 'price',
      part: 'price',
    },
    {
      name: 'detail',
      part: 'detail',
    },
  ],
  apg: 'native link',
  keyboard: [
    {
      key: 'Enter',
      action: 'Follow the link',
    },
  ],
  tokenRoles: [
    'radius/card',
    'surface/muted',
    'text/fg',
    'text/muted',
    'space/inline/gap',
  ],
  notes: [
    'ProductCard.Picture is the same picture without the link, for a cart or an order. It takes src, alt and eager.',
    'Native DOM attributes pass through where the implementation accepts them.',
  ],
}, {
  name: 'price',
  specId: 'registry:price',
  category: 'Data display',
  priority: 'P2',
  shipped: true,
  props: {
    amount: {
      kind: 'number',
      required: true,
      description: 'Amount in the smallest unit of the currency, such as cents.',
    },
    to: {
      kind: 'number',
      description: 'The highest amount of a range.',
    },
    currency: {
      kind: 'text',
      required: true,
      description: 'Currency code, such as USD.',
    },
    locale: {
      kind: 'text',
      description: 'Language of the visitor, such as en-US.',
    },
    from: {
      kind: 'boolean',
      description: 'Marks the amount as the lowest one of several.',
    },
    fromLabel: {
      kind: 'text',
      default: 'From',
    },
  },
  parts: [
    {
      name: 'root',
    },
    {
      name: 'prefix',
      when: 'when from is true',
    },
    {
      name: 'amount',
    },
  ],
  attributes: {
    'data-range': {
      values: [
        'true',
      ],
    },
  },
  booleans: [],
  slots: [],
  apg: 'plain text',
  keyboard: [],
  tokenRoles: [
    'text/fg',
  ],
  notes: [
    'Native DOM attributes pass through where the implementation accepts them.',
  ],
}, {
  name: 'facts',
  specId: 'registry:facts',
  category: 'Data display',
  priority: 'P2',
  shipped: true,
  props: {
    align: {
      kind: 'enum',
      values: [
        'end',
        'start',
      ],
      default: 'end',
      description: 'Place of the values: at the end of the row, or in a column of their own.',
    },
    divided: {
      kind: 'boolean',
      default: true,
    },
    label: {
      kind: 'slot',
      required: true,
      description: 'Label of a Facts.Row.',
    },
    strong: {
      kind: 'boolean',
      description: 'Stresses a Facts.Row that sums up the others.',
    },
  },
  parts: [
    {
      name: 'root',
    },
    {
      name: 'row',
    },
    {
      name: 'label',
    },
    {
      name: 'value',
    },
  ],
  attributes: {
    'data-align': {
      values: [
        'end',
        'start',
      ],
      default: 'end',
    },
    'data-divided': {
      values: [
        'true',
        'false',
      ],
      default: 'true',
    },
    'data-strong': {
      values: [
        'true',
      ],
      parts: [
        'row',
      ],
    },
  },
  booleans: [],
  slots: [
    {
      name: 'label',
      part: 'label',
    },
    {
      name: 'children',
      part: 'value',
    },
  ],
  apg: 'native description list',
  keyboard: [],
  tokenRoles: [
    'border/default',
    'text/fg',
    'text/muted',
    'space/inline/gap',
  ],
  notes: [
    'Native DOM attributes pass through where the implementation accepts them.',
  ],
}];
