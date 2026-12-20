/** Run the tests of a starter's stores in a generated app, on a copy of its SQLite database. */
import { DatabaseSync } from 'node:sqlite';
import { assert } from './visitor.ts';

/** The only database file of the project. Its name can differ from the one of the project. */
function databaseFile(folder: string): string {
  const files = [...Deno.readDirSync(folder)].filter(({ name }) => name.endsWith('.db'));
  assert(files.length === 1, `Expected one database file in ${folder}, found ${files.length}`);
  return `${folder}/${files[0]!.name}`;
}

export async function probeDatabase(projectRoot: string, starter: string): Promise<void> {
  const tests = new URL(`./${starter}-database_test.ts.template`, import.meta.url);
  const service = `${projectRoot}/services/${starter}`;
  const copied = `${service}/src/database_test.ts`;
  const folder = await Deno.makeTempDir();
  try {
    const copy = `${folder}/copy.db`;
    const source = new DatabaseSync(databaseFile(`${projectRoot}/database/sqlite`), {
      readOnly: true,
    });
    source.prepare('VACUUM INTO ?').run(copy);
    source.close();
    await Deno.copyFile(tests, copied);
    const { success } = await new Deno.Command(Deno.execPath(), {
      args: ['test', '-A', '--minimum-dependency-age=0', 'src/database_test.ts'],
      cwd: service,
      env: { SQLITE_URI: `file:${copy}` },
      stdout: 'inherit',
      stderr: 'inherit',
    }).spawn().status;
    assert(success, `The stores of the service ${starter} failed their tests`);
  } finally {
    await Deno.remove(copied).catch(() => {});
    await Deno.remove(folder, { recursive: true });
  }
}

if (import.meta.main) {
  const [projectRoot, starter] = Deno.args;
  if (!projectRoot || !starter) throw new Error('Expected project folder and starter');
  await probeDatabase(projectRoot, starter);
}
