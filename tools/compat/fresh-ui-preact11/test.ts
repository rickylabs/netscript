// Root test discovery runs this module from the repository. Keep the standalone
// Preact 11 import map, working directory and lock in the child process.
Deno.test('Fresh UI certifies the isolated Preact 11 production build', async () => {
  const result = await new Deno.Command(Deno.execPath(), {
    cwd: new URL('.', import.meta.url),
    args: ['task', 'test'],
  }).output();
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  if (!result.success) {
    throw new Error(
      `Preact 11 certification failed\n${decode(result.stderr)}\n${decode(result.stdout)}`,
    );
  }
});
