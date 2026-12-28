import { fileURLToPath } from 'node:url';

/** Root CI discovers this bridge; the fixture needs the standalone site's import map. */
Deno.test('the reading pass keeps names whole and prepares tables, cards and chapters', async () => {
  const siteRoot = new URL('../', import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: [
      'test',
      '--no-lock',
      '--config',
      fileURLToPath(new URL('deno.json', siteRoot)),
      '--allow-read',
      fileURLToPath(new URL('./reading-fixture.ts', import.meta.url)),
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
