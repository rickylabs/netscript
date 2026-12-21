import { fileURLToPath } from 'node:url';

/** Root test discovery delegates HTML parser tests to the site's frozen import map. */
Deno.test('ordered article comparison preserves structure, code, callout kind and diagram descriptions', async () => {
  const siteRoot = new URL('../', import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: [
      'test',
      '--frozen',
      '--config',
      fileURLToPath(new URL('deno.json', siteRoot)),
      '--allow-all',
      fileURLToPath(new URL('./parity-html-fixture.ts', import.meta.url)),
    ],
    cwd: siteRoot,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!output.success) {
    throw new Error(
      new TextDecoder().decode(output.stderr) + new TextDecoder().decode(output.stdout),
    );
  }
});
