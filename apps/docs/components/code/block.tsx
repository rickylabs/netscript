import { Icon, type IconProps } from '@netscript/fresh-ui/primitives';
import { NETSCRIPT_ICONS } from '@registry/lib/netscript-icons.ts';
import type { Code } from 'mdast';
import type { ComponentChildren, Context, VNode } from 'preact';
import { createContext, Fragment } from 'preact';
import { useContext } from 'preact/hooks';
import type { Choices } from '../../content/choices.ts';
import type { Token } from '../../content/code/highlight.ts';
import type {
  CodeBlock as CodeBlockData,
  CodeFile,
  CodeLine,
  CodeView as CodeViewData,
  ExampleCase,
} from '../../content/code/model.ts';
import { CommandChoices } from './choices.tsx';
import { TypeCardTemplate } from './type-card.tsx';

/** Initial state for the code well and its wrap control. */
export const WrapLines: Context<boolean> = createContext(false);

export interface CodeBlockProps {
  readonly node: Code;
  /** What the command prints, in the same box. */
  readonly output?: Code;
  /** Lists below the command, or beside its name when there is one list. */
  readonly choices?: Choices;
}

/**
 * Code as `content/code/pass.ts` prepared it. The browser gets finished HTML, and
 * `client/code.ts` adds the tabs, the type cards and the copy buttons to it.
 */
export function CodeBlock({ node, output, choices }: CodeBlockProps): VNode {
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
  const outputFile = output?.data?.block?.type === 'files' ? output.data.block.files[0] : undefined;
  return <CodeView block={block} output={outputFile} choices={choices} />;
}

export interface CodeViewProps extends Pick<CodeBlockProps, 'choices'> {
  readonly block: CodeViewData;
  readonly output?: CodeFile;
}

/** The box of a code block with everything that belongs to it. */
export function CodeView({ block, output, choices }: CodeViewProps): VNode {
  return (
    <div
      class='code-block'
      data-wrap={useContext(WrapLines) ? '' : undefined}
      id={block.id}
      data-type={block.type}
      data-view={block.type === 'changes' ? 'changes' : undefined}
      data-types={block.data}
      data-choices={choices && ''}
    >
      <BlockContent block={block} choices={choices?.starters ? undefined : choices} />
      {choices?.starters && <CommandChoices choices={choices} />}
      {output && <OutputText file={output} />}
      {block.cards.map((card) => <TypeCardTemplate key={card.id} card={card} />)}
    </div>
  );
}

function BlockContent({ block, choices }: Pick<CodeViewProps, 'block' | 'choices'>): VNode {
  switch (block.type) {
    case 'files':
      return block.files.length > 1
        ? <FileTabs id={block.id} files={block.files} initialRuntime={block.initialRuntime} />
        : <SingleFile file={block.files[0]} choices={choices} />;
    case 'changes':
      return <Changes file={block.file} versions={block.versions} />;
    case 'cases':
      return <Cases name={block.name} cases={block.cases} />;
  }
}

function SingleFile({ file, choices }: { file: CodeFile; choices?: Choices }): VNode {
  return (
    <>
      {file.name && (
        <Head name={file.name} kind={file.kind}>
          {choices && <CommandChoices choices={choices} />}
          <WrapButton />
          <CopyButton />
        </Head>
      )}
      <Lines name={file.name} lines={file.lines} />
      {!file.name && (
        <>
          <WrapButton />
          <CopyButton />
        </>
      )}
    </>
  );
}

/** Without a script, the files stand below one another, each with its name. */
function FileTabs(
  { id, files, initialRuntime }: {
    id: string;
    files: readonly CodeFile[];
    initialRuntime?: string;
  },
): VNode {
  const names = files.map(({ name = '' }) => name);
  const active = Math.max(0, names.indexOf(initialRuntime ?? ''));
  const labelOf = (name: string) => {
    const label = baseName(name);
    return names.filter((other) => baseName(other) === label).length > 1 ? name : label;
  };
  return (
    <>
      <div class='code-block__tabs'>
        <div role='tablist' aria-label={initialRuntime ? 'Runtime' : 'Files'}>
          {names.map((name, index) => (
            <button
              key={name}
              type='button'
              role='tab'
              id={`${id}-tab-${index}`}
              aria-controls={`${id}-file-${index}`}
              aria-selected={index === active}
              tabIndex={index === active ? undefined : -1}
              title={name}
              data-file={name}
            >
              {initialRuntime ? <span class='docs-raised'>{labelOf(name)}</span> : labelOf(name)}
            </button>
          ))}
        </div>
        <WrapButton />
        <CopyButton />
      </div>
      {files.map((file, index) => (
        <div
          key={file.name}
          class='code-block__file'
          role='tabpanel'
          id={`${id}-file-${index}`}
          aria-labelledby={`${id}-tab-${index}`}
          data-selected={index === active || undefined}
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
        <WrapButton />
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
        <WrapButton />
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
  const indent = /^ */.exec(tokens[0]?.[0] ?? '')![0].length;
  return (
    <span
      class='code-block__line'
      id={id}
      style={indent ? `--indent:${indent}` : undefined}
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
function OutputText({ file: { name, language, lines } }: { file: CodeFile }): VNode {
  const label = name ?? (language === 'json' ? 'Response' : 'Output');
  return (
    <div class='code-output__text'>
      <p>{label}</p>
      <pre role='group' aria-label={label} tabIndex={0}><code>{lines.map(({ tokens }, index) => (
        <Fragment key={index}>
          {index > 0 && '\n'}
          <OutputLine tokens={tokens} />
        </Fragment>
      ))}</code></pre>
    </div>
  );
}

const DONE = '✅';

/** The fonts of the page have no sign for a finished command, so an icon stands for it. */
function OutputLine({ tokens }: { tokens: readonly Token[] }): VNode {
  const [first, ...rest] = tokens;
  if (!first?.[0].startsWith(DONE)) return <Tokens tokens={tokens} />;
  return (
    <>
      <Glyph name='check' size={16} />
      {first[0].slice(DONE.length)}
      <Tokens tokens={rest} />
    </>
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

export function WrapButton(): VNode {
  const wrapped = useContext(WrapLines);
  return (
    <button
      type='button'
      class='code-block__action code-block__wrap'
      aria-label='Wrap lines'
      title={wrapped ? 'Scroll lines' : 'Wrap lines'}
      aria-pressed={wrapped}
    >
      <svg
        width='20'
        height='20'
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        stroke-width='1.8'
        stroke-linecap='round'
        stroke-linejoin='round'
        aria-hidden='true'
      >
        <path d='M3 6h18M3 12h15a3 3 0 1 1 0 6h-4M16 15l-3 3 3 3M3 18h6' />
      </svg>
    </button>
  );
}

export function CopyButton(): VNode {
  return (
    <button
      type='button'
      class='code-block__action code-block__copy'
      aria-label='Copy code'
      title='Copy code'
    >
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
