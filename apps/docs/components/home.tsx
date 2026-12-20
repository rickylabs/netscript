/** Home sections share their headings, links and checked code with the Markdown copy. */
import { Icon, type IconName } from '@netscript/fresh-ui/primitives';
import type { Link, RootContent } from 'mdast';
import type { VNode } from 'preact';
import { type Block, type Page, textOf } from '../content/page.ts';
import { ButtonLink } from './button.tsx';
import { CopyButton } from './code/block.tsx';
import { Markdown } from './markdown.tsx';

interface Part {
  heading: Block;
  blocks: readonly Block[];
}

function split(blocks: readonly Block[], role: Block['role']): Part[] {
  const starts = blocks.flatMap((b, i) => b.role === role ? [i] : []);
  return starts.map((start, i) => ({
    heading: blocks[start],
    blocks: blocks.slice(start + 1, starts[i + 1]),
  }));
}

function links(node: RootContent): Link[] {
  if (node.type !== 'paragraph') throw new Error('Expected a paragraph of home links');
  return node.children.filter((child): child is Link => child.type === 'link');
}

function Links({ node }: { node: RootContent }): VNode {
  return (
    <>
      {links(node).map((link) => (
        <a key={link.url} href={link.url}>
          {textOf(link.children)}
          <Icon name='arrow-right' size={13} />
        </a>
      ))}
    </>
  );
}

function Command({ node }: { node: RootContent }): VNode {
  if (node.type !== 'code') throw new Error('Expected a shell command');
  return (
    <div data-copy-block='' class='home-command'>
      <Icon name='terminal' size={18} />
      <pre><code>{node.value}</code></pre>
      <CopyButton />
    </div>
  );
}

function Edge({ label }: { label: string }): VNode {
  return (
    <>
      <span>{label}</span>
      <svg aria-hidden='true' width='100%' height='14'>
        <line x1='0' x2='100%' y1='7' y2='7' />
        <svg x='100%' overflow='visible'>
          <path d='M-7 2l6 5-6 5' />
        </svg>
      </svg>
    </>
  );
}

/** The caller stays outside both switchable panels. */
function Placement({ heading, blocks }: Part): VNode {
  const caller = blocks[0].nodes[0];
  if (caller.type !== 'code') throw new Error('Expected the service caller');
  const callerFile = blocks[0].notes.file?.replace(/\s*\(excerpt\)$/, '');
  if (!callerFile) throw new Error('Expected the service caller file path');
  const [inside, unified, separate, remote, more] = blocks[1].nodes;
  return (
    <section class='placement panel' data-switch=''>
      <div class='place-head'>
        <Markdown nodes={heading.nodes} />
        <Tabs
          id='placement'
          label='Service placement'
          names={[textOf([inside]), textOf([separate])]}
        />
      </div>
      <div class='caller'>
        <span>
          <Icon name='file-code' size={16} />
          {callerFile}
        </span>
        <pre><code>{caller.value}</code></pre>
      </div>
      {[unified, remote].map((command, i) => (
        <div
          key={i}
          role='tabpanel'
          id={'placement-' + i}
          aria-labelledby={'placement-tab-' + i}
          hidden={i !== 0}
        >
          <div class='place-diagram' data-separate={i === 1 || undefined}>
            <div class='enclosure'>
              <span>WEB APP</span>
              <div class='docs-raised node'>
                <Icon name='globe' size={16} />SDK client
              </div>
            </div>
            <div class='edge active'>
              <Edge label={i ? 'HTTP' : 'In process'} />
            </div>
            <div class='enclosure'>
              {i === 1 && <span>MEMBERS SERVICE</span>}
              <div class='docs-raised node active'>
                <Icon name='server' size={16} />Members
              </div>
            </div>
          </div>
          <Command node={command} />
        </div>
      ))}
      <Links node={more} />
    </section>
  );
}

const areas = ['terminal', 'layers', 'workflow', 'bot', 'shield', 'globe', 'activity'] as const;
function Index({ parts }: { parts: Part[] }): VNode {
  return (
    <div class='areas'>
      {parts.map(({ heading, blocks }, i) => (
        <section key={heading.line}>
          <div>
            <Icon name={areas[i]} size={22} />
            <Markdown nodes={heading.nodes} />
          </div>
          <Markdown nodes={blocks[0].nodes} />
        </section>
      ))}
    </div>
  );
}

interface TabProps {
  id: string;
  label: string;
  names: string[];
}
function Tabs({ id, label, names }: TabProps): VNode {
  return (
    <>
      <div role='tablist' aria-label={label}>
        {names.map((name, i) => (
          <button
            key={name}
            type='button'
            role='tab'
            id={id + '-tab-' + i}
            aria-controls={id + '-' + i}
            aria-selected={i === 0}
            tabIndex={i === 0 ? 0 : -1}
          >
            {name}
          </button>
        ))}
      </div>
      {id !== 'placement' && (
        <label class='path-choice'>
          <select aria-label={label}>
            {names.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select>
          <Icon name='chevron-down' size={16} />
        </label>
      )}
    </>
  );
}

const icons: Record<string, IconName> = {
  'Web page': 'globe',
  'SDK client': 'code',
  Service: 'server',
  Database: 'database',
  Worker: 'workflow',
  Agent: 'bot',
  Directory: 'database',
  Session: 'shield',
  Stream: 'activity',
};
function Path({ heading, blocks }: Part): VNode {
  const [path, caption, views] = blocks[0].nodes;
  return (
    <>
      <div class='path'>
        <div class='docs-sr'>
          <Markdown nodes={heading.nodes} />
        </div>
        {links(path).map((link, i) => {
          const label = textOf(link.children);
          return (
            <a
              key={link.url}
              href={link.url}
              class={(i % 2 ? 'edge' : 'docs-raised node') + (i === 3 || i === 4 ? ' active' : '')}
            >
              {i % 2 ? <Edge label={label} /> : (
                <>
                  <Icon name={icons[label] ?? 'layers'} size={16} />
                  {label}
                </>
              )}
            </a>
          );
        })}
      </div>
      <div class='views'>
        <Markdown nodes={[caption]} />
        <Links node={views} />
      </div>
    </>
  );
}

function Example({ heading, blocks }: Part): VNode {
  const code = blocks[0].nodes[0];
  if (code.type !== 'code') throw new Error('Expected an example');
  const block = code.data?.block;
  if (block?.type !== 'files') throw new Error('Expected a checked home example');
  const lines = block.files[0].lines;
  const [first, second, more] = blocks[1].nodes;
  const source = lines.map(({ tokens, focus }, i) => (
    <span key={i} data-line={i + 1} data-focus={focus || undefined}>
      {tokens.map(([text, kind], j) =>
        kind && ['string', 'function', 'keyword'].includes(kind)
          ? <span key={j} class={'code-' + kind}>{text}</span>
          : text
      )}
      {i < lines.length - 1 ? '\n' : ''}
    </span>
  ));
  return (
    <div class='example'>
      <pre tabIndex={0}><code>{source}</code></pre>
      <div>
        <Markdown nodes={[...heading.nodes, first, second]} />
        <Links node={more} />
      </div>
    </div>
  );
}

function Section({ heading, blocks }: Part): VNode {
  const id = heading.notes.layout;
  const [more, intro] = blocks[0].nodes;
  const parts = split(blocks, 'subsection');
  const examples = id === 'examples';
  return (
    <section class={'home-section ' + id}>
      <Markdown nodes={heading.nodes} />
      <Links node={more} />
      {intro && <Markdown nodes={[intro]} />}
      {id === 'index'
        ? <Index parts={parts} />
        : id !== 'links' && (
          <div class='panel' data-switch='' data-copy-block={examples ? '' : undefined}>
            <div class='tab-bar'>
              <Tabs
                id={id}
                label={textOf(heading.nodes)}
                names={parts.map(({ heading }) =>
                  heading.notes.tab ?? textOf(heading.nodes)
                )}
              />
              {examples && (
                <>
                  <span>TypeScript excerpt</span>
                  <CopyButton />
                </>
              )}
            </div>
            {parts.map((part, i) => (
              <div
                key={i}
                role='tabpanel'
                id={id + '-' + i}
                aria-labelledby={id + '-tab-' + i}
                hidden={i !== 0}
              >
                {examples ? <Example {...part} /> : <Path {...part} />}
              </div>
            ))}
          </div>
        )}
    </section>
  );
}

export function HomePage({ page }: { page: Page }): VNode {
  const [title, lede, command, buttons] = page.blocks;
  const [placement, ...sections] = split(page.blocks, 'section');
  return (
    <article class='home'>
      <header class='home-hero'>
        <div>
          <span>DOCUMENTATION</span>
          <Markdown nodes={[...title.nodes, ...lede.nodes]} />
          <Command node={command.nodes[0]} />
          <div class='actions'>
            {links(buttons.nodes[0]).map((link, i) => (
              <ButtonLink
                key={link.url}
                text={textOf(link.children)}
                href={link.url}
                primary={i === 0}
                icon={i === 0 ? 'arrow-right' : undefined}
              />
            ))}
          </div>
        </div>
        <Placement {...placement} />
      </header>
      {sections.map((section) => <Section key={section.heading.line} {...section} />)}
    </article>
  );
}
