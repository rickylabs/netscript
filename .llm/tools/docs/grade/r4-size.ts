/** R4 Size: validate Pass 1 front matter and tokens, then check prose word count against RFC 0026 limits. */
import {
  isMap,
  isSeq,
  LineCounter,
  type Node,
  type Pair,
  type ParsedNode,
  parseDocument,
} from 'jsr:@eemeli/yaml@^2.9.0';
import { z } from 'zod';
import { Problems } from '../../../../apps/docs/content/problems.ts';
import { replaceTokens, type VersionTokens } from '../../../../apps/docs/content/tokens.ts';
import {
  type GradeFinding,
  type GradeRuleResult,
  type PageType,
  WORD_LIMIT_CEILING_FACTOR,
  WORD_LIMITS,
} from './types.ts';

export interface R4Options {
  readonly file: string;
  readonly source: string;
  readonly tokens: VersionTokens;
}

const text = z.string('Write text.').trim().min(1, 'Write text.');
const texts = z.array(text, 'Write a list of texts.').default([]);

const COMMON = {
  title: text,
  status: z.enum(['shipped', 'preview', 'planned'], 'Use "shipped", "preview" or "planned".'),
  task: text,
  when: text,
  since: z.string('Use a version such as "1.2.3".')
    .regex(/^\d+\.\d+\.\d+$/, 'Use a version such as "1.2.3".').optional(),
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

const FrontMatterSchema = z.discriminatedUnion(
  'type',
  [
    z.strictObject({ type: z.literal('guide'), ...COMMON, ...TOUCHES }),
    z.strictObject({ type: z.literal('tutorial'), ...COMMON, ...TOUCHES }),
    z.strictObject({
      type: z.enum(['home', 'start', 'overview', 'concept', 'decision', 'utility', 'reference']),
      ...COMMON,
    }),
  ],
  'Use "home", "start", "tutorial", "overview", "guide", "concept", "decision", "utility" or "reference".',
);

const FENCE = /^---\n([\s\S]*?)\n---(?:\n|$)/;

function readValue(data: unknown, path: readonly PropertyKey[]): unknown {
  return path.reduce<unknown>(
    (value, step) => (value as Record<PropertyKey, unknown>)?.[step],
    data,
  );
}

function findOffset(root: ParsedNode | null, path: readonly PropertyKey[]): number | undefined {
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

/** Count prose words of a Markdown page, excluding front matter, code, tables, comments and diagrams. */
export function countProseWords(markdown: string): number {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const body = normalized.replace(FENCE, '');
  const kept: string[] = [];
  let fence = '';

  for (const line of body.split('\n')) {
    if (!fence) {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = open[1];
        continue;
      }
      // Exclude Markdown table rows (lines starting with `|`).
      if (/^\s*\|/.test(line)) continue;
      kept.push(line);
      continue;
    }
    if (new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = '';
  }

  const prose = kept
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<pre\b[\s\S]*?<\/pre>/gi, ' ')
    .replace(/<code\b[\s\S]*?<\/code>/gi, ' ')
    .replace(/`+[^`\n]*`+/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ');

  return (prose.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

/** Grade one Markdown page against R4 (Size: front matter, tokens, and RFC 0026 word limit). */
export function checkR4Size(options: R4Options): GradeRuleResult {
  const { file, source, tokens } = options;
  const findings: GradeFinding[] = [];
  const normalized = source.replace(/\r\n/g, '\n');

  // Pass 1a: replace version tokens and collect unknown-token errors.
  const tokenProblems = new Problems();
  const resolvedSource = replaceTokens(normalized, tokens, file, tokenProblems);
  try {
    tokenProblems.stopIfAny();
  } catch (error) {
    const lines = (error instanceof Error ? error.message : String(error)).split('\n').slice(1);
    for (const line of lines) {
      const m = /^([^:]+):(\d+)\s+(.+)$/.exec(line);
      findings.push({
        file: m ? m[1] : file,
        line: m ? Number(m[2]) : 1,
        message: m ? m[3] : line,
      });
    }
  }

  // Pass 1b: parse and validate front matter.
  const fence = FENCE.exec(resolvedSource);
  let pageType: PageType | undefined;
  if (!fence) {
    findings.push({
      file,
      line: 1,
      message:
        'The page has no front matter. Begin the file with "---", the required fields, and "---".',
    });
  } else {
    const lineCounter = new LineCounter();
    const doc = parseDocument(fence[1], { lineCounter });
    const lineAt = (offset: number): number => lineCounter.linePos(offset).line + 1;
    for (const err of doc.errors) {
      const reason = err.message.replace(/ at line \d+, column \d+:[\s\S]*$/, '');
      findings.push({
        file,
        line: lineAt(err.pos[0]),
        message: `The front matter is not valid YAML: ${reason}. Correct this line.`,
      });
    }
    if (doc.errors.length === 0) {
      const data = doc.toJS();
      const parsed = FrontMatterSchema.safeParse(data);
      if (parsed.success) {
        pageType = parsed.data.type;
      } else {
        for (const issue of parsed.error.issues) {
          const path = issue.path;
          const name = path.join('.');
          const offset = findOffset(doc.contents, path);
          const line = offset === undefined ? 1 : lineAt(offset);
          if (issue.code === 'unrecognized_keys') {
            const owner = name ? `field "${name}"` : `of the type "${data?.type}"`;
            for (const key of issue.keys) {
              const keyOffset = findOffset(doc.contents, [...path, key]);
              findings.push({
                file,
                line: keyOffset === undefined ? line : lineAt(keyOffset),
                message:
                  `The front matter ${owner} has no field "${key}". Remove it, or correct its name.`,
              });
            }
            continue;
          }
          const value = readValue(data, path);
          let message = `The front matter field "${name}" has the value ${
            JSON.stringify(value)
          }. ${issue.message}`;
          if (path.length === 0) {
            message =
              'The front matter has no fields. Write each field as "name: value" on its own line.';
          } else if (value === undefined) {
            message = `The front matter needs the field "${name}". ${issue.message}`;
          }
          findings.push({ file, line, message });
        }
      }
    }
  }

  const words = countProseWords(resolvedSource);

  if (findings.length > 0 || !pageType) {
    return {
      rule: 'R4',
      name: 'Size',
      status: 'FAIL',
      summary: `${findings.length} front-matter or token error${
        findings.length === 1 ? '' : 's'
      } (${words} prose words)`,
      findings,
    };
  }

  const limit = WORD_LIMITS[pageType];
  const ceiling = Math.floor(limit * WORD_LIMIT_CEILING_FACTOR);

  if (words > ceiling) {
    return {
      rule: 'R4',
      name: 'Size',
      status: 'FAIL',
      summary: `${words}/${limit} words for "${pageType}" (exceeds 125% ceiling of ${ceiling})`,
      findings: [{
        file,
        line: 1,
        message:
          `The "${pageType}" page has ${words} prose words, above the 125% ceiling of ${ceiling} (target limit ${limit}). Cut ${
            words - ceiling
          } or more prose words.`,
      }],
    };
  }

  if (words > limit) {
    return {
      rule: 'R4',
      name: 'Size',
      status: 'WARN',
      summary:
        `${words}/${limit} words for "${pageType}" (warning: over 100% limit, within 125% ceiling of ${ceiling})`,
      findings: [{
        file,
        line: 1,
        message:
          `The "${pageType}" page has ${words} prose words, above the ${limit}-word target but within the 125% ceiling of ${ceiling}. Consider trimming ${
            words - limit
          } words.`,
      }],
    };
  }

  return {
    rule: 'R4',
    name: 'Size',
    status: 'PASS',
    summary: `${words}/${limit} words for "${pageType}", front matter valid`,
    findings: [],
  };
}
