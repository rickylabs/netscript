// Run third-party probes in their own locked workspace. Keep the host graph unchanged.
export const fixtures: URL = new URL('./fixtures/', import.meta.url);
export async function probe(entry: string, args: string[] = []): Promise<void> {
  const child = await new Deno.Command(Deno.execPath(), {
    cwd: fixtures,
    args: ['run', '--frozen', '-A', entry, ...args],
    stdout: 'inherit',
    stderr: 'inherit',
  }).spawn().status;
  if (!child.success) throw new Error(`${entry} failed (exit ${child.code})`);
}
