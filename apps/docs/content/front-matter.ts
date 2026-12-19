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
  readonly commands: readonly string[];
  readonly symbols: readonly string[];
  /** Files of the reader's project that the steps change. Only guides and tutorials have steps. */
  readonly touches?: readonly { path: string; ownership: 'yours' | 'generated' | 'guidance' }[];
}

const text = z.string().trim().min(1);

const COMMON = {
  title: text,
  status: z.enum(['shipped', 'preview', 'planned']),
  task: text,
  when: text,
  since: z.string().regex(/^\d+\.\d+\.\d+$/, 'expected a version such as 1.2.3').optional(),
  commands: z.array(text).default([]),
  symbols: z.array(
    z.string().regex(/^@netscript\/[\w/-]+#\w+$/, 'expected @netscript/<package>#<name>'),
  ).default([]),
};

const TOUCHES = {
  touches: z.array(
    z.strictObject({ path: text, ownership: z.enum(['yours', 'generated', 'guidance']) }),
  ).min(1),
};

const FrontMatterSchema: z.ZodType<FrontMatter> = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('guide'), ...COMMON, ...TOUCHES }),
  z.strictObject({ type: z.literal('tutorial'), ...COMMON, ...TOUCHES }),
  z.strictObject({
    type: z.enum(['home', 'start', 'overview', 'concept', 'decision', 'utility']),
    ...COMMON,
  }),
]);

const FENCE = /^---\n([\s\S]*?)\n---(?:\n|$)/;

/** Read the front matter of a page and check it against the schema of the page type. */
export function readFrontMatter(
  source: string,
  file: string,
  problems: Problems,
): FrontMatter | undefined {
  const fence = FENCE.exec(source);
  if (!fence) {
    problems.add(file, 1, 'The page has no front matter between two lines of "---".');
    return undefined;
  }
  const lines = new LineCounter();
  const document = parseDocument(fence[1], { lineCounter: lines });
  // The text of the YAML starts on the second line of the file.
  const lineAt = (offset: number): number => lines.linePos(offset).line + 1;
  for (const error of document.errors) {
    problems.add(file, lineAt(error.pos[0]), error.message.split('\n')[0]);
  }
  if (document.errors.length > 0) return undefined;

  const result = FrontMatterSchema.safeParse(document.toJS());
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    const path = issue.code === 'unrecognized_keys' ? [...issue.path, issue.keys[0]] : issue.path;
    const offset = findOffset(document.contents, path);
    const name = path.join('.');
    problems.add(file, offset === undefined ? 1 : lineAt(offset), `${name}: ${issue.message}`);
  }
  return undefined;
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
