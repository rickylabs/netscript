import { assertEquals } from '@std/assert';
import { join } from '@std/path';
import { renderAnalytics } from './rendered-analytics.ts';

/** A generated project also checks the types. The rules of this repository are stricter than those. */
Deno.test('the analytics service passes its own tests', async () => {
  await using analytics = await renderAnalytics();
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      'test',
      '--no-lock',
      '--no-check',
      '--allow-all',
      '--unstable-kv',
      '--config',
      new URL('../../../../deno.json', import.meta.url).pathname,
      join(analytics.root, 'services'),
    ],
    env: { NO_COLOR: '1' },
  }).output();
  const output = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
  assertEquals(code, 0, output);
});
