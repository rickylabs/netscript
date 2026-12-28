import type { Actor, Diagram, Flow, FlowNode, Line, Shape } from './types.ts';

/** One entry of the list view. */
export interface Step {
  title: Line;
  detail: Line[];
  shape: Shape;
  strong: boolean;
  group?: Line;
  /** The group around that group. */
  within?: Line;
  /** Where the arrows of the group go. Set on its first part. */
  groupNext: Next[];
  /** Where the arrows go from here. */
  next: Next[];
  /** Whether one of them goes to the step below. */
  leadsOn: boolean;
}
interface Next {
  label: Line;
  to: Line;
  dotted: boolean;
}

/** The way of the flow comes before what a dotted arrow says. */
const solidFirst = <T extends { dotted: boolean }>(edges: T[]): T[] =>
  edges.toSorted((a, b) => Number(a.dotted) - Number(b.dotted));

const plain = (text: string): Line => ({ text, code: false });

/**
 * What sends comes before what receives, and each answer follows its question. An arrow that leads
 * back does not count. The loose parts of a group stay together.
 */
function inReadingOrder(flow: Flow): FlowNode[] {
  const linked = new Set(flow.edges.flatMap((edge) => [edge.from, edge.to]));
  const loose = (group?: string): boolean =>
    !!group && !flow.nodes.some((node) => node.group === group && linked.has(node.id));
  const unit = (node: FlowNode): string => loose(node.group) ? node.group! : node.id;
  const units = [...new Set(flow.nodes.map(unit))];
  const members = (id: string): string[] =>
    units.includes(id) ? [id] : flow.nodes.filter((node) => node.group === id).map(unit);
  const next = (id: string): string[] => {
    const group = flow.nodes.find((node) => node.id === id)?.group;
    return solidFirst(flow.edges.filter((e) => e.from === id || (group && e.from === group)))
      .flatMap((edge) => members(edge.to));
  };
  const seen = new Set<string>();
  const order: string[] = [];
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    next(id).toReversed().forEach(visit);
    order.unshift(id);
  };
  const targets = new Set(units.flatMap(next));
  units.filter((id) => !targets.has(id)).toReversed().forEach(visit);
  units.filter((id) => !seen.has(id)).toReversed().forEach(visit);
  return flow.groups.reduce(
    (nodes, group) => together(nodes, group.id, flow),
    order.flatMap((id) => flow.nodes.filter((node) => unit(node) === id)),
  );
}

/** Bring the parts of a group together, unless an arrow would then lead back. */
function together(nodes: FlowNode[], group: string, flow: Flow): FlowNode[] {
  const back = (list: FlowNode[]): number => {
    const at = new Map(list.map((node, i) => [node.id, i]));
    return flow.edges.filter((edge) => at.get(edge.from)! > at.get(edge.to)!).length;
  };
  const inside = nodes.filter((node) => node.group === group);
  const outside = nodes.filter((node) => node.group !== group);
  const first = nodes.findIndex((node) => node.group === group);
  const last = nodes.findLastIndex((node) => node.group === group) - inside.length + 1;
  const ways = [first, last].map((at) => outside.toSpliced(at, 0, ...inside));
  return ways.find((way) => back(way) <= back(nodes)) ?? nodes;
}

/** Who takes part in a sequence. The steps below name them only shortly. */
export const takingPart = (diagram: Diagram): Actor[] =>
  diagram.kind === 'sequence' ? diagram.actors.filter((actor) => actor.detail.length) : [];

/** The same diagram as text, in order. */
export function toSteps(diagram: Diagram): Step[] {
  if (diagram.kind === 'sequence') {
    const name = new Map(diagram.actors.map((a) => [a.id, a.title.text]));
    return diagram.messages.map((m, i) => ({
      title: m.label,
      detail: [
        plain(
          m.from === m.to
            ? `${name.get(m.from)} → itself`
            : `${name.get(m.from)} → ${name.get(m.to)}`,
        ),
      ],
      shape: 'run',
      strong: false,
      next: [],
      groupNext: [],
      leadsOn: i < diagram.messages.length - 1,
    }));
  }
  if (diagram.kind === 'model') {
    return diagram.tables.map((t) => ({
      title: plain(t.name),
      detail: t.columns.map((c) => ({
        text: [c.name, c.type, c.key].filter(Boolean).join(' '),
        code: true,
      })),
      shape: 'part',
      strong: false,
      leadsOn: false,
      next: diagram.links.filter((l) => l.from === t.name).map((l) => ({
        label: plain(
          [l.label, [l.fromEnd, l.toEnd].filter(Boolean).join(' to ')].filter(Boolean).join(', '),
        ),
        to: plain(l.to),
        dotted: false,
      })),
      groupNext: [],
    }));
  }
  const groups = new Map(diagram.groups.map((g) => [g.id, g]));
  const names = new Map<string, Line>([
    ...diagram.groups.map((g): [string, Line] => [g.id, g.title]),
    ...diagram.nodes.map((n): [string, Line] => [n.id, n.shape === 'end' ? plain('End') : n.title]),
  ]);
  const nodes = inReadingOrder(diagram).filter((n) => n.shape !== 'start' && n.shape !== 'end');
  const from = (id: string): Next[] =>
    solidFirst(diagram.edges.filter((e) => e.from === id)).map((e) => ({
      label: e.label,
      to: names.get(e.to)!,
      dotted: e.dotted,
    }));
  return nodes.map((n, i) => ({
    title: n.title,
    detail: n.detail,
    shape: n.shape,
    strong: n.strong,
    group: n.group ? groups.get(n.group)!.title : undefined,
    within: groups.get(groups.get(n.group ?? '')?.parent ?? '')?.title,
    next: from(n.id),
    groupNext: n.group && nodes[i - 1]?.group !== n.group ? from(n.group) : [],
    leadsOn: diagram.edges.some((e) => e.from === n.id && e.to === nodes[i + 1]?.id),
  }));
}
