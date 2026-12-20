import type { Nodes, TableRow } from 'mdast';
import type { ComponentChildren, VNode } from 'preact';
import { headingId } from '../content/page.ts';

/** Render the nodes that `content/page.ts` accepts. */
export function Markdown({ nodes }: { nodes: readonly Nodes[] }): VNode {
  return <>{nodes.map(renderNode)}</>;
}

function renderNode(node: Nodes): ComponentChildren {
  switch (node.type) {
    case 'text':
      return node.value;
    case 'paragraph':
      return <p>{node.children.map(renderNode)}</p>;
    case 'heading': {
      const Heading = `h${node.depth}` as 'h1';
      return <Heading id={headingId(node)}>{node.children.map(renderNode)}</Heading>;
    }
    case 'emphasis':
      return <em>{node.children.map(renderNode)}</em>;
    case 'strong':
      return <strong>{node.children.map(renderNode)}</strong>;
    case 'delete':
      return <del>{node.children.map(renderNode)}</del>;
    case 'inlineCode':
      return <code>{node.value}</code>;
    case 'link':
      return <a href={node.url}>{node.children.map(renderNode)}</a>;
    case 'code':
      return (
        // The keyboard can scroll a long line into view.
        <pre
          tabIndex={0}
        ><code class={node.lang ? `language-${node.lang}` : undefined}>{node.value}</code></pre>
      );
    case 'list': {
      const List = node.ordered ? 'ol' : 'ul';
      return <List start={node.start ?? undefined}>{node.children.map(renderNode)}</List>;
    }
    case 'listItem':
      return (
        <li>
          {node.children.map((child) =>
            // The only paragraph of an item is its text.
            child.type === 'paragraph' && !node.spread
              ? child.children.map(renderNode)
              : renderNode(child)
          )}
        </li>
      );
    case 'blockquote':
      return <blockquote>{node.children.map(renderNode)}</blockquote>;
    case 'table': {
      const [head, ...rows] = node.children;
      return (
        <table>
          <thead>{renderRow(head, true)}</thead>
          <tbody>{rows.map((row) => renderRow(row, false))}</tbody>
        </table>
      );
    }
    case 'break':
      return <br />;
    case 'thematicBreak':
      return <hr />;
    default:
      throw new TypeError(`The site does not render "${node.type}".`);
  }
}

function renderRow(row: TableRow, head: boolean): VNode {
  return (
    <tr>
      {row.children.map((cell, index) =>
        head
          ? <th key={index} scope='col'>{cell.children.map(renderNode)}</th>
          : <td key={index}>{cell.children.map(renderNode)}</td>
      )}
    </tr>
  );
}
