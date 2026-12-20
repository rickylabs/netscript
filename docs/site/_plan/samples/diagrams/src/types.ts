/** What a Mermaid source means, before anything has a position. */

/** A raised step, a recessed store, a question, or the start and end of a state diagram. */
export type Shape = 'step' | 'store' | 'choice' | 'start' | 'end' | 'note';

export interface FlowNode {
  id: string;
  title: string;
  /** Lines after the first `<br/>`. Drawn smaller, below the title. */
  detail: string[];
  shape: Shape;
  group?: string;
  /** Set by `:::strong`. At most one per diagram. */
  strong: boolean;
}

export interface FlowEdge {
  from: string;
  to: string;
  label: string;
  dotted: boolean;
  arrow: boolean;
}

export interface FlowGroup {
  id: string;
  title: string;
  parent?: string;
}

export interface Flow {
  kind: 'flow';
  direction: 'RIGHT' | 'DOWN';
  nodes: FlowNode[];
  edges: FlowEdge[];
  groups: FlowGroup[];
}

export interface Message {
  from: string;
  to: string;
  label: string;
  /** Written as `-->>`. Drawn as a dotted line. */
  reply: boolean;
}

export interface Sequence {
  kind: 'sequence';
  actors: { id: string; title: string }[];
  messages: Message[];
}

export interface Column {
  type: string;
  name: string;
  key: string;
}

export interface Model {
  kind: 'model';
  tables: { name: string; columns: Column[] }[];
  links: { from: string; to: string; fromEnd: string; toEnd: string; label: string }[];
}

export type Diagram = Flow | Sequence | Model;

/** One drawing instruction. Colours are token names, so light and dark share a drawing. */
export type Mark =
  | { t: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string }
  | { t: 'fill'; d: string; c: string }
  | { t: 'line'; d: string; c: string; w: number; dash?: string }
  | { t: 'text'; x: number; y: number; s: string; size: number } & TextStyle;

export interface TextStyle {
  c?: string;
  bold?: boolean;
  mono?: boolean;
  anchor?: 'start' | 'middle' | 'end';
}

export interface Drawing {
  w: number;
  h: number;
  marks: Mark[];
}
