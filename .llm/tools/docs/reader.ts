import { loadHarnessConfig } from '../harness-config/harness-config.ts';

export interface Reader {
  model: string;
  turn(prompt: string): Promise<{ text: string; tokens: number }>;
}

export function readerModel(): string {
  const { models, roles } = loadHarnessConfig().routing;
  function first(name: string) {
    const step = roles[name]?.[0];
    return models[typeof step === 'string' ? step : step?.model ?? ''];
  }
  const reader = first('docs_reader'), judge = first('docs_judge');
  if (!reader?.id || reader.family !== 'anthropic' || !judge || judge.family === reader.family) {
    throw new Error(
      'harness.config.json has incompatible docs roles. Pin an Anthropic docs_reader ID and choose another vendor for docs_judge.',
    );
  }
  return reader.id;
}

// Each turn is stateless. The benchmark dispatches the four allowed calls itself.
// The CLI uses its login locally and the provider environment variable in CI.
export function commandReader(): Reader {
  const model = readerModel();
  return {
    model,
    async turn(prompt) {
      const child = new Deno.Command('claude', {
        args: [
          '-p',
          Deno.env.has('ANTHROPIC_API_KEY') ? '--bare' : '--safe-mode',
          '--strict-mcp-config',
          '--tools',
          '',
          '--no-session-persistence',
          '--model',
          model,
          '--output-format',
          'json',
          '--system-prompt',
          'Answer using only the supplied documentation tools. Follow the JSON protocol.',
        ],
        stdin: 'piped',
        stdout: 'piped',
        stderr: 'piped',
        signal: AbortSignal.timeout(180000),
      }).spawn();
      const writer = child.stdin.getWriter();
      await writer.write(new TextEncoder().encode(prompt));
      await writer.close();
      const output = await child.output();
      if (!output.success) {
        const stderr = new TextDecoder().decode(output.stderr)
          .replace(/(?:sk-ant-[\w-]+|Bearer\s+\S+)/gi, '[redacted]')
          .trim()
          .slice(0, 300);
        throw new Error(
          'docs_reader exited with code ' + output.code +
            (stderr ? ': ' + stderr : '') +
            '. Check the CLI login and the model in harness.config.json.',
        );
      }
      const response = JSON.parse(new TextDecoder().decode(output.stdout));
      const u = response.usage;
      const tokens = u?.input_tokens + u?.output_tokens + (u?.cache_creation_input_tokens ?? 0) +
        (u?.cache_read_input_tokens ?? 0);
      if (
        response.is_error || typeof response.result !== 'string' || !Number.isSafeInteger(tokens)
      ) {
        throw new Error(
          'docs_reader returned no answer or token count. Check the CLI JSON output.',
        );
      }
      return { text: response.result, tokens };
    },
  };
}
