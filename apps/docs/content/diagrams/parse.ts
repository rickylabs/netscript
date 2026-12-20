import type { Column, Diagram, Flow, FlowEdge, FlowNode, Model, Sequence, Shape } from './types.ts';

const ENTITIES: Record<string, string> = {
  '&middot;': ',',
  '&rarr;': '→',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
};

const decode = (text: string): string =>
  text.replace(/&\w+;/g, (entity) => ENTITIES[entity] ?? entity).replace(/<\/?b>/g, '').trim();

/** Split a label into a title and detail lines. Parentheses around a whole line are dropped. */
function splitLabel(raw: string): { title: string; detail: string[] } {
  const lines = raw.replace(/^"|"$/g, '').split(/<br\s*\/?>|\\n/).map(decode).filter(Boolean);
  const [title = '', ...detail] = lines;
  return { title, detail: detail.map((line) => line.replace(/^\((.*)\)$/, '$1')) };
}

const SHAPES: [RegExp, Shape][] = [
  [/^\[\((.*)\)\]$/s, 'store'],
  [/^\[(.*)\]$/s, 'step'],
  [/^\{(.*)\}$/s, 'choice'],
  [/^\((.*)\)$/s, 'step'],
];

const NODE = /^([A-Za-z_][\w-]*)\s*(\[\(.*?\)\]|\[.*?\]|\{.*?\}|\(.*?\))?(:::strong)?/;
// Tried in order. The arrows without text come before the ones that search for a closing half.
const LINKS: [RegExp, (m: RegExpMatchArray) => Omit<FlowEdge, 'from' | 'to'>][] = [
  [/^-->\|(.*?)\|/, (m) => ({ label: m[1], dotted: false, arrow: true })],
  [/^-\.->\|(.*?)\|/, (m) => ({ label: m[1], dotted: true, arrow: true })],
  [/^-\.->/, () => ({ label: '', dotted: true, arrow: true })],
  [/^-\.-/, () => ({ label: '', dotted: true, arrow: false })],
  [/^-\.\s*(.+?)\s*\.->/, (m) => ({ label: m[1], dotted: true, arrow: true })],
  [/^-\.\s*(.+?)\s*\.-/, (m) => ({ label: m[1], dotted: true, arrow: false })],
  [/^-->/, () => ({ label: '', dotted: false, arrow: true })],
  [/^--\s+(.+?)\s+-->/, (m) => ({ label: m[1], dotted: false, arrow: true })],
  [/^---/, () => ({ label: '', dotted: false, arrow: false })],
];

function parseFlow(lines: string[]): Flow {
  const flow: Flow = { kind: 'flow', direction: 'DOWN', nodes: [], edges: [], groups: [] };
  const open: string[] = [];
  const node = (id: string): FlowNode => {
    const found = flow.nodes.find((n) => n.id === id);
    if (found) return found;
    const group = open.at(-1);
    const made: FlowNode = { id, title: id, detail: [], shape: 'step', strong: false, group };
    flow.nodes.push(made);
    return made;
  };
  const read = (text: string): [string, string] => {
    const m = text.match(NODE);
    if (!m) throw new SyntaxError(`Expected a node at "${text}"`);
    const isGroup = flow.groups.some((g) => g.id === m[1]);
    if (!isGroup) {
      const n = node(m[1]);
      for (const [shape, name] of m[2] ? SHAPES : []) {
        const body = m[2].match(shape);
        if (!body) continue;
        Object.assign(n, splitLabel(body[1]), { shape: name });
        break;
      }
      if (m[3]) n.strong = true;
    }
    return [m[1], text.slice(m[0].length).trim()];
  };
  for (const line of lines) {
    const head = line.match(/^(?:flowchart|graph)\s+(\w+)/);
    if (head) {
      flow.direction = head[1] === 'LR' ? 'RIGHT' : 'DOWN';
      continue;
    }
    const group = line.match(/^subgraph\s+([\w-]+)(?:\s*\[(.*)\])?/);
    if (group) {
      const title = decode((group[2] ?? group[1]).replace(/^"|"$/g, ''));
      flow.groups.push({ id: group[1], title, parent: open.at(-1) });
      open.push(group[1]);
      continue;
    }
    if (line === 'end') {
      open.pop();
      continue;
    }
    // Every group follows the direction of the whole diagram.
    if (line.startsWith('direction ')) continue;
    let [from, rest] = read(line);
    while (rest) {
      const link = LINKS.map(([r, f]) => [rest.match(r), f] as const).find(([m]) => m);
      if (!link?.[0]) throw new SyntaxError(`Expected an arrow at "${rest}"`);
      const [m, make] = link;
      const edge = make(m);
      const [to, after] = read(rest.slice(m[0].length).trim());
      flow.edges.push({ ...edge, from, to, label: decode(edge.label.replace(/^"|"$/g, '')) });
      from = to;
      rest = after;
    }
  }
  return flow;
}

function parseStates(lines: string[]): Flow {
  const flow: Flow = { kind: 'flow', direction: 'RIGHT', nodes: [], edges: [], groups: [] };
  const add = (id: string, shape: Shape, title = id): string => {
    if (!flow.nodes.some((n) => n.id === id)) {
      flow.nodes.push({ id, title, detail: [], shape, strong: false });
    }
    return id;
  };
  for (let i = 1; i < lines.length; i++) {
    const note = lines[i].match(/^note (?:right|left) of (\w+)/);
    if (note) {
      const text: string[] = [];
      while (lines[++i] !== 'end note') {
        if (i >= lines.length) throw new SyntaxError('Missing end note');
        text.push(lines[i]);
      }
      flow.nodes.find((n) => n.id === note[1])?.detail.push(text.join(' '));
      continue;
    }
    const m = lines[i].match(/^(\[\*\]|\w+)\s*-->\s*(\[\*\]|\w+)(?:\s*:\s*(.*))?$/);
    if (!m) throw new SyntaxError(`Expected a transition at "${lines[i]}"`);
    const from = m[1] === '[*]' ? add('start', 'start', '') : add(m[1], 'step');
    const to = m[2] === '[*]' ? add('end', 'end', '') : add(m[2], 'step');
    flow.edges.push({ from, to, label: decode(m[3] ?? ''), dotted: false, arrow: true });
  }
  return flow;
}

function parseSequence(lines: string[]): Sequence {
  const out: Sequence = { kind: 'sequence', actors: [], messages: [] };
  const actor = (id: string, title = id) => {
    const known = out.actors.find((a) => a.id === id);
    if (!known) out.actors.push({ id, title });
    return id;
  };
  for (const line of lines.slice(1)) {
    const who = line.match(/^(?:participant|actor)\s+(\w+)(?:\s+as\s+(.*))?$/);
    if (who) {
      actor(who[1], who[2]);
      continue;
    }
    const m = line.match(/^(\w+)\s*(-->>|->>)\s*(\w+)\s*:\s*(.*)$/);
    if (!m) throw new SyntaxError(`Expected a message at "${line}"`);
    out.messages.push({
      from: actor(m[1]),
      to: actor(m[3]),
      label: decode(m[4]),
      reply: m[2] === '-->>',
    });
  }
  return out;
}

const ENDS: Record<string, string> = {
  '||': '1',
  '|o': '0 or 1',
  'o|': '0 or 1',
  '}o': 'many',
  'o{': 'many',
  '}|': '1 or more',
  '|{': '1 or more',
};

function parseModel(lines: string[]): Model {
  const out: Model = { kind: 'model', tables: [], links: [] };
  const table = (name: string) => {
    let found = out.tables.find((t) => t.name === name);
    if (!found) out.tables.push(found = { name, columns: [] });
    return found;
  };
  for (let i = 1; i < lines.length; i++) {
    const body = lines[i].match(/^(\w+)\s*\{$/);
    if (body) {
      const columns: Column[] = table(body[1]).columns;
      while (++i < lines.length && lines[i] !== '}') {
        const [type, name, key = ''] = lines[i].split(/\s+/);
        columns.push({ type, name, key });
      }
      if (i >= lines.length) throw new SyntaxError(`Missing } in table "${body[1]}"`);
      continue;
    }
    const m = lines[i].match(/^(\w+)\s+([|}o]{2})--([|{o]{2})\s+(\w+)\s*:\s*"?(.*?)"?$/);
    if (!m) throw new SyntaxError(`Expected a relation at "${lines[i]}"`);
    table(m[1]);
    table(m[4]);
    out.links.push({ from: m[1], to: m[4], fromEnd: ENDS[m[2]], toEnd: ENDS[m[3]], label: m[5] });
  }
  return out;
}

/** Read the Mermaid subset the docs use: flowchart, stateDiagram-v2, sequenceDiagram, erDiagram. */
export function parse(source: string): Diagram {
  const lines = source.split('\n').map((line) => line.trim())
    .filter((line) => line && !line.startsWith('%%'));
  const first = lines[0] ?? '';
  if (/^(flowchart|graph)\b/.test(first)) return parseFlow(lines);
  if (first === 'stateDiagram-v2') return parseStates(lines);
  if (first === 'sequenceDiagram') return parseSequence(lines);
  if (first === 'erDiagram') return parseModel(lines);
  throw new SyntaxError(`Unsupported diagram type "${first}"`);
}
