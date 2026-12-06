/**
 * Runs every generated app's own `deno task check` (fmt, lint and type-check) from the app
 * directory, so the app's lint tags apply exactly as they do for a user (#2848).
 */
import { join } from '@std/path';

/** One generated app checked by this probe. */
export interface GeneratedAppCheckResult {
  readonly app: string;
  readonly exitCode: number;
}

/** List the `apps/*` directories whose `deno.json` declares a `check` task, sorted by name. */
export async function discoverGeneratedAppChecks(projectRoot: string): Promise<string[]> {
  const appsRoot = join(projectRoot, 'apps');
  const apps: string[] = [];
  for await (const entry of Deno.readDir(appsRoot)) {
    if (!entry.isDirectory) continue;
    const config = await Deno.readTextFile(join(appsRoot, entry.name, 'deno.json')).catch(
      () => undefined,
    );
    if (config === undefined) continue;
    const tasks = (JSON.parse(config) as { tasks?: Record<string, unknown> }).tasks;
    if (tasks?.check !== undefined) apps.push(entry.name);
  }
  return apps.sort();
}

/** Run `deno task check` in each generated app; inherit output so the gate log shows failures. */
export async function checkGeneratedApps(
  projectRoot: string,
): Promise<readonly GeneratedAppCheckResult[]> {
  const apps = await discoverGeneratedAppChecks(projectRoot);
  const results: GeneratedAppCheckResult[] = [];
  for (const app of apps) {
    const { code } = await new Deno.Command('deno', {
      args: ['task', 'check'],
      cwd: join(projectRoot, 'apps', app),
      stdout: 'inherit',
      stderr: 'inherit',
    }).output();
    results.push({ app, exitCode: code });
  }
  return results;
}

if (import.meta.main) {
  const projectRoot = Deno.args[0];
  if (projectRoot === undefined) {
    console.error('Usage: check-generated-apps.ts <project-root>');
    Deno.exit(2);
  }
  const results = await checkGeneratedApps(projectRoot);
  console.log(JSON.stringify({ ok: results.every((r) => r.exitCode === 0), results }));
  if (results.length === 0) {
    console.error('No generated app with a `check` task was found under apps/.');
    Deno.exit(1);
  }
  if (results.some((result) => result.exitCode !== 0)) Deno.exit(1);
}
