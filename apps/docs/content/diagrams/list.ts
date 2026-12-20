import type { Diagram, Flow, FlowNode } from './types.ts';

/** One step of the list that replaces a diagram on a narrow screen. */
export interface Step {
  title: string;
  detail: string[];
  shape: 'step' | 'store' | 'choice' | 'reply';
  strong: boolean;
  group?: string;
  /** Where the reader goes from here. */
  next: { label: string; to: string; dotted: boolean }[];
}

/**
 * Put each answer directly after its question. The walk starts at the steps without an incoming
 * arrow and follows the arrows in the order in which the author wrote them.
 */
function inReadingOrder(flow: Flow): FlowNode[] {
  const seen = new Set<FlowNode>();
  const visit = (node: FlowNode) => {
    if (seen.has(node)) return;
    seen.add(node);
    for (const edge of flow.edges.filter((e) => e.from === node.id)) {
      flow.nodes.filter((n) => n.id === edge.to || n.group === edge.to).forEach(visit);
    }
  };
  const targets = new Set(flow.edges.map((edge) => edge.to));
  flow.nodes.filter((n) => !targets.has(n.id)).forEach(visit);
  flow.nodes.forEach(visit);
  return [...seen];
}

/** The same diagram as an ordered list. Screen readers get this form at every width. */
export function toSteps(diagram: Diagram): Step[] {
  if (diagram.kind === 'sequence') {
    const title = new Map(diagram.actors.map((a) => [a.id, a.title]));
    return diagram.messages.map((m) => ({
      title: m.label,
      detail: [m.from === m.to ? title.get(m.from)! : `${title.get(m.from)} → ${title.get(m.to)}`],
      shape: m.reply ? 'reply' : 'step',
      strong: false,
      next: [],
    }));
  }
  if (diagram.kind === 'model') {
    return diagram.tables.map((t) => ({
      title: t.name,
      detail: t.columns.map((c) => [c.name, c.type, c.key].filter(Boolean).join(' ')),
      shape: 'step',
      strong: false,
      next: diagram.links.filter((l) => l.from === t.name).map((l) => ({
        label: [l.fromEnd, l.label, l.toEnd].join(' '),
        to: l.to,
        dotted: false,
      })),
    }));
  }
  const group = new Map(diagram.groups.map((g) => [g.id, g.title]));
  const title = new Map(
    diagram.nodes.map((n): [string, string] => [n.id, n.shape === 'end' ? 'End' : n.title]),
  );
  const nodes = inReadingOrder(diagram).filter((n) => n.shape !== 'start' && n.shape !== 'end');
  return nodes.map((n) => ({
    title: n.title,
    detail: n.detail,
    shape: n.shape === 'store' || n.shape === 'choice' ? n.shape : 'step',
    strong: n.strong,
    group: n.group && group.get(n.group),
    next: diagram.edges.filter((e) => e.from === n.id).map((e) => ({
      label: e.label,
      to: title.get(e.to) ?? group.get(e.to) ?? e.to,
      dotted: e.dotted,
    })),
  }));
}
