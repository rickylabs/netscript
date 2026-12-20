import { assertEquals } from '@std/assert';
import { join } from '@std/path';
import { renderAssistant } from './rendered-assistant.ts';

Deno.test('the assistant service passes its own domain, application and access tests', async () => {
  await using assistant = await renderAssistant();
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      'test',
      '--no-lock',
      '--no-check',
      '--allow-all',
      '--unstable-kv',
      '--config',
      new URL('../../../../deno.json', import.meta.url).pathname,
      join(assistant.root, 'services'),
    ],
    env: { NO_COLOR: '1' },
  }).output();
  const output = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
  assertEquals(code, 0, output);
});
