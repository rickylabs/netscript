import { Icon, type IconProps } from '@netscript/fresh-ui/primitives';
import { NETSCRIPT_ICONS } from '@registry/lib/netscript-icons.ts';
import type { Code } from 'mdast';
import type { ComponentChildren, VNode } from 'preact';
import { Fragment } from 'preact';
import type { Token } from '../../content/code/highlight.ts';
import type {
  CodeBlock as CodeBlockData,
  CodeFile,
  CodeLine,
  CodeView,
  ExampleCase,
} from '../../content/code/model.ts';
import { TypeCardTemplate } from './type-card.tsx';

export interface CodeBlockProps {
  readonly node: Code;
  /** What the command prints, in the same box. */
  readonly output?: Code;
}

/**
 * Code as `content/code/pass.ts` prepared it. The browser gets finished HTML, and
 * `client/code.ts` adds the tabs, the type cards and the copy buttons to it.
 */
export function CodeBlock({ node, output }: CodeBlockProps): VNode {
  const block: CodeBlockData | undefined = node.data?.block;
  if (!block) return <pre tabIndex={0}><code>{node.value}</code></pre>;
  if (block.type === 'check') return <LastCheck day={block.day} version={block.version} />;
  const [first] = block.type === 'files' ? block.files : [];
  if (first?.kind === 'output') {
    return (
      <div class='code-output'>
        <OutputText file={first} />
      </div>
    );
  }
  return (
    <div
      class='code-block'
      id={block.id}
      data-type={block.type}
      data-view={block.type === 'changes' ? 'changes' : undefined}
      data-types={block.data}
    >
      <BlockContent block={block} />
      {output?.data?.block?.type === 'files' && <OutputText file={output.data.block.files[0]} />}
      {block.cards.map((card) => <TypeCardTemplate key={card.id} card={card} />)}
    </div>
  );
}

function BlockContent({ block }: { block: CodeView }): VNode {
  switch (block.type) {
    case 'files':
      return block.files.length > 1
        ? <FileTabs id={block.id} files={block.files} />
        : <SingleFile file={block.files[0]} />;
    case 'changes':
      return <Changes file={block.file} versions={block.versions} />;
    case 'cases':
      return <Cases name={block.name} cases={block.cases} />;
  }
}

function SingleFile({ file }: { file: CodeFile }): VNode {
  return (
    <>
      {file.name && (
        <Head name={file.name} kind={file.kind}>
          <CopyButton />
        </Head>
      )}
      <Lines name={file.name} lines={file.lines} />
      {!file.name && <CopyButton />}
    </>
  );
}

/** Without a script, the files stand below one another, each with its name. */
function FileTabs({ id, files }: { id: string; files: readonly CodeFile[] }): VNode {
  const names = files.map(({ name = '' }) => name);
  const labelOf = (name: string) => {
    const label = baseName(name);
    return names.filter((other) => baseName(other) === label).length > 1 ? name : label;
  };
  return (
    <>
      <div class='code-block__tabs'>
        <div role='tablist' aria-label='Files'>
          {names.map((name, index) => (
            <button
              key={name}
              type='button'
              role='tab'
              id={`${id}-tab-${index}`}
              aria-controls={`${id}-file-${index}`}
              aria-selected={index === 0}
              tabIndex={index === 0 ? undefined : -1}
              title={name}
              data-file={name}
            >
              {labelOf(name)}
            </button>
          ))}
        </div>
        <CopyButton />
      </div>
      {files.map((file, index) => (
        <div
          key={file.name}
          class='code-block__file'
          role='tabpanel'
          id={`${id}-file-${index}`}
          aria-labelledby={`${id}-tab-${index}`}
          data-selected={index === 0 || undefined}
        >
          <Head name={file.name!} kind={file.kind} />
          <Lines name={file.name} lines={file.lines} />
        </div>
      ))}
    </>
  );
}

function Changes(
  { file, versions: [before, after] }: { file: CodeFile; versions: readonly [string, string] },
): VNode {
  const views = [['before', before], ['changes', 'Changes'], ['after', after]] as const;
  return (
    <>
      <Head name={file.name} kind={file.kind}>
        <div class='code-block__views' role='group' aria-label='Version'>
          {views.map(([view, label]) => (
            <button key={view} type='button' aria-pressed={view === 'changes'} data-show={view}>
              {label}
            </button>
          ))}
        </div>
        <CopyButton />
      </Head>
      <Lines name={file.name} lines={file.lines} signs />
    </>
  );
}

function Cases({ name, cases }: { name?: string; cases: readonly ExampleCase[] }): VNode {
  return (
    <>
      <Head name={name} kind='file'>
        <div class='code-block__cases' role='group' aria-label='Example'>
          {cases.map(({ label }, index) => (
            <button key={label} type='button' aria-pressed={index === 0} data-case={index}>
              {label}
            </button>
          ))}
        </div>
        <CopyButton />
      </Head>
      {cases.map(({ label, lines, error }, index) => (
        <div key={label} class='code-block__case' data-selected={index === 0 || undefined}>
          <p class='code-block__case-name'>{label}</p>
          <Lines name={name} lines={lines} error={error} />
        </div>
      ))}
    </>
  );
}

function Head(
  { name, kind, children }: {
    name?: string;
    kind: CodeFile['kind'];
    children?: ComponentChildren;
  },
): VNode {
  const base = baseName(name ?? '');
  return (
    <div class='code-block__head'>
      <Glyph name={iconOf(kind, base)} size={16} />
      <span class='code-block__name'>
        {name && <span class='code-block__folder'>{name.slice(0, -base.length)}</span>}
        {base}
      </span>
      {children}
    </div>
  );
}

function iconOf(kind: CodeFile['kind'], name: string): IconProps['name'] {
  if (kind === 'terminal') return 'terminal';
  return name === 'Signature' ? 'function' : 'file-code';
}

function Lines(
  { name, lines, signs, error }: {
    name?: string;
    lines: readonly CodeLine[];
    signs?: boolean;
    error?: ExampleCase['error'];
  },
): VNode {
  return (
    // The keyboard can scroll a long line into view.
    <pre
      role='group'
      aria-label={name ? baseName(name) : 'Code'}
      tabIndex={0}
    ><code>{lines.map((line, index) => (
      <Fragment key={index}>
        <Line line={line} sign={signs} />
        {error?.line === index && <CompilerMessage {...error} />}
      </Fragment>
    ))}</code></pre>
  );
}

const SIGNS = {
  added: ['+', 'Added line: '],
  removed: ['−', 'Removed line: '],
  wrong: ['', 'Line with an error: '],
} as const;

/** The numbers and prompts come from the styles, so that nobody selects or copies them. */
function Line({ line, sign }: { line: CodeLine; sign?: boolean }): VNode {
  const { tokens, number, focus, change, prompt, id } = line;
  const [mark, label] = change ? SIGNS[change] : ['', ''];
  return (
    <span
      class='code-block__line'
      id={id}
      data-number={number}
      data-prompt={prompt}
      data-focus={focus}
      data-change={change}
    >
      {(sign || change) && (
        <span class='code-block__sign'>
          {mark}
          {label && <span class='code-block__hidden'>{label}</span>}
        </span>
      )}
      <Tokens tokens={tokens} />
      {'\n'}
    </span>
  );
}

export function Tokens({ tokens }: { tokens: readonly Token[] }): VNode {
  return (
    <>
      {tokens.map(([text, syntax, card, wrong], index) =>
        syntax || card || wrong
          ? (
            <span
              key={index}
              class={syntax ? `code-${syntax}` : undefined}
              data-type={card || undefined}
              data-wrong={wrong}
            >
              {text}
            </span>
          )
          : text
      )}
    </>
  );
}

/** What the compiler says about the line above it. */
function CompilerMessage({ message, cause }: { message: string; cause?: string }): VNode {
  return (
    <span class='code-block__message'>
      <Glyph name='error' size={18} />
      <span>
        <span class='code-block__hidden'>Compiler message:</span>
        {message}
        {cause && <span class='code-block__cause'>{cause}</span>}
      </span>
    </span>
  );
}

/** What a command prints or a request returns. Its label says which of the two. */
function OutputText({ file: { language, lines } }: { file: CodeFile }): VNode {
  const label = language === 'json' ? 'Response' : 'Output';
  return (
    <div class='code-output__text'>
      <p>{label}</p>
      <pre role='group' aria-label={label} tabIndex={0}><code>{lines.map(({ tokens }, index) => (
        <Fragment key={index}>
          {index > 0 && '\n'}
          <Tokens tokens={tokens} />
        </Fragment>
      ))}</code></pre>
    </div>
  );
}

function LastCheck({ day, version }: { day: string; version: string }): VNode {
  const date = new Date(`${day}T00:00:00Z`)
    .toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
  return (
    <p class='code-check'>
      <Glyph name='check' size={18} />
      <span>
        The compiler checked the code on this page on <time dateTime={day}>{date}</time>{' '}
        with NetScript {version}.
      </span>
    </p>
  );
}

function CopyButton(): VNode {
  return (
    <button type='button' class='code-block__copy' aria-label='Copy code' title='Copy code'>
      <Glyph name='copy' size={20} />
      <Glyph name='check' size={20} />
    </button>
  );
}

function Glyph({ name, size }: Pick<IconProps, 'name' | 'size'>): VNode {
  return <Icon name={name} size={size} iconSet={NETSCRIPT_ICONS} />;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
