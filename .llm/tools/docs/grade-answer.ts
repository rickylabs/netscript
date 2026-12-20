import { resolve } from '@std/path';
import type { DocQuestion } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import type { factMatches as Match } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import { checkR1Code, extractCodeBlocksFromAst } from './grade/r1-code.ts';
import { checkCliExamples } from './cli-example-policy.ts';

interface Command {
  getName(): string;
  getAliases(): string[];
  getCommands(): Command[];
  getOptions(): { flags: string[] }[];
}
let root: Command | undefined;
async function validCommands(answer: string): Promise<boolean> {
  try {
    checkCliExamples(answer, 'answer.md');
  } catch {
    return false;
  }
  // In deno install --name netscript, the binary name is an argument.
  for (
    const [, line] of answer.replace(/\\\r?\n/g, ' ').matchAll(
      /(?<!--name\s)(?<![@\w/.-])netscript[ \t]+([^`\n;&|]+)/g,
    )
  ) {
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
    const words = line!.trim().split(/\s+/);
    while (words.length && command.getCommands().length && !words[0]!.startsWith('-')) {
      const name = words.shift() ?? '';
      const child: Command | undefined = command.getCommands().find((c) =>
        c.getName() === name || c.getAliases().includes(name)
      );
      if (!child) return false;
      command = child;
    }
    if (command === root && !['--version', '-V', '--help', '-h'].includes(words[0]!)) return false;
    for (const word of words) {
      const flag = word.split('=')[0]!;
      if (
        /^--?[a-z]/i.test(flag) && !['--help', '-h', '--version', '-V'].includes(flag) &&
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
      (await checkR1Code({ source: answer, file, repoRoot: Deno.cwd() })).status === 'PASS';
  }
  return {
    factsMatched,
    removedNamesFound,
    commandsValid,
    compiled,
    passed: factsMatched && !removedNamesFound.length && commandsValid && compiled !== false,
  };
}
