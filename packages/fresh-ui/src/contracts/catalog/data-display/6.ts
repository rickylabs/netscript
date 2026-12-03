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
    onSelectNode: { kind: 'callback' },
    class: { kind: 'text' },
  },
  parts: [
    { name: 'root' },
    { name: 'title', when: 'a nonempty caption is supplied' },
    { name: 'nodes' },
    { name: 'node-item', when: 'per node' },
    { name: 'node', when: 'per node' },
    { name: 'node-label', when: 'per node' },
    { name: 'node-subtitle', when: 'the node has a subtitle' },
    { name: 'connector', when: 'the node precedes another node or has a valid outgoing edge' },
    { name: 'edges', when: 'edges are supplied' },
    { name: 'edge', when: 'per supplied edge' },
  ],
  attributes: {
    'data-direction': { values: ['horizontal', 'vertical'], default: 'horizontal' },
    'data-status': {
      values: ['idle', 'active', 'done', 'error'],
      default: 'idle',
      parts: ['node-item'],
      description: 'Per-node status from nodes[].status.',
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
    'accent/default',
    'border/default',
    'destructive/default',
    'font/sans',
    'radius/card',
    'radius/input',
    'success/default',
    'surface/raised',
    'surface/surface',
    'text/fg',
    'text/muted',
  ],
  notes: [
    'Node parts carry data-node-id as open-ended record identity. Without onSelectNode, nodes render as static content.',
    'Studio Utility routes the legacy radius values through its card and input roles.',
  ],
}];
