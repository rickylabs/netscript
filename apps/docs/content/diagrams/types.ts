/** What a Mermaid source means, before anything has a position. */

/** One line of a label. Names from code are set in the code font. */
export interface Line {
  text: string;
  code: boolean;
}

/**
 * `run` is a process or a state, `store` keeps data, `part` is something you write or receive,
 * `choice` is a question, `outside` does not belong to the system. `start` and `end` belong to state diagrams.
 */
export type Shape = 'run' | 'store' | 'part' | 'choice' | 'outside' | 'start' | 'end';

export interface FlowNode {
  id: string;
  title: Line;
  /** Lines after the first `<br/>`. The overview leaves them out. */
  detail: Line[];
  shape: Shape;
  group?: string;
  /** Set by `:::strong`. Marks the subject of the page. */
  strong: boolean;
}

export interface FlowEdge {
  from: string;
  to: string;
  label: Line;
  dotted: boolean;
  arrow: boolean;
}

export interface FlowGroup {
  id: string;
  title: Line;
  parent?: string;
}

interface Named {
  /** The name of the diagram, from `accTitle:` in the source. */
  name: string;
  /** What the diagram shows, from `accDescr:` in the source. */
  description: string;
}

export interface Flow extends Named {
  kind: 'flow';
  /** Written as `stateDiagram-v2`. */
  states: boolean;
  direction: Direction;
  nodes: FlowNode[];
  edges: FlowEdge[];
  groups: FlowGroup[];
  /** What the two kinds of arrows mean, from `%% solid:` and `%% dotted:`. Needed where an arrow has no words. */
  meaning: { solid?: string; dotted?: string };
}

export type Direction = 'RIGHT' | 'DOWN';

export interface Message {
  from: string;
  to: string;
  label: Line;
  /** Written as `-->>`. Drawn as a dotted line. */
  reply: boolean;
}

export interface Actor {
  id: string;
  title: Line;
  detail: Line[];
  shape: 'run' | 'store' | 'part' | 'outside';
}

export interface Sequence extends Named {
  kind: 'sequence';
  actors: Actor[];
  messages: Message[];
}

export interface Column {
  type: string;
  name: string;
  key: string;
}

export interface Link {
  from: string;
  to: string;
  fromEnd: string;
  toEnd: string;
  label: string;
}

export interface Model extends Named {
  kind: 'model';
  tables: { name: string; columns: Column[] }[];
  links: Link[];
}

export type Diagram = Flow | Sequence | Model;

/** One shape of a drawing. `c` is a role, so light and dark share a drawing. */
export type Mark =
  | { t: 'rect'; x: number; y: number; w: number; h: number; r?: number; c: string }
  | { t: 'path'; d: string; c: string }
  | { t: 'dot'; x: number; y: number; r: number; c: string }
  | {
    t: 'text';
    x: number;
    y: number;
    s: string;
    c: string;
    code?: boolean;
    anchor?: 'middle' | 'end';
  };

/** The marks of one part of the diagram, so that a reader can follow it. */
export interface Part {
  kind: 'group' | 'link' | 'node' | 'lane';
  id: string;
  from?: string;
  to?: string;
  dotted?: boolean;
  /** Moves the part. Used where a drawing is put together from several. */
  at?: { x: number; y: number };
  marks: Mark[];
}

export interface Drawing {
  w: number;
  h: number;
  parts: Part[];
  /** How restless it is: its arrows turn, or they pass a shape closely. Dotted turns count half. */
  cost?: number;
}
