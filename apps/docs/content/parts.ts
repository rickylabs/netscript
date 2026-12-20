import type { ListItem, Nodes, PhrasingContent, RootContent } from 'mdast';
import { type Block, lineOf, type Page, textOf } from './page.ts';
import type { Choices } from './choices.ts';
import type { Drawing } from './drawings.ts';
import type { PassContext } from './site.ts';

/** An error message, or something that the reader sees, with its cause and its fix. */
export interface Recovery {
  readonly kind: 'message' | 'symptom';
  readonly message: readonly PhrasingContent[];
  readonly cause: readonly PhrasingContent[];
  readonly fix: readonly PhrasingContent[];
}

/** A value that the reader compares or looks up, such as a limit with its default. */
export interface Fact {
  readonly name: string;
  readonly value: string;
  readonly detail?: string;
}

export interface Callout {
  readonly title: readonly PhrasingContent[];
  readonly text: readonly Nodes[];
}

/** Who writes a file of the reader's project, as the page shows it. */
export const OWNERS = ['Yours', 'Entry added', 'Generated'] as const;

export interface TreeEntry {
  readonly name: string;
  readonly folder: boolean;
  /** Text between the name and the owner, such as the option that writes the file. */
  readonly comment: readonly PhrasingContent[];
  readonly owner?: typeof OWNERS[number];
  readonly children: readonly TreeEntry[];
}

export interface Tree {
  readonly entries: readonly TreeEntry[];
  readonly caption: readonly RootContent[];
}

export interface RelatedPage {
  readonly title: string;
  readonly url: string;
  /** Type of the page, such as "Guide". */
  readonly kind: string;
}

/** The content of a block whose role has a fixed form. */
export type Part =
  | { readonly recovery: Recovery }
  | { readonly callout: Callout }
  | { readonly facts: readonly Fact[] }
  | { readonly drawing: Drawing }
  | { readonly choices: Choices }
  | { readonly tree: Tree }
  | { readonly related: readonly RelatedPage[] };

/** The Markdown that a role needs, with its name in a message. */
const FORMS: Partial<Record<Block['role'], readonly [(node: RootContent) => boolean, string]>> = {
  title: [(node) => node.type === 'heading' && node.depth === 1, 'a heading with one "#"'],
  section: [(node) => node.type === 'heading' && node.depth === 2, 'a heading with "##"'],
  step: [(node) => node.type === 'heading' && node.depth === 2, 'a heading with "##"'],
  subsection: [(node) => node.type === 'heading' && node.depth === 3, 'a heading with "###"'],
  code: [({ type }) => type === 'code', 'a code block'],
  result: [({ type }) => type === 'code', 'a code block'],
  table: [({ type }) => type === 'table', 'a table'],
};

/** Kind of a related page that has no Markdown file yet, by the first folder of its address. */
const PLANNED_KINDS: Readonly<Record<string, string>> = {
  start: 'Start',
  learn: 'Tutorial',
  concepts: 'Concept',
  reference: 'Reference',
};

const KINDS: Partial<Record<Page['frontMatter']['type'], string>> = {
  start: 'Start',
  tutorial: 'Tutorial',
  reference: 'Reference',
  command: 'Reference',
  concept: 'Concept',
};

/** Read the parts with a fixed form. An error names the line, so a page never shows half a part. */
export function readParts(pages: readonly Page[], context: PassContext): readonly Page[] {
  const kinds = new Map(pages.map(({ key, frontMatter }) => [key, KINDS[frontMatter.type]]));
  const kindOf = (key: string): string =>
    (kinds.has(key) ? kinds.get(key) : PLANNED_KINDS[key.split('/')[0]]) ?? 'Guide';
  return pages.map((page) => ({
    ...page,
    blocks: page.blocks.map((block, index) => {
      const report = (node: Nodes | undefined, needs: string): undefined => {
        context.problems.add(
          page.file,
          node ? lineOf(node) : block.line,
          `The role "${block.role}" needs ${needs}.`,
        );
      };
      const form = FORMS[block.role];
      if (form && (block.nodes.length !== 1 || !form[0](block.nodes[0]))) {
        report(undefined, `${form[1]} and nothing else`);
      }
      if (block.role === 'margin-note' && index === 0) report(undefined, 'a block above it');
      const part = readPart(block, kindOf, report);
      return part ? { ...block, part } : block;
    }),
  }));
}

type Report = (node: Nodes | undefined, needs: string) => undefined;

function readPart(block: Block, kindOf: (key: string) => string, report: Report): Part | undefined {
  switch (block.role) {
    case 'recovery': {
      const recovery = readRecovery(block);
      return recovery ? { recovery } : report(
        undefined,
        'one paragraph with "**Message:**" or "**Symptom:**", "**Cause:**" and "**Fix:**", each ' +
          'with a text',
      );
    }
    case 'callout': {
      const callout = readCallout(block);
      return callout
        ? { callout }
        : report(undefined, 'a first sentence in bold, which is its title');
    }
    case 'facts': {
      const [list] = block.nodes;
      const facts = list?.type === 'list' ? list.children.map(readFact) : [undefined];
      return facts.every((fact) => fact !== undefined)
        ? { facts }
        : report(undefined, 'a list of entries such as "**Lease:** 60 s, renewed every 20 s"');
    }
    case 'tree': {
      const [list, ...caption] = block.nodes;
      if (list?.type !== 'list') return report(undefined, 'a list of files');
      const entries = list.children.map((item) => readTreeEntry(item, report));
      return { tree: { entries: entries.filter((entry) => entry !== undefined), caption } };
    }
    case 'next': {
      const [list] = block.nodes;
      const related = list?.type === 'list'
        ? list.children.map((item) => readRelatedPage(item, kindOf))
        : [undefined];
      return related.every((page) => page !== undefined)
        ? { related }
        : report(undefined, 'a list in which each entry begins with a link to a page');
    }
    default:
      return undefined;
  }
}

/** Split the paragraph at the bold names of its fields. */
function readRecovery({ nodes }: Block): Recovery | undefined {
  const fields: Record<string, PhrasingContent[]> = {};
  if (nodes.length !== 1 || nodes[0].type !== 'paragraph') return undefined;
  let field: PhrasingContent[] = [];
  for (const node of nodes[0].children) {
    if (node.type === 'strong') fields[textOf([node])] = field = [];
    else field.push(node);
  }
  const { 'Message:': error, 'Symptom:': symptom, 'Cause:': cause, 'Fix:': fix } = fields;
  const message = error ?? symptom;
  const complete = [message, cause, fix].every((nodes) => nodes && textOf(nodes).trim());
  if (!complete) return undefined;
  const kind = error ? 'message' : 'symptom';
  return { kind, message: trim(message), cause: trim(cause), fix: trim(fix) };
}

/** Read "**Name:** value, detail". */
function readFact({ children: [line] }: ListItem): Fact | undefined {
  if (line?.type !== 'paragraph' || line.children[0]?.type !== 'strong') return undefined;
  const [name, ...text] = line.children;
  const [value, detail] = textOf(text).trim().split(/,\s*/, 2);
  if (!value) return undefined;
  return {
    name: textOf([name]).replace(/:$/, ''),
    value,
    ...(detail ? { detail: detail[0].toUpperCase() + detail.slice(1) } : {}),
  };
}

function readCallout({ nodes: [first, ...rest] }: Block): Callout | undefined {
  if (first?.type !== 'paragraph' || first.children[0]?.type !== 'strong') return undefined;
  const [title, ...text] = first.children;
  const body = trim(text);
  return {
    title: title.type === 'strong' ? title.children : [],
    text: [...(body.length ? [{ ...first, children: body }] : []), ...rest],
  };
}

/** Read "`name` comment: Owner" and the entries below it. */
function readTreeEntry(item: ListItem, report: Report): TreeEntry | undefined {
  const [line, list] = item.children;
  const [name, ...rest] = line?.type === 'paragraph' ? line.children : [];
  const last = rest.at(-1);
  const owner = last?.type === 'text' ? /:\s*(.+)$/.exec(last.value)?.[1] : undefined;
  if (name?.type !== 'inlineCode' || (owner && !isOwner(owner))) {
    return report(
      item,
      `entries such as "\`main.ts\`: Yours". The owner is ${OWNERS.join(', ')} or left out`,
    );
  }
  const comment = owner && last?.type === 'text'
    ? [...rest.slice(0, -1), { ...last, value: last.value.replace(/:\s*.+$/, '') }]
    : rest;
  const children = list?.type === 'list' ? list.children : [];
  return {
    name: name.value.replace(/\/$/, ''),
    folder: children.length > 0 || name.value.endsWith('/'),
    comment: trim(comment),
    owner: owner && isOwner(owner) ? owner : undefined,
    children: children.map((child) => readTreeEntry(child, report))
      .filter((entry) => entry !== undefined),
  };
}

function isOwner(text: string): text is typeof OWNERS[number] {
  return OWNERS.some((owner) => owner === text);
}

function readRelatedPage(
  item: ListItem,
  kindOf: (key: string) => string,
): RelatedPage | undefined {
  const [line] = item.children;
  const link = line?.type === 'paragraph' ? line.children[0] : undefined;
  if (link?.type !== 'link') return undefined;
  // `resolveLinks` keeps the key of the page beside its address.
  const key = (link.data as { key?: string } | undefined)?.key;
  return key === undefined
    ? undefined
    : { title: textOf(link.children), url: link.url, kind: kindOf(key) };
}

/** Remove the space around a field, so that it does not appear in the page. */
function trim(nodes: readonly PhrasingContent[]): PhrasingContent[] {
  const ends = nodes.map((node, index) => {
    if (node.type !== 'text') return node;
    let { value } = node;
    if (index === 0) value = value.trimStart();
    if (index === nodes.length - 1) value = value.trimEnd();
    return { ...node, value };
  });
  return ends.filter((node) => node.type !== 'text' || node.value !== '');
}
