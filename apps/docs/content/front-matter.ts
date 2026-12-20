import {
  isMap,
  isSeq,
  LineCounter,
  type Node,
  type Pair,
  type ParsedNode,
  parseDocument,
} from 'yaml';
import { z } from 'zod';
import type { Problems } from './problems.ts';

/** The data above the text of a page. */
export interface FrontMatter {
  readonly type:
    | 'home'
    | 'start'
    | 'tutorial'
    | 'overview'
    | 'guide'
    | 'reference'
    | 'command'
    | 'concept'
    | 'decision'
    | 'utility';
  readonly title: string;
  readonly status: 'shipped' | 'preview' | 'planned';
  /** What the reader does with the page. Lists of pages show it. */
  readonly task: string;
  /** The situation in which the reader needs the page. */
  readonly when: string;
  /** First version with this function. It is data, so it is the one typed version of a page. */
  readonly since?: string;
  /** Source paths and anchors assigned to this page in the coverage map. */
  readonly replaces?: readonly string[];
  readonly commands: readonly string[];
  readonly symbols: readonly string[];
  /** Files of the reader's project that the steps change. Only guides and tutorials have steps. */
  readonly touches?: readonly { path: string; ownership: 'yours' | 'generated' | 'guidance' }[];
}

// The text of each rule ends a message that already names the field and its value.
const text = z.string('Write text.').trim().min(1, 'Write text.');
const texts = z.array(text, 'Write a list of texts.').default([]);

const COMMON = {
  title: text,
  status: z.enum(['shipped', 'preview', 'planned'], 'Use "shipped", "preview" or "planned".'),
  task: text,
  when: text,
  since: z.string('Use a version such as "1.2.3".')
    .regex(/^\d+\.\d+\.\d+$/, 'Use a version such as "1.2.3".').optional(),
  replaces: z.array(text).optional(),
  commands: texts,
  symbols: z.array(
    z.string('Use "@netscript/<package>#<name>".')
      .regex(/^@netscript\/[\w/-]+#\w+$/, 'Use "@netscript/<package>#<name>".'),
    'Write a list of symbols.',
  ).default([]),
};

const TOUCHES = {
  touches: z.array(
    z.strictObject({
      path: text,
      ownership: z.enum(
        ['yours', 'generated', 'guidance'],
        'Use "yours", "generated" or "guidance".',
      ),
    }, 'Write "path" and "ownership".'),
    'Write a list of files.',
  ).min(1, 'Name at least one file.'),
};

const FrontMatterSchema: z.ZodType<FrontMatter> = z.discriminatedUnion(
  'type',
  [
    z.strictObject({ type: z.literal('guide'), ...COMMON, ...TOUCHES }),
    z.strictObject({ type: z.literal('tutorial'), ...COMMON, ...TOUCHES }),
    z.strictObject({
      type: z.enum([
        'home',
        'start',
        'overview',
        'reference',
        'command',
        'concept',
        'decision',
        'utility',
      ]),
      ...COMMON,
    }),
  ],
  'Use "home", "start", "tutorial", "overview", "guide", "reference", "command", "concept", "decision" or "utility".',
);

const FENCE = /^---\n([\s\S]*?)\n---(?:\n|$)/;

/** Length of the front matter of a page, with both fences. */
export function frontMatterLength(source: string): number {
  return FENCE.exec(source)?.[0].length ?? 0;
}

/** Read the front matter of a page and check it against the schema of the page type. */
export function readFrontMatter(
  source: string,
  file: string,
  problems: Problems,
): FrontMatter | undefined {
  const fence = FENCE.exec(source);
  if (!fence) {
    problems.add(
      file,
      1,
      'The page has no front matter. Begin the file with a line "---", the fields "type", ' +
        '"title", "status", "task" and "when", and another line "---".',
    );
    return undefined;
  }
  const lines = new LineCounter();
  const document = parseDocument(fence[1], { lineCounter: lines });
  // The text of the YAML starts on the second line of the file.
  const lineAt = (offset: number): number => lines.linePos(offset).line + 1;
  for (const error of document.errors) {
    // The parser counts lines from the start of the YAML, so its own position would be wrong here.
    const reason = error.message.replace(/ at line \d+, column \d+:[\s\S]*$/, '');
    problems.add(
      file,
      lineAt(error.pos[0]),
      `The front matter is not valid YAML: ${reason}. Correct this line.`,
    );
  }
  if (document.errors.length > 0) return undefined;

  const data = document.toJS();
  const result = FrontMatterSchema.safeParse(data);
  if (result.success) return result.data;
  const add = (path: readonly PropertyKey[], message: string): void => {
    const offset = findOffset(document.contents, path);
    problems.add(file, offset === undefined ? 1 : lineAt(offset), message);
  };
  for (const issue of result.error.issues) {
    const { path } = issue;
    const name = path.join('.');
    if (issue.code === 'unrecognized_keys') {
      const owner = name ? `field "${name}"` : `of the type "${data.type}"`;
      for (const key of issue.keys) {
        add(
          [...path, key],
          `The front matter ${owner} has no field "${key}". Remove it, or correct its name.`,
        );
      }
      continue;
    }
    const value = readValue(data, path);
    let message = `The front matter field "${name}" has the value ${JSON.stringify(value)}. ` +
      issue.message;
    if (path.length === 0) {
      message =
        'The front matter has no fields. Write each field as "name: value" on its own line.';
    } else if (value === undefined) {
      message = `The front matter needs the field "${name}". ${issue.message}`;
    }
    add(path, message);
  }
  return undefined;
}

function readValue(data: unknown, path: readonly PropertyKey[]): unknown {
  return path.reduce<unknown>(
    (value, step) => (value as Record<PropertyKey, unknown>)?.[step],
    data,
  );
}

/** Offset of the deepest key or list entry of `path` that exists. */
function findOffset(
  root: ParsedNode | null,
  path: readonly PropertyKey[],
): number | undefined {
  let node: Node | null | undefined = root;
  let offset: number | undefined;
  for (const step of path) {
    if (isMap<Node, Node | null>(node)) {
      const pair: Pair<Node, Node | null> | undefined = node.items.find(({ key }) =>
        String(key) === String(step)
      );
      offset = pair?.key.range?.[0] ?? offset;
      node = pair?.value;
    } else if (isSeq<Node>(node)) {
      node = node.items[Number(step)];
      offset = node?.range?.[0] ?? offset;
    }
  }
  return offset;
}
