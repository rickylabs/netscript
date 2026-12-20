import { fromFileUrl, resolve } from '@std/path';
import type { DocQuestion } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import type { factMatches as Match } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import { checkR1Code, extractCodeBlocksFromAst } from './grade/r1-code.ts';
import { checkCliExamples } from './cli-example-policy.ts';

const REPO_ROOT = fromFileUrl(new URL('../../..', import.meta.url));
const SHELL_FENCE = /^(?:sh|bash|zsh|shell|console|fish|text|)$/i;

interface Command {
  getName(): string;
  getAliases(): string[];
  getCommands(): Command[];
  getOptions(): { flags: string[] }[];
}
let root: Command | undefined;

function extractCommandLines(answer: string): string[] {
  const candidates: string[] = [];
  const normalized = answer.replace(/\\\r?\n/g, ' ');
  // 1) Fenced shell/console/plain code blocks.
  const withoutFences = normalized.replace(
    /```([^\n`]*)\n([\s\S]*?)```/g,
    (_full, info: string, body: string) => {
      const lang = info.trim().split(/\s+/)[0] ?? '';
      if (SHELL_FENCE.test(lang)) {
        for (const rawLine of body.split('\n')) {
          candidates.push(rawLine);
        }
      }
      return '';
    },
  );
  // 2) Inline code spans (`...`).
  const withoutInline = withoutFences.replace(/`([^`\n]+)`/g, (_full, span: string) => {
    candidates.push(span);
    return '';
  });
  // 3) Standalone lines starting with `$ netscript ...` or `netscript ...` (never mid-prose).
  for (const rawLine of withoutInline.split('\n')) {
    if (/^\s*(?:\$\s+)?netscript\b/.test(rawLine)) candidates.push(rawLine);
  }
  const commands: string[] = [];
  for (const candidate of candidates) {
    // Strip trailing inline shell comments (` # ...`).
    const withoutComment = candidate.replace(/(?:^|\s)#.*$/, '');
    for (const segment of withoutComment.split(/(?:&&|\|\||[;&|])/)) {
      const trimmed = segment.trim().replace(/^\$\s+/, '');
      if (/(?:--name(?:=|\s+))netscript\b/.test(trimmed)) continue;
      const match = /^(?:[A-Z_][A-Z0-9_]*=\S+\s+)*netscript[ \t]+(.+)$/.exec(trimmed);
      if (match) {
        const cleaned = match[1]!.replace(/[),.;\]]+$/, '').trim();
        if (cleaned) commands.push(cleaned);
      }
    }
  }
  return commands;
}

async function validCommands(answer: string): Promise<boolean> {
  try {
    checkCliExamples(answer, 'answer.md');
  } catch {
    return false;
  }
  for (const line of extractCommandLines(answer)) {
    if (!root) {
      const url = new URL(
        '../../../packages/cli/src/public/features/root/public-command-tree.ts',
        import.meta.url,
      );
      const { createPublicCommandTree } = await import(url.href);
      root = createPublicCommandTree({
        cwd: Deno.cwd,
        resolvePath: (path = '.') => resolve(path),
      }) as Command;
    }
    let command: Command = root;
    const words = line.split(/\s+/).filter(Boolean);
    const rootFlags = new Set([
      '--help',
      '-h',
      '--version',
      '-V',
      ...root.getOptions().flatMap((o) => o.flags),
    ]);
    // Skip valid root-level flags before subcommand resolution.
    while (words.length && words[0]!.startsWith('-')) {
      const flag = words[0]!.split('=')[0]!;
      if (!rootFlags.has(flag)) return false;
      words.shift();
    }
    while (words.length && command.getCommands().length && !words[0]!.startsWith('-')) {
      const name = words.shift() ?? '';
      const child: Command | undefined = command.getCommands().find((c) =>
        c.getName() === name || c.getAliases().includes(name)
      );
      if (!child) return false;
      command = child;
    }
    if (command === root && words.length > 0) return false;
    for (const word of words) {
      const flag = word.split('=')[0]!;
      if (
        /^--?[a-z]/i.test(flag) && !rootFlags.has(flag) &&
        !command.getOptions().some((o) => o.flags.includes(flag))
      ) return false;
    }
  }
  return true;
}

export async function gradeAnswer(
  q: DocQuestion,
  answer: string,
  factMatches: typeof Match,
): Promise<
  {
    factsMatched: boolean;
    removedNamesFound: string[];
    commandsValid: boolean;
    compiled: boolean | null;
    passed: boolean;
  }
> {
  const factsMatched = q.facts.length > 0 && q.facts.every((f) => factMatches(answer, f));
  const removedNamesFound = q.removed.filter((name) => factMatches(answer, name));
  const commandsValid = await validCommands(answer);
  let compiled: boolean | null = null;
  if (q.compile) {
    const file = 'answer.md';
    let blocks: ReturnType<typeof extractCodeBlocksFromAst>;
    try {
      blocks = extractCodeBlocksFromAst(answer, file);
    } catch {
      blocks = [];
    }
    compiled = blocks.some((b) => b.checkedLanguage) && !blocks.some((b) => b.exemptionReason) &&
      (await checkR1Code({ source: answer, file, repoRoot: REPO_ROOT })).status === 'PASS';
  }
  return {
    factsMatched,
    removedNamesFound,
    commandsValid,
    compiled,
    passed: factsMatched && !removedNamesFound.length && commandsValid && compiled !== false,
  };
}
