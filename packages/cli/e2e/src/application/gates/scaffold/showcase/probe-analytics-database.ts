/** Run the tests of the analytics stores in a generated app, on a copy of its SQLite database. */
import { DatabaseSync } from 'node:sqlite';
import { assert } from './visitor.ts';

const TESTS = new URL('./analytics-database_test.ts.template', import.meta.url);

export async function probeAnalyticsDatabase(projectRoot: string, name: string): Promise<void> {
  const service = `${projectRoot}/services/analytics`;
  const copied = `${service}/src/database_test.ts`;
  const folder = await Deno.makeTempDir();
  try {
    const copy = `${folder}/copy.db`;
    const source = new DatabaseSync(`${projectRoot}/database/sqlite/${name}.db`, {
      readOnly: true,
    });
    source.prepare('VACUUM INTO ?').run(copy);
    source.close();
    await Deno.copyFile(TESTS, copied);
    const { success } = await new Deno.Command(Deno.execPath(), {
      args: ['test', '-A', '--minimum-dependency-age=0', 'src/database_test.ts'],
      cwd: service,
      env: { SQLITE_URI: `file:${copy}` },
      stdout: 'inherit',
      stderr: 'inherit',
    }).spawn().status;
    assert(success, 'The stores of the analytics service failed their tests');
  } finally {
    await Deno.remove(copied).catch(() => {});
    await Deno.remove(folder, { recursive: true });
  }
}

if (import.meta.main) {
  const [projectRoot, name] = Deno.args;
  if (!projectRoot || !name) throw new Error('Expected project folder and project name');
  await probeAnalyticsDatabase(projectRoot, name);
}
