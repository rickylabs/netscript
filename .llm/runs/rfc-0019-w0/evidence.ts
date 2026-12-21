import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';

// Preserve the original ancestry anchor. The graph must match the newer integration tree.
export const integration = '1eee3437ef9ea940e085027d0599d00a9808061d';
export const base = 'e39d5eb60b90d7bbd59422ff5204988584f60179';
export const pinnedMain = '56e359733eb824bedc07c656d09ed11fee1586e4';
export const companion = '47538f705e862a155c77f638816332f05ae78c3a';
export const lane: string[] = [
  'extended/spikes/drizzle1/REPORT.md',
  ...['summary', 'features', 'dx'].map((n) => 'results/spikes/drizzle1/' + n + '.json'),
];
export const dir = '.llm/runs/rfc-0019-w0';
export const sha = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');
export const hashFile = (path: string): string => sha(Deno.readFileSync(path));
export function run(
  cmd: string,
  args: string[],
  cwd: string = Deno.cwd(),
): { argv: string[]; exit: number; stdout: string; stderr: string } {
  const result = new Deno.Command(cmd, {
    args,
    cwd,
    env: { GIT_OPTIONAL_LOCKS: '0', ASPIRE_CLI_TELEMETRY_OPTOUT: '1', DOTNET_PROCESSOR_COUNT: '1' },
  }).outputSync();
  const [stdout, stderr] = [result.stdout, result.stderr].map((v) =>
    new TextDecoder().decode(v).trim()
  );
  return { argv: [cmd, ...args], exit: result.code, stdout, stderr };
}
export function checked(cmd: string, args: string[], cwd?: string): string {
  const result = run(cmd, args, cwd);
  assert.equal(result.exit, 0, result.stderr);
  return result.stdout;
}
