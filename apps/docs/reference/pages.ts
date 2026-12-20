/**
 * Writes each record as a page, with the roles of the pages in `docs/content/`.
 *
 * The result is a `Page`, so the Markdown copy and the layout treat it like a written one.
 */
import type { BlockContent, PhrasingContent, RootContent, TableRow } from 'mdast';
import type { FrontMatter } from '../content/front-matter.ts';
import { pageAddress } from '../content/links.ts';
import { type Block, type Page, parseBody, textOf } from '../content/page.ts';
import type { Role } from '../content/roles.ts';
import type {
  CommandRecord,
  FieldRecord,
  FormRecord,
  ModuleRecord,
  NameKind,
  NameRecord,
  Reference,
  SourcePlace,
} from './types.ts';

export interface ReferencePagesOptions {
  /** Address of the built site, with a slash at its end. */
  readonly baseUrl: string;
  /** Address of a file in the repository, up to its path. */
  readonly sourceUrl: string;
  /** The written pages. Their `symbols` and `commands` name the records that they use. */
  readonly pages: readonly Page[];
  /** True when colliding records move to `/exports` or `/generated` and can link back to the written page. */
  readonly separateWritten?: boolean;
}

const NO_TEXT = 'The source has no description.';

/** The order of the sections, and the name of each kind in the list of exports. */
const KINDS: Readonly<Record<NameKind, string>> = {
  function: 'Function',
  class: 'Class',
  variable: 'Constant',
  enum: 'Enum',
  namespace: 'Namespace',
  interface: 'Interface',
  type: 'Type',
};

/** One page for each module and each command. */
export function referencePages(
  reference: Reference,
  options: ReferencePagesOptions,
): readonly Page[] {
  return [
    ...reference.modules.map((record) => modulePage(record, options)),
    ...reference.commands.map((record) => commandPage(record, options)),
  ];
}

export function modulePage(record: ModuleRecord, options: ReferencePagesOptions): Page {
  const { specifier, names } = record;
  const [lede, ...description] = markdown(record.description);
  const order: readonly string[] = Object.keys(KINDS);
  const sorted = [...names].sort((left, right) =>
    order.indexOf(left.kind) - order.indexOf(right.kind)
  );
  return {
    key: record.key,
    file: record.source.file,
    frontMatter: frontMatter(
      'reference',
      specifier,
      `Look up the exports of \`${specifier}\``,
      'You import from this module and need a signature, an option, a default or an error',
      { symbols: names.map(({ name }) => `${specifier}#${name}`) },
    ),
    blocks: [
      block('title', [heading(1, specifier)]),
      block('lede', [lede ?? paragraph(NO_TEXT)]),
      ...description.map((node) => block(roleOf(node), [node])),
      ...(sorted.length ? [code('ts', importLine(specifier, sorted), 'Import')] : []),
      block('meta', [
        paragraph(
          'Package ',
          inlineCode(record.package),
          ', entry point ',
          inlineCode(specifier),
          '. ',
          sourceLink(record.source, options),
          '.',
        ),
      ]),
      ...sorted.flatMap((name) => nameBlocks(name, options)),
      ...(names.length
        ? [
          block('section', [heading(2, 'Exports')]),
          table(
            ['Name', 'Kind', 'Purpose'],
            names.map(({ name, kind, description }) => [
              [inlineCode(name)],
              [plain(KINDS[kind])],
              summary(description),
            ]),
          ),
        ]
        : [block('body', [paragraph('This module exports no names. Import it for its effect.')])]),
      ...nextBlock(
        options.pages.filter(({ key, frontMatter }) =>
          (options.separateWritten || key !== record.key) &&
          frontMatter.symbols.some((symbol) => symbol.split('#')[0] === specifier)
        ),
        options,
      ),
    ],
    replaces: [],
  };
}

export function commandPage(record: CommandRecord, options: ReferencePagesOptions): Page {
  const { command, description, usage } = record;
  const file = 'packages/cli/src/public/features/root/public-command-tree.ts';
  const commandHref = (key: string) => pageAddress(options.baseUrl, key);
  return {
    key: record.key,
    file,
    frontMatter: frontMatter(
      'command',
      command,
      record.commands.length
        ? `Look up the commands of \`${command}\``
        : `Look up the arguments, options and defaults of \`${command}\``,
      'You run this command or write it into a script',
      { commands: [command] },
    ),
    blocks: [
      block('title', [heading(1, command)]),
      block('lede', [paragraph(...inline(description || NO_TEXT))]),
      code('bash', record.commands.length ? `${command} <command>` : usage, 'Terminal'),
      block('meta', [paragraph(link(options.sourceUrl + file, plain('Source')))]),
      ...(record.aliases.length
        ? [
          block('meta', [
            paragraph('Other names: ', inlineCode(record.aliases.join(', ')), '.'),
          ]),
        ]
        : []),
      ...fieldTable('Arguments', 'Argument', record.arguments, 'Required', 'None'),
      ...(record.options.length
        ? [
          block('section', [heading(2, 'Options')]),
          table(
            ['Option', 'Default', 'Effect'],
            record.options.map((option) => [
              [inlineCode(option.flags)],
              defaultCell(
                option.default === 'false' && option.type === 'boolean'
                  ? { ...option, default: undefined }
                  : option,
                option.type === 'boolean' ? 'Off' : 'None',
              ),
              summary(option.description, true),
            ]),
          ),
        ]
        : []),
      ...(record.commands.length
        ? [
          block('section', [heading(2, 'Commands')]),
          table(
            ['Command', 'Effect'],
            record.commands.map((child) => [
              [link(commandHref(child.key), inlineCode(child.command))],
              summary(child.description, true),
            ]),
          ),
        ]
        : []),
      ...(record.examples.length
        ? [
          block('section', [heading(2, 'Examples')]),
          ...record.examples.flatMap(({ name, text }) => [
            ...(name ? [block('body', [paragraph(...inline(`${name}:`))])] : []),
            ...commandExample(text),
          ]),
        ]
        : []),
      ...nextBlock(
        options.pages.filter(({ key, frontMatter }) =>
          (options.separateWritten || key !== record.key) &&
          frontMatter.commands.some((used) =>
            used === command || used.startsWith(`${command} -`) || used.startsWith(`${command} <`)
          )
        ),
        options,
      ),
    ],
    replaces: [],
  };
}

function nameBlocks(record: NameRecord, options: ReferencePagesOptions): readonly Block[] {
  return [
    block('section', [heading(2, record.name)]),
    code('ts', record.forms.map(({ signature }) => signature).join('\n\n'), 'Signature'),
    ...(record.deprecated === undefined ? [] : [
      block('callout', [
        paragraph(strong('Deprecated.'), ' ', ...inline(record.deprecated)),
      ]),
    ]),
    ...(record.description
      ? markdown(record.description).map((node) => block(roleOf(node), [node]))
      : [block('body', [paragraph(NO_TEXT)])]),
    ...record.forms.flatMap(formBlocks),
    ...record.examples.flatMap(exampleBlocks),
    block('meta', [paragraph(sourceLink(record.source, options), '.')]),
  ];
}

function formBlocks(form: FormRecord): readonly Block[] {
  const withOptions = new Set(form.options.map(({ parameter }) => parameter));
  // The table of its fields says more about a parameter than its own row.
  const parameters = form.parameters.filter(({ name, description }) =>
    !withOptions.has(name) || description
  );
  return [
    ...fieldTable('Parameters', 'Parameter', parameters, 'Required', 'Optional', 3),
    ...form.options.flatMap(({ parameter, fields }) =>
      fieldTable(`Fields of ${parameter}`, 'Option', fields, 'Required', 'Optional', 3)
    ),
    // The signature already has the name and the type of every member.
    ...(form.members.some(({ description }) => description)
      ? fieldTable('Members', 'Name', form.members, 'Required', 'Optional', 3)
      : []),
    ...(form.returns?.description
      ? [
        block('subsection', [heading(3, 'Result')]),
        ...markdown(form.returns.description).map((node) => block(roleOf(node), [node])),
      ]
      : []),
    ...(form.errors.length
      ? [
        block('subsection', [heading(3, 'Errors')]),
        table(
          ['Error', 'Condition'],
          form.errors.map(({ type, description }) => [
            type ? [inlineCode(type)] : [plain('Error')],
            summary(description, true),
          ]),
        ),
      ]
      : []),
  ];
}

function fieldTable(
  title: string,
  column: string,
  fields: readonly FieldRecord[],
  required: string,
  optional: string,
  depth: 2 | 3 = 2,
): readonly Block[] {
  if (fields.length === 0) return [];
  return [
    block(depth === 2 ? 'section' : 'subsection', [heading(depth, title)]),
    table(
      [column, 'Default', 'Effect'],
      fields.map((field) => [
        [inlineCode(field.name)],
        defaultCell(field, optional, required),
        summary(field.description, true),
      ]),
    ),
  ];
}

function defaultCell(
  field: FieldRecord,
  optional: string,
  required = 'Required',
): PhrasingContent[] {
  if (field.default !== undefined) return [inlineCode(field.default.replace(/^`(.*)`$/s, '$1'))];
  return [plain(field.required ? required : optional)];
}

/** The text of an `@example` tag, which is code with or without a fence. */
function exampleBlocks(example: string): readonly Block[] {
  if (!example.includes('```')) return [code('ts', example, 'Example')];
  return markdown(example).map((node) =>
    node.type === 'code'
      ? code(node.lang ?? 'ts', node.value, 'Example')
      : block(roleOf(node), [node])
  );
}

/** An example of a command: the lines to type, and below them what they do. */
function commandExample(example: string): readonly Block[] {
  const lines = example.split('\n').map((line) => line.trim()).filter((line) => line);
  const isCommand = (line: string) => /^(?:\$ )?netscript\s/.test(line);
  const commands = lines.filter(isCommand).map((line) => line.replace(/^\$ /, ''));
  const texts = lines.filter((line) => !isCommand(line));
  if (commands.length === 0) return [code('bash', example, 'Terminal')];
  return [
    code('bash', commands.join('\n'), 'Terminal'),
    ...(texts.length ? [block('body', [paragraph(...inline(texts.join(' ')))])] : []),
  ];
}

const RESERVED_IDENTIFIERS = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'in',
  'instanceof',
  'let',
  'new',
  'null',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

function importLine(specifier: string, names: readonly NameRecord[]): string {
  if (specifier.endsWith('.json')) {
    return `import ${defaultName(specifier)} from '${specifier}' with { type: 'json' };`;
  }
  const [first] = names;
  const isType = first.kind === 'interface' || first.kind === 'type';
  const name = first.name === 'default' ? `default as ${defaultName(specifier)}` : first.name;
  return `import { ${isType ? 'type ' : ''}${name} } from '${specifier}';`;
}

function defaultName(specifier: string): string {
  const segment = specifier
    .split('/')
    .at(-1)!
    .replace(/\.(?:json|tsx?|m?js|cjs)$/i, '');
  const camel = segment
    .replace(/[^A-Za-z0-9_$]+([A-Za-z0-9_$])/g, (_, ch: string) => ch.toUpperCase())
    .replace(/[^A-Za-z0-9_$]/g, '');
  if (!camel) return 'moduleExport';
  if (/^[0-9]/.test(camel) || RESERVED_IDENTIFIERS.has(camel)) return `_${camel}`;
  return camel;
}

const RELATED_KINDS: Partial<Record<FrontMatter['type'], string>> = {
  start: 'Start',
  tutorial: 'Tutorial',
  reference: 'Reference',
  command: 'Reference',
  concept: 'Concept',
};

function nextBlock(pages: readonly Page[], { baseUrl }: ReferencePagesOptions): readonly Block[] {
  if (pages.length === 0) return [];
  return [
    {
      ...block('next', [{
        type: 'list',
        ordered: false,
        spread: false,
        children: pages.map(({ key, frontMatter }) => ({
          type: 'listItem',
          spread: false,
          children: [paragraph(link(pageAddress(baseUrl, key), plain(frontMatter.title)))],
        })),
      }]),
      part: {
        related: pages.map(({ key, frontMatter }) => ({
          title: frontMatter.title,
          url: pageAddress(baseUrl, key),
          kind: RELATED_KINDS[frontMatter.type] ?? 'Guide',
        })),
      },
    },
  ];
}

export function frontMatter(
  type: 'reference' | 'command',
  title: string,
  task: string,
  when: string,
  uses: { symbols?: readonly string[]; commands?: readonly string[] },
): FrontMatter {
  return { type, title, status: 'shipped', task, when, commands: [], symbols: [], ...uses };
}

/**
 * Parse a JSDoc text into the nodes that a page can have.
 *
 * A heading inside a comment would break the order of the page, so it becomes a line in bold. HTML
 * and pictures become text, and a link to a file of the package has no address on the site.
 */
function markdown(source: string): readonly RootContent[] {
  let nodes = PARSED.get(source);
  if (!nodes) {
    nodes = PLAIN.test(source) ? [paragraph(source)] : parseJsDoc(source);
    PARSED.set(source, nodes);
  }
  return nodes;
}

/** Many modules export the same name, and the parser takes most of the time of the pages. */
const PARSED = new Map<string, readonly RootContent[]>();

/** One line that no rule of Markdown changes. */
const PLAIN = /^[A-Za-z][\w ,.;()/'"-]*$/;

function parseJsDoc(source: string): RootContent[] {
  const text = source.replace(
    /\{@link(?:code|plain)?\s+([^}|\s]+)(?:(?:\s*\|\s*|\s+)([^}]*))?\}/g,
    (_, target: string, label: string | undefined) =>
      /^https?:/.test(target)
        ? `[${label?.trim() || target}](${target})`
        : `\`${label?.trim() || target}\``,
  );
  const clean = (nodes: readonly RootContent[]): RootContent[] =>
    nodes.flatMap((node): RootContent[] => {
      if (node.type === 'html') return [plain(node.value)];
      if (node.type === 'image') return [plain(node.alt ?? '')];
      if (node.type === 'definition' || node.type === 'footnoteDefinition') return [];
      if (node.type === 'linkReference') return clean(node.children);
      // An address of the reader's own machine is a value, and no link.
      if (node.type === 'link' && !/^https?:(?!\/\/(?:127\.|localhost))/.test(node.url)) {
        return /^https?:/.test(node.url)
          ? [inlineCode(textOf(node.children))]
          : clean(node.children);
      }
      if (node.type === 'heading') {
        return [paragraph({ type: 'strong', children: clean(node.children) as PhrasingContent[] })];
      }
      if (!('children' in node)) return [node];
      return [{ ...node, children: clean(node.children as RootContent[]) } as RootContent];
    });
  // Text of a block of HTML stands alone, and the page needs a paragraph around it.
  return clean(parseBody(text).children).map((node) =>
    node.type === 'text' ? paragraph(node) : node
  );
}

/** The inline nodes of a text that has one paragraph. */
function inline(source: string): PhrasingContent[] {
  const [first] = markdown(source);
  return first?.type === 'paragraph' ? first.children : [plain(source)];
}

/** The text of a table cell: the first paragraph, or every paragraph with `all`. */
function summary(source: string, all = false): PhrasingContent[] {
  if (!source) return [plain(NO_TEXT)];
  const paragraphs = markdown(source).flatMap((node) => {
    if (node.type === 'paragraph') return [node.children];
    if (node.type === 'code') return [[inlineCode(node.value.replace(/\s*\n\s*/g, ' '))]];
    return node.type === 'list'
      ? node.children.map((item) => [plain(textOf([item]))])
      : [[plain(textOf([node]))]];
  });
  // A table cell has one line.
  return (all ? paragraphs : paragraphs.slice(0, 1))
    .flatMap((children, index) => index ? [plain(' '), ...children] : children)
    .map((node) =>
      node.type === 'text' || node.type === 'inlineCode'
        ? { ...node, value: node.value.replace(/\s*\n\s*/g, ' ') }
        : node
    );
}

function roleOf(node: RootContent): Role {
  if (node.type === 'code') return 'code';
  return node.type === 'table' ? 'table' : 'body';
}

function sourceLink(
  { file, line }: SourcePlace,
  { sourceUrl }: ReferencePagesOptions,
): PhrasingContent {
  return link(`${sourceUrl}${file}#L${line}`, plain('Source'));
}

export function block(role: Role, nodes: readonly RootContent[], notes = {}): Block {
  return { role, line: 1, notes, nodes };
}

export function code(lang: string, value: string, file: string): Block {
  return block('code', [{ type: 'code', lang, value }], { file });
}

export function heading(depth: 1 | 2 | 3, text: string): RootContent {
  return { type: 'heading', depth, children: [plain(text)] };
}

export function paragraph(
  ...children: (PhrasingContent | string)[]
): Extract<BlockContent, { type: 'paragraph' }> {
  return {
    type: 'paragraph',
    children: children.map((child) => typeof child === 'string' ? plain(child) : child),
  };
}

export function plain(value: string): PhrasingContent & { type: 'text' } {
  return { type: 'text', value };
}

function strong(value: string): PhrasingContent {
  return { type: 'strong', children: [plain(value)] };
}

export function inlineCode(value: string): PhrasingContent {
  return { type: 'inlineCode', value };
}

export function link(url: string, child: PhrasingContent): PhrasingContent {
  return { type: 'link', url, children: [child] } as PhrasingContent;
}

export function table(head: readonly string[], rows: readonly PhrasingContent[][][]): Block {
  const row = (cells: readonly PhrasingContent[][]): TableRow => ({
    type: 'tableRow',
    children: cells.map((children) => ({ type: 'tableCell', children })),
  });
  return block('table', [{
    type: 'table',
    children: [row(head.map((name) => [plain(name)])), ...rows.map(row)],
  }]);
}
