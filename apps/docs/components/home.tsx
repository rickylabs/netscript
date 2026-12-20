/**
 * The home page: a command beside the title, and sections that each have their own layout.
 *
 * The Markdown file names the layout of a section in a note, such as `<!-- layout: rows -->`. The
 * section then has the blocks below its heading, and the parts with a heading of their own.
 */
import { Icon, type IconProps } from '@netscript/fresh-ui/primitives';
import { NETSCRIPT_MARKS } from '@registry/lib/netscript-icons.ts';
import type { Code, Link, Paragraph } from 'mdast';
import type { ComponentChildren, VNode } from 'preact';
import { type Block, type Page, textOf } from '../content/page.ts';
import type { Role } from '../content/roles.ts';
import { ButtonLink } from './button.tsx';
import { CodeBlock, CopyButton } from './code/block.tsx';
import { FigureDrawing } from './drawings/mod.tsx';
import { Markdown } from './markdown.tsx';

/** A heading with the blocks below it. */
interface Part {
  readonly heading: Block;
  readonly blocks: readonly Block[];
}

interface Section extends Part {
  readonly parts: readonly Part[];
}

export function HomePage({ page }: { page: Page }): VNode {
  const first = page.blocks.findIndex(({ role }) => role === 'section');
  const hero = page.blocks.slice(0, first < 0 ? undefined : first);
  const sections = first < 0 ? [] : split(page.blocks.slice(first), 'section').map(readSection);
  return (
    <article class='home'>
      <header class='home-hero'>
        <div>{hero.filter(({ role }) => role === 'title' || role === 'lede').map(renderBlock)}</div>
        <div>{hero.filter(({ role }) => role !== 'title' && role !== 'lede').map(renderBlock)}</div>
      </header>
      {sections.map((section) => (
        <section
          key={section.heading.line}
          class={`home-section home-${section.heading.notes.layout ?? 'files'}`}
        >
          <SectionContent {...section} />
        </section>
      ))}
    </article>
  );
}

/** The blocks of each part, which begins at a block with the role. */
function split(blocks: readonly Block[], role: Role): readonly Part[] {
  const starts = blocks.flatMap((block, index) => block.role === role ? [index] : []);
  return starts.map((start, index) => ({
    heading: blocks[start],
    blocks: blocks.slice(start + 1, starts[index + 1]),
  }));
}

function readSection({ heading, blocks }: Part): Section {
  const first = blocks.findIndex(({ role }) => role === 'subsection');
  return first < 0 ? { heading, blocks, parts: [] } : {
    heading,
    blocks: blocks.slice(0, first),
    parts: split(blocks.slice(first), 'subsection'),
  };
}

function SectionContent({ heading, blocks, parts }: Section): VNode {
  const intro = blocks.filter(({ role }) => role === 'body');
  const rest = blocks.filter(({ role }) => role !== 'body');
  const head = (
    <div class='home-section__head'>
      <Markdown nodes={heading.nodes} />
      {intro.map(renderBlock)}
    </div>
  );
  switch (heading.notes.layout) {
    case 'rows':
      return (
        <>
          {head}
          <div>{parts.map((part) => <IncludedRow key={part.heading.line} {...part} />)}</div>
        </>
      );
    case 'placement':
      return (
        <>
          {head}
          <div class='home-placement__places'>
            {parts.map(({ heading, blocks }) => (
              <div key={heading.line}>
                <Markdown nodes={heading.nodes} />
                {blocks.filter(({ role }) => role !== 'caption').map(renderBlock)}
              </div>
            ))}
          </div>
          {parts.flatMap(({ blocks }) => blocks).filter(({ role }) => role === 'caption')
            .map(renderBlock)}
        </>
      );
    case 'terms':
      // The text with the link belongs to the list and not to the heading.
      return (
        <>
          <div class='home-section__head'>
            <Markdown nodes={heading.nodes} />
          </div>
          <div>{blocks.map(renderBlock)}</div>
        </>
      );
    case 'links':
      return (
        <>
          {head}
          <ul role='list'>
            {parts.map(({ heading, blocks }) => (
              <li key={heading.line}>
                <Markdown nodes={heading.nodes} />
                <Icon name='arrow-right' size={18} />
                {blocks.map(renderBlock)}
              </li>
            ))}
          </ul>
        </>
      );
    default:
      return (
        <>
          {head}
          {rest.map(renderBlock)}
          {parts.map((part) => <ExampleRow key={part.heading.line} {...part} />)}
        </>
      );
  }
}

const BESIDE: ReadonlySet<Role> = new Set(['body', 'margin-note']);

/** A text beside the code that it is about. */
function ExampleRow({ heading, blocks }: Part): VNode {
  return (
    <div class='home-example'>
      <div>
        <div class='home-example__head' data-number={heading.notes.number}>
          <Markdown nodes={heading.nodes} />
        </div>
        {blocks.filter(({ role }) => BESIDE.has(role)).map(renderBlock)}
      </div>
      <div>{blocks.filter(({ role }) => !BESIDE.has(role)).map(renderBlock)}</div>
    </div>
  );
}

/** A part of NetScript with the command that adds it. */
function IncludedRow({ heading, blocks }: Part): VNode {
  const code = blocks.find(({ role }) => role === 'code')?.nodes[0] as Code | undefined;
  const [program, ...options] = code?.value.split(' ') ?? [];
  return (
    <div class='home-row'>
      <Icon name={heading.notes.mark as IconProps['name']} size={28} iconSet={NETSCRIPT_MARKS} />
      <Markdown nodes={heading.nodes} />
      {blocks.filter(({ role }) => role !== 'code').map(renderBlock)}
      {code && (
        <div class='code-command'>
          <code class='code-block__line'>
            <span>{program}</span> {options.join(' ')}
          </code>
          <CopyButton />
        </div>
      )}
    </div>
  );
}

function renderBlock({ role, nodes, part, line }: Block): VNode {
  return <div key={line} class={`docs-${role}`}>{contentOf({ role, nodes, part })}</div>;
}

function contentOf(
  { role, nodes, part }: Pick<Block, 'role' | 'nodes' | 'part'>,
): ComponentChildren {
  if (role === 'code') {
    const choices = part && 'choices' in part ? part.choices : undefined;
    return <CodeBlock node={nodes[0] as Code} choices={choices} />;
  }
  if (part && 'drawing' in part) {
    return (
      <>
        <FigureDrawing drawing={part.drawing} full />
        <Markdown nodes={nodes} />
      </>
    );
  }
  return nodes.map((node, index) => {
    const link = node.type === 'paragraph' ? onlyLink(node) : undefined;
    return link
      ? <ButtonLink key={index} text={textOf(link.children)} icon='arrow-right' href={link.url} />
      : <Markdown key={index} nodes={[node]} />;
  });
}

/** A link that is alone in its paragraph is a button. */
function onlyLink({ children }: Paragraph): Link | undefined {
  const [link, ...others] = children;
  return others.length === 0 && link?.type === 'link' ? link : undefined;
}
