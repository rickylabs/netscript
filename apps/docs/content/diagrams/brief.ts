import type { Diagram, FlowGroup } from './types.ts';

/** A loose group with more parts than this is one shape in the overview. */
const MANY = 6;

/**
 * The same diagram for the overview. A group has its short name, without what follows the colon. A
 * large group whose parts have no arrows of their own is one shape that says how many parts it has.
 */
export function brief(diagram: Diagram): Diagram {
  if (diagram.kind !== 'flow') return diagram;
  const linked = new Set(diagram.edges.flatMap((edge) => [edge.from, edge.to]));
  const partsOf = (group: FlowGroup) => diagram.nodes.filter((node) => node.group === group.id);
  const large = new Set(
    diagram.groups.filter((group) => {
      const parts = partsOf(group);
      return parts.length > MANY && !parts.some((part) => linked.has(part.id));
    }),
  );
  const title = (group: FlowGroup) => ({
    ...group.title,
    text: group.title.text.replace(/: .*$/, ''),
  });
  return {
    ...diagram,
    groups: diagram.groups.filter((group) => !large.has(group))
      .map((group) => ({ ...group, title: title(group) })),
    nodes: [
      ...diagram.nodes.filter((node) => ![...large].some((group) => group.id === node.group)),
      ...[...large].map((group) => {
        const parts = partsOf(group);
        const name = title(group);
        return {
          ...parts[0],
          id: group.id,
          title: { ...name, text: `${name.text}, ${parts.length} parts` },
          detail: [],
          group: group.parent,
          strong: parts.some((part) => part.strong),
        };
      }),
    ],
  };
}
