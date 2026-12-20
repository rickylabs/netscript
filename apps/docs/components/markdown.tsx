import type { Nodes, PhrasingContent, Table, TableCell } from 'mdast';
import type { ComponentChildren, VNode } from 'preact';
import { headingId, textOf } from '../content/page.ts';
import { CodeBlock } from './code/block.tsx';

/** Render the nodes that `content/page.ts` accepts. */
export function Markdown({ nodes }: { nodes: readonly Nodes[] }): VNode {
  return <>{nodes.map(renderNode)}</>;
}

/** Render nodes inside a line, such as the text of a heading or a message. */
export const Inline: (props: { nodes: readonly PhrasingContent[] }) => VNode = Markdown;

function renderNode(node: Nodes): ComponentChildren {
  switch (node.type) {
    case 'text':
      // Markdown has the typewriter apostrophe, and a page shows the typographic one.
      return node.value.replace(/(?<=\p{L})'(?=\p{L})/gu, '’');
    case 'paragraph':
      return <p>{node.children.map(renderNode)}</p>;
    case 'heading': {
      const Heading = `h${node.depth}` as 'h1';
      // A list of sections moves the focus to the heading.
      return <Heading id={headingId(node)} tabIndex={-1}>{node.children.map(renderNode)}</Heading>;
    }
    case 'emphasis':
      return <em>{node.children.map(renderNode)}</em>;
    case 'strong':
      return <strong>{node.children.map(renderNode)}</strong>;
    case 'delete':
      return <del>{node.children.map(renderNode)}</del>;
    case 'inlineCode':
      return <InlineCode text={node.value} />;
    case 'link':
      return <a href={node.url}>{node.children.map(renderNode)}</a>;
    case 'code':
      return <CodeBlock node={node} />;
    case 'list': {
      const figure = node.data?.figure;
      if (figure && 'html' in figure) {
        return (
          <>
            <script type='module' src={figure.assets + 'load.js'} />
            <noscript>
              <style>
                {`@import url(${figure.assets}sim.css);[data-drawing]{visibility:visible!important;height:auto!important;overflow:visible!important}`}
              </style>
            </noscript>
            <div
              style='height:1120px;overflow:hidden;visibility:hidden'
              data-drawing=''
              dangerouslySetInnerHTML={{ __html: figure.html }}
            />
          </>
        );
      }
      if (figure) {
        return (
          <div style='container-type:inline-size'>
            <style>
              {`@container (max-width:${
                figure.width - 0.01
              }px){.diagram-${figure.width}{display:none}}
              @media(forced-colors:none){@container (min-width:${figure.width}px){.diagram-${figure.width}+ol{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}}}
              @media(forced-colors:active){.diagram{display:none}}`}
            </style>
            <div
              class={'diagram-' + figure.width}
              aria-hidden='true'
              dangerouslySetInnerHTML={{ __html: figure.svg }}
            />
            <ol class='diagram-list'>{node.children.map(renderNode)}</ol>
          </div>
        );
      }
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
    case 'table':
      return <MarkdownTable table={node} />;
    case 'break':
      return <br />;
    case 'thematicBreak':
      return <hr />;
    default:
      throw new TypeError(`The site does not render "${node.type}".`);
  }
}

/** The longest word that fits on a line of a phone. */
const WORD_LIMIT = 28;

/** A browser breaks a line after each hyphen, so a word such as `--reset` gets its own element. */
function InlineCode({ text }: { text: string }): VNode {
  return (
    <code>
      {text.split(/(\s+)/).map((word, index) =>
        word.includes('-') && word.length <= WORD_LIMIT ? <span key={index}>{word}</span> : word
      )}
    </code>
  );
}

/**
 * A table with the name of its column in each cell.
 *
 * On a phone a row becomes a list of these pairs. The styles then change the display of the table,
 * and a browser would no longer announce one, so each part keeps its role in an attribute.
 */
function MarkdownTable({ table }: { table: Table }): VNode {
  const [head, ...rows] = table.children;
  const labels = head.children.map((cell) => textOf(cell.children));
  return (
    <table role='table' class='docs-table' data-columns={labels.length}>
      <thead role='rowgroup'>
        <tr role='row'>
          {head.children.map((cell, index) => (
            <th key={index} role='columnheader' scope='col'>{renderCell(cell)}</th>
          ))}
        </tr>
      </thead>
      <tbody role='rowgroup'>
        {rows.map((row, index) => (
          <tr key={index} role='row'>
            {row.children.map((cell, column) => (
              // The cell of a phone has two columns, so the text needs one element around it.
              <td key={column} role='cell' data-label={labels[column]}>
                <span>{renderCell(cell)}</span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function renderCell(cell: TableCell): ComponentChildren {
  return cell.children.map(renderNode);
}
