/** The parts that more than one chapter of the landing page uses. */
import { type ComponentChildren, Fragment, type JSX } from 'preact';
import { site } from '../site.ts';
import { assetUrl, pageUrl } from './links.ts';
import { CopyIcon, LineIcon, MoonIcon, SunIcon, SwapIcon } from './icons.tsx';
import type { CodeLine, CodePiece } from './model.ts';
import { readCommand } from './command.ts';
import { readCode } from './inline-code.ts';
import { pieceClass } from './syntax.ts';

interface HeadProps {
  title: string;
  children?: ComponentChildren;
}

/** The start of a chapter: a noun and its definition. */
export function ChapterHead({ title, children }: HeadProps): JSX.Element {
  return (
    <div class='sec__head'>
      <h2 class='title'>{title}</h2>
      <p class='lead'>{children}</p>
    </div>
  );
}

/** The start of a part inside a chapter. */
export function PartHead({ id, title, children }: HeadProps & { id?: string }): JSX.Element {
  return (
    <div class='sub' id={id}>
      <h3 class='heading'>{title}</h3>
      <p class='compact'>{children}</p>
    </div>
  );
}

interface DocsProps {
  readonly to: string;
  /** The preview shows the sentences of the section and not its code. */
  readonly words?: boolean;
  readonly children: ComponentChildren;
}

/** A word of a sentence that leads to its section of the documentation. */
export function Docs({ to, words, children }: DocsProps): JSX.Element {
  return (
    <a class='docs' href={pageUrl(to)} data-link-preview data-words={words ? '' : undefined}>
      {children}
    </a>
  );
}

/** What the current choice is. One line for each choice, and the script shows one of them. */
export function ChoiceTexts({ choices }: { choices: readonly DocumentedChoice[] }): JSX.Element {
  return (
    <>
      {choices.map(({ value, text, link, page }, index) => {
        const [before, after] = text.split(link);
        return (
          <p key={value} class='words__text' hidden={index > 0}>
            {before}
            <Docs to={page}>{link}</Docs>
            {after}
          </p>
        );
      })}
    </>
  );
}

/** Words that stay on one line. */
export function Kept({ children }: { children: ComponentChildren }): JSX.Element {
  return <span class='nb'>{children}</span>;
}

function Piece({ piece: [text, syntax, card] }: { piece: CodePiece }): JSX.Element {
  const name = pieceClass(syntax);
  if (!name && card === undefined) return <>{text}</>;
  return <i class={name} data-type={card}>{text}</i>;
}

function Runs({ runs }: { runs: CodeLine['runs'] }): JSX.Element {
  if (runs.length === 0) return <>{' '}</>;
  return (
    <>
      {runs.map(({ kept, pieces }, run) => {
        const content = pieces.map((piece, at) => <Piece key={at} piece={piece} />);
        return kept ? <span key={run} class='nb'>{content}</span> : content;
      })}
    </>
  );
}

const indentOf = (indent: number) => indent > 0 ? { '--i': `${indent}` } : undefined;

/** So many notes stand together after the code. */
const MANY = 4;

/** What a line gives, under the line. A wide screen has them next to the code. */
function Notes({ keys, indent, of }: {
  keys: readonly string[];
  indent: number;
  of: (key: string) => ComponentChildren;
}): JSX.Element {
  return (
    <>
      {keys.map((key) => (
        <span key={key} class='note' style={{ '--i': `${indent}` }}>
          <span>{of(key)}</span>
        </span>
      ))}
    </>
  );
}

export interface CodeProps {
  /** Name of a file in `landing/samples/`. */
  sample: string;
  /** Names of the lines that get a number, in the order of the facts next to the code. */
  steps?: readonly string[];
  /** What stands under a line on a narrow screen. */
  notes?: (key: string) => ComponentChildren;
  /** What stands next to a line, inside of its row. */
  beside?: (key: string) => string;
  /** On a phone the code stops at the line with this name, and shows only its last line after it. */
  fold?: string;
}

/** A sample that the compiler has checked. A name in it shows its type. */
export function Code({ sample, steps, notes, beside, fold }: CodeProps): JSX.Element {
  const lines = site.landing.samples[sample];
  if (!lines) throw new Error(`There is no sample "${sample}".`);
  // A line can have two names. It gets the number of the first one that is a step.
  const numbers = new Map<number, number>();
  steps?.forEach((step, index) => {
    const line = lines.findIndex(({ keys }) => keys.includes(step));
    if (line < 0) throw new Error(`No line of ${sample} has the name "${step}".`);
    numbers.set(line, index + 1);
  });
  const folded = fold ? lines.findIndex(({ keys }) => keys.includes(fold)) : lines.length;
  if (folded < 0) throw new Error(`No line of ${sample} has the name "${fold}".`);
  return (
    <pre
      class='code'
      tabIndex={0}
      role='group'
      aria-label='Code. The left and right arrow keys show the types.'
      data-steps={steps ? '' : undefined}
    ><code>{lines.map(({ indent, keys, runs }, index) => (
      <Fragment key={index}>
        {index === folded && <span class='dots'>  …</span>}
        <span
          class='ln'
          data-fold={index >= folded && index < lines.length - 1 ? '' : undefined}
          data-k={keys.length > 0 ? keys.join(' ') : undefined}
          style={indentOf(indent)}
        >{numbers.has(index) && <b class='no'>{numbers.get(index)}</b>}<span class='tx'><Runs runs={runs} /></span>{beside && keys.map((key) => <span key={key} class='ln__text'>{beside(key)}</span>)}</span>
        {notes && keys.length < MANY && <Notes keys={keys} indent={indent} of={notes} />}
      </Fragment>
    ))}{notes && lines.filter(({ keys }) => keys.length >= MANY).map(({ keys, indent }) => (
      <Notes key={keys[0]} keys={keys} indent={indent} of={notes} />
    ))}</code></pre>
  );
}

/** Text with colours that is no sample, such as the answer of a model. */
export function PlainCode({ lines, view, shown }: {
  lines: readonly CodeLine[];
  view: string;
  shown: boolean;
}): JSX.Element {
  return (
    <pre class='code' tabIndex={0} data-view={view} data-on={shown ? '' : undefined}><code>{
      lines.map(({ indent, runs }, index) => (
        <span key={index} class='ln' style={indentOf(indent)}><span class='tx'><Runs
          runs={runs}
        /></span></span>
      ))
    }</code></pre>
  );
}

/** Code with the path of its file. */
export function Source({ path, hint, ...code }: CodeProps & {
  path: string;
  /** Say that a name shows its type. */
  hint?: boolean;
}): JSX.Element {
  return (
    <div class='src'>
      <p class='file'>
        <code>{path}</code>
        {hint && (
          <span class='file__tip'>
            <span class='wide'>Hover</span>
            <span class='tap'>Tap</span> a name to see its type
          </span>
        )}
      </p>
      <Code {...code} />
    </div>
  );
}

export interface Fact {
  /** Name of the line of code that gives this. */
  line: string;
  title: string;
  text: string;
}

/** What each numbered line of the code gives. */
export function FactList({ facts }: { facts: readonly Fact[] }): JSX.Element {
  return (
    <dl class='facts__list'>
      {facts.map(({ line, title, text }, index) => (
        <div key={line} data-to={line}>
          <dt>
            <b class='no'>{index + 1}</b>
            {title}
          </dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A file, and what its lines give. */
export function CodeFacts({ path, sample, facts, hidden, children }: {
  path: string;
  sample: string;
  facts: readonly Fact[];
  hidden?: boolean;
  children?: ComponentChildren;
}): JSX.Element {
  return (
    <div class='fig facts' data-lines='' hidden={hidden}>
      <Source path={path} sample={sample} steps={facts.map(({ line }) => line)} />
      <FactList facts={facts} />
      {children && <p class='caption'>{children}</p>}
    </div>
  );
}

/** A statement, a request or a value in the colours of code. `writeCode` does the same in the browser. */
export function Inline({ children }: { children: string }): JSX.Element {
  return <>{readCode(children).map((piece, at) => <Piece key={at} piece={piece} />)}</>;
}

/** A command in the colours of code. `writeCommand` does the same in the browser. */
export function Shell({ children }: { children: string }): JSX.Element {
  return (
    <>
      {readCommand(children).map(({ kept, pieces, goesOn }, index) => {
        const content = pieces.map((piece, at) => <Piece key={at} piece={piece} />);
        return (
          <Fragment key={index}>
            {goesOn ? <wbr /> : index > 0 && ' '}
            {kept ? <span class='nb'>{content}</span> : content}
          </Fragment>
        );
      })}
    </>
  );
}

/** A command with a button that copies it. A script can change it. */
export function Command({ children, label = 'Copy the command' }: {
  children: string;
  label?: string;
}): JSX.Element {
  return (
    <div class='field'>
      <code>
        <Shell>{children}</Shell>
      </code>
      <button type='button' class='icon-btn' data-copy='' aria-label={label}>
        <SwapIcon>
          <CopyIcon />
          <LineIcon name='apply' />
        </SwapIcon>
      </button>
    </div>
  );
}

/** Commands and what each of them does. The reader opens the list. */
export function CommandTable({ caption, rows }: {
  caption: string;
  rows: readonly (readonly [command: string, text: string])[];
}): JSX.Element {
  return (
    <details class='cmds'>
      <summary>
        {caption}
        <LineIcon name='down' />
      </summary>
      <table>
        <caption class='sr'>{caption}</caption>
        <tbody>
          {rows.map(([command, text]) => (
            <tr key={text}>
              <th scope='row'>
                <code>
                  <Shell>{command}</Shell>
                </code>
              </th>
              <td>{text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Small definitions side by side. */
export function Cells({ items }: { items: readonly (readonly [string, string])[] }): JSX.Element {
  return (
    <dl class='cells'>
      {items.map(([name, text]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface Choice {
  /** What the script reads. */
  value: string;
  label: string;
}

/** A choice with a sentence about it. */
export interface DocumentedChoice extends Choice {
  readonly text: string;
  /** The words of `text` that lead to the documentation. */
  readonly link: string;
  /** Page or section of the documentation. */
  readonly page: string;
}

/** A name with fewer letters gets room on its sides, so a finger can hit it. */
const SHORT = 3;

/** Choices as words. A drop marks the current one, and it flows to the next one. */
export function Words({ label, choices, current = 0, small, id }: {
  label: string;
  choices: readonly Choice[];
  /** Index of the pressed choice, or -1 for examples that nothing marks. */
  current?: number;
  small?: boolean;
  id?: string;
}): JSX.Element {
  return (
    <div class={small ? 'words words--s' : 'words'} role='group' aria-label={label} id={id}>
      {choices.map(({ value, label }, index) => (
        <button
          key={value}
          type='button'
          value={value}
          class={label.length < SHORT ? 'thin' : undefined}
          aria-pressed={current < 0 ? undefined : index === current}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Words that change one panel. The arrow keys go from tab to tab. */
export function Tabs({ label, panel, choices }: {
  label: string;
  /** Id of the panel. The id of a tab starts with it. */
  panel: string;
  choices: readonly Choice[];
}): JSX.Element {
  return (
    <div class='words' role='tablist' aria-label={label}>
      {choices.map(({ value, label }, index) => (
        <button
          key={value}
          type='button'
          role='tab'
          id={tabId(panel, value)}
          value={value}
          aria-selected={index === 0}
          aria-controls={panel}
          tabIndex={index === 0 ? 0 : -1}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function tabId(panel: string, value: string): string {
  return `${panel}-${value}`;
}

/** Two short choices next to a figure. */
export function Toggle({ label, choices }: {
  label: string;
  choices: readonly Choice[];
}): JSX.Element {
  return (
    <div class='toggle' role='group' aria-label={label}>
      {choices.map(({ value, label }, index) => (
        <button key={value} type='button' value={value} aria-pressed={index === 0}>{label}</button>
      ))}
    </div>
  );
}

/** The switch between light and dark next to a figure. */
export function SchemeSwitch(): JSX.Element {
  return (
    <div class='toggle paper-set' role='group' aria-label='Color scheme' data-scheme-switch=''>
      <button type='button' value='light' aria-pressed='true'>
        <SunIcon />Light
      </button>
      <button type='button' value='dark' aria-pressed='false'>
        <MoonIcon />Dark
      </button>
    </div>
  );
}

/** A list for a phone, where the choices don't fit as words. */
export function PickList({ label, choices, picked }: {
  label: string;
  choices: readonly string[];
  picked: string;
}): JSX.Element {
  return (
    <label class='pick-list'>
      <select aria-label={label}>
        {choices.map((name) => <option key={name} selected={name === picked}>{name}</option>)}
      </select>
      <svg viewBox='0 0 24 24' aria-hidden='true'>
        <path d='M6 9.5L12 15.5L18 9.5' />
      </svg>
    </label>
  );
}

/** The link at the end of a chapter to the page with everything. */
export function Onward({ href, id, children }: {
  href: string;
  id?: string;
  children: ComponentChildren;
}): JSX.Element {
  return (
    <p class='onward'>
      <a id={id} href={pageUrl(href)}>
        <span>{children}</span>
        <svg viewBox='0 0 24 24' aria-hidden='true'>
          <path d='M6.5 17.5L17.5 6.5M8.7 6.5H17.5V15.3' />
        </svg>
      </a>
    </p>
  );
}

const SCHEMES: readonly string[] = ['light', 'dark'];

/** A picture for each scheme and for a phone. The browser loads the one for its scheme and width. */
export function Picture({ name, text, width, height, schemes = SCHEMES }: {
  /** Start of the file names in `static/landing/`. */
  name: string;
  text: string;
  width: number;
  height: number;
  schemes?: readonly string[];
}): JSX.Element {
  return (
    <>
      {schemes.map((scheme) => (
        <picture key={scheme} data-for={scheme}>
          <source
            media='(max-width: 599px)'
            srcset={assetUrl(`landing/${name}-${scheme}-phone.webp`)}
          />
          <img
            src={assetUrl(`landing/${name}-${scheme}.webp`)}
            alt={text}
            width={width}
            height={height}
            loading='lazy'
            decoding='async'
          />
        </picture>
      ))}
    </>
  );
}

export interface DrawnPicture {
  readonly height: number;
  /** Source of what is inside the SVG. */
  readonly body: string;
}

/**
 * A figure that the server draws for a wide page. It has the height that the script will need, on a
 * phone too, so the page doesn't move when the script draws the figure for the real width.
 */
export function Drawn({ wide, phone, width, ...attributes }: {
  wide: DrawnPicture;
  phone: DrawnPicture;
  /** Width of the wide picture. */
  width: number;
} & JSX.IntrinsicElements['svg']): JSX.Element {
  return (
    <svg
      {...attributes}
      class='drawn'
      viewBox={`0 0 ${width} ${wide.height}`}
      style={{ '--height': `${wide.height}px`, '--height-phone': `${phone.height}px` }}
      dangerouslySetInnerHTML={{ __html: wide.body }}
    />
  );
}
