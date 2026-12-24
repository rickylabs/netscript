import type {
  Actor,
  Column,
  Diagram,
  Flow,
  FlowEdge,
  FlowNode,
  Line,
  Model,
  Sequence,
  Shape,
} from './types.ts';

const ENTITIES: Record<string, string> = {
  '&middot;': '·',
  '&rarr;': '→',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
};

const decode = (text: string): string =>
  text.replace(/&\w+;/g, (entity) => ENTITIES[entity] ?? entity).trim();

/** Read one line of a label. `<code>` around the whole line sets it in the code font. */
function readLine(raw: string): Line {
  const code = raw.trim().match(/^<code>(.*)<\/code>$/);
  return { text: decode((code?.[1] ?? raw).replace(/<\/?\w+>/g, '')), code: !!code };
}

const unquote = (raw: string): string => raw.trim().replace(/^"(.*)"$/s, '$1');

function readLines(raw: string): Line[] {
  return unquote(raw).split(/<br\s*\/?>/).map(readLine).filter((line) => line.text);
}

function readLabel(raw: string): { title: Line; detail: Line[] } {
  const [title = { text: '', code: false }, ...detail] = readLines(raw);
  return { title, detail };
}

const SHAPES: readonly (readonly [RegExp, Shape])[] = [
  [/^\(\[(.*)\]\)$/s, 'run'],
  [/^\[\((.*)\)\]$/s, 'store'],
  [/^\[(.*)\]$/s, 'part'],
  [/^\{(.*)\}$/s, 'choice'],
];

const NODE =
  /^([A-Za-z_][\w-]*)\s*(\(\["[^"]*"\]\)|\[\("[^"]*"\)\]|\["[^"]*"\]|\{"[^"]*"\}|\(\[.*?\]\)|\[\(.*?\)\]|\[.*?\]|\{.*?\})?(:::\w+)?/;

type LinkForm = readonly [RegExp, Pick<FlowEdge, 'dotted' | 'arrow'>];
// Tried in order. The arrows without text come before the ones that search for a closing half.
const LINKS: readonly LinkForm[] = [
  [/^-->\|(.*?)\|/, { dotted: false, arrow: true }],
  [/^-\.->\|(.*?)\|/, { dotted: true, arrow: true }],
  [/^-\.->/, { dotted: true, arrow: true }],
  [/^-\.-/, { dotted: true, arrow: false }],
  [/^-\.\s*(.+?)\s*\.->/, { dotted: true, arrow: true }],
  [/^-\.\s*(.+?)\s*\.-/, { dotted: true, arrow: false }],
  [/^-->/, { dotted: false, arrow: true }],
  [/^--\s+(.+?)\s+-->/, { dotted: false, arrow: true }],
  [/^---/, { dotted: false, arrow: false }],
];

interface Source {
  name: string;
  description: string;
  meaning: Flow['meaning'];
  lines: string[];
}

function parseFlow({ name, description, meaning, lines }: Source): Flow {
  const flow: Flow = {
    kind: 'flow',
    states: false,
    name,
    description,
    direction: 'DOWN',
    nodes: [],
    edges: [],
    groups: [],
    meaning,
  };
  const open: string[] = [];
  const node = (id: string): FlowNode => {
    const found = flow.nodes.find((n) => n.id === id);
    if (found) return found;
    const made: FlowNode = {
      id,
      title: { text: id, code: false },
      detail: [],
      shape: 'part',
      strong: false,
      group: open.at(-1),
    };
    flow.nodes.push(made);
    return made;
  };
  const read = (text: string): [id: string, rest: string] => {
    const m = text.match(NODE);
    if (!m) throw new SyntaxError(`Expected a node at "${text}"`);
    if (!flow.groups.some((g) => g.id === m[1])) {
      const n = node(m[1]);
      for (const [form, shape] of m[2] ? SHAPES : []) {
        const body = m[2].match(form);
        if (!body) continue;
        Object.assign(n, readLabel(body[1]), { shape });
        break;
      }
      if (m[3] === ':::strong') n.strong = true;
      if (m[3] === ':::outside') n.shape = 'outside';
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
      const title = readLine(unquote(group[2] ?? group[1]));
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
      const link = LINKS.map(([form, kind]) => [rest.match(form), kind] as const)
        .find(([m]) => m);
      if (!link?.[0]) throw new SyntaxError(`Expected an arrow at "${rest}"`);
      const [m, kind] = link;
      const [to, after] = read(rest.slice(m[0].length).trim());
      flow.edges.push({ ...kind, from, to, label: readLine(unquote(m[1] ?? '')) });
      from = to;
      rest = after;
    }
  }
  return flow;
}

function parseStates({ name, description, meaning, lines }: Source): Flow {
  const flow: Flow = {
    kind: 'flow',
    states: true,
    name,
    description,
    direction: 'RIGHT',
    nodes: [],
    edges: [],
    groups: [],
    meaning,
  };
  const add = (id: string, shape: Shape, title = id): string => {
    if (!flow.nodes.some((n) => n.id === id)) {
      flow.nodes.push({
        id,
        title: { text: title, code: false },
        detail: [],
        shape,
        strong: false,
      });
    }
    return id;
  };
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].startsWith('direction ')) {
      flow.direction = lines[i].endsWith('LR') ? 'RIGHT' : 'DOWN';
      continue;
    }
    const alias = lines[i].match(/^state\s+"(.*)"\s+as\s+(\w+)$/);
    if (alias) {
      add(alias[2], 'run');
      Object.assign(flow.nodes.find((n) => n.id === alias[2])!, readLabel(alias[1]));
      continue;
    }
    const m = lines[i].match(/^(\[\*\]|\w+)\s*-->\s*(\[\*\]|\w+)(?:\s*:\s*(.*))?$/);
    if (!m) throw new SyntaxError(`Expected a transition at "${lines[i]}"`);
    const from = m[1] === '[*]' ? add('start', 'start', '') : add(m[1], 'run');
    const to = m[2] === '[*]' ? add('end', 'end', '') : add(m[2], 'run');
    flow.edges.push({ from, to, label: readLine(m[3] ?? ''), dotted: false, arrow: true });
  }
  return flow;
}

/** The kinds of participant that Mermaid names in `participant x@{ "type" : "database" }`. */
const KINDS: Record<string, Actor['shape']> = {
  database: 'store',
  boundary: 'part',
  actor: 'outside',
};

function parseSequence({ name, description, lines }: Source): Sequence {
  const out: Sequence = { kind: 'sequence', name, description, actors: [], messages: [] };
  const actor = (id: string, label = id, shape: Actor['shape'] = 'run'): string => {
    if (!out.actors.some((a) => a.id === id)) out.actors.push({ id, ...readLabel(label), shape });
    return id;
  };
  for (const line of lines.slice(1)) {
    const who = line.match(
      /^(participant|actor)\s+(\w+)(?:@\{\s*"type"\s*:\s*"(\w+)"\s*\})?(?:\s+as\s+(.*))?$/,
    );
    if (who) {
      actor(who[2], who[4], who[1] === 'actor' ? 'outside' : KINDS[who[3]] ?? 'run');
      continue;
    }
    const m = line.match(/^(\w+)\s*(-->>|->>)\s*(\w+)\s*:\s*(.*)$/);
    if (!m) throw new SyntaxError(`Expected a message at "${line}"`);
    out.messages.push({
      from: actor(m[1]),
      to: actor(m[3]),
      label: readLine(m[4]),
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

function parseModel({ name, description, lines }: Source): Model {
  const out: Model = { kind: 'model', name, description, tables: [], links: [] };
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
  let name = '';
  let description = '';
  const meaning: Flow['meaning'] = {};
  const lines = source.split('\n').map((line) => line.trim()).filter((line) => {
    const named = line.match(/^acc(Title|Descr)\s*:\s*(.*)$/);
    if (named?.[1] === 'Title') name = named[2];
    if (named?.[1] === 'Descr') description = named[2];
    const arrows = line.match(/^%%\s*(solid|dotted)\s*:\s*(.+)$/);
    if (arrows) meaning[arrows[1] as 'solid' | 'dotted'] = arrows[2];
    return line && !line.startsWith('%%') && !named;
  });
  const read = { name, description, meaning, lines };
  const first = lines[0] ?? '';
  if (/^(flowchart|graph)\b/.test(first)) return parseFlow(read);
  if (first === 'stateDiagram-v2') return parseStates(read);
  if (first === 'sequenceDiagram') return parseSequence(read);
  if (first === 'erDiagram') return parseModel(read);
  throw new SyntaxError(`Unsupported diagram type "${first}"`);
}
