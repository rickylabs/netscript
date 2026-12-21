import { loadHarnessConfig } from '../harness-config/harness-config.ts';
import { readerModel } from './reader.ts';

/** Marks an answer. It gets one prompt and has no tools. */
export interface Judge {
  readonly model: string;
  mark(prompt: string): Promise<{ text: string; tokens: number }>;
}

/** The model of the role `docs_judge`. It comes from another vendor than `docs_reader`. */
export function judgeModel(): string {
  readerModel(); // Throws when both roles have the same vendor.
  const { models, roles } = loadHarnessConfig().routing;
  const step = roles.docs_judge?.[0];
  const judge = models[typeof step === 'string' ? step : step?.model ?? ''];
  if (!judge?.id || judge.family !== 'openai') {
    throw new Error(
      'docs_judge in harness.config.json needs an OpenAI model with an ID. The adapter runs the codex CLI.',
    );
  }
  return judge.id;
}

const SCHEMA = {
  type: 'object',
  properties: { present: { type: 'array', items: { type: 'integer' } } },
  required: ['present'],
  additionalProperties: false,
};

/** Run the judge with the codex CLI: its login on a computer, `CODEX_API_KEY` in CI. */
export function commandJudge(): Judge {
  const model = judgeModel();
  return {
    model,
    async mark(prompt) {
      // An empty folder: the judge must not see the sources of the statements.
      const dir = await Deno.makeTempDir();
      try {
        await Deno.writeTextFile(`${dir}/schema.json`, JSON.stringify(SCHEMA));
        const child = new Deno.Command('codex', {
          args: [
            'exec',
            '--ephemeral',
            '--ignore-user-config',
            '--ignore-rules',
            '--skip-git-repo-check',
            '--sandbox',
            'read-only',
            '--model',
            model,
            '--output-schema',
            `${dir}/schema.json`,
            '--json',
            '-',
          ],
          cwd: dir,
          stdin: 'piped',
          stdout: 'piped',
          stderr: 'null',
          signal: AbortSignal.timeout(180_000),
        }).spawn();
        const writer = child.stdin.getWriter();
        await writer.write(new TextEncoder().encode(prompt));
        await writer.close();
        const output = await child.output();
        return readJudgeEvents(new TextDecoder().decode(output.stdout), output.code);
      } finally {
        await Deno.remove(dir, { recursive: true });
      }
    },
  };
}

/** Read the answer and the number of tokens from the JSON lines of the CLI. */
export function readJudgeEvents(stdout: string, code: number): { text: string; tokens: number } {
  let text: string | undefined;
  let tokens: number | undefined;
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    const event = JSON.parse(line);
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
      text = event.item.text;
    }
    if (event.type === 'turn.completed') {
      tokens = (tokens ?? 0) + event.usage.input_tokens + event.usage.output_tokens;
    }
  }
  if (code !== 0 || typeof text !== 'string' || !Number.isSafeInteger(tokens)) {
    throw new Error(
      `docs_judge ended with code ${code} and returned ${
        text === undefined ? 'no answer' : 'no token count'
      }. ` +
        'Check the CLI login and the model in harness.config.json.',
    );
  }
  return { text, tokens: tokens! };
}
