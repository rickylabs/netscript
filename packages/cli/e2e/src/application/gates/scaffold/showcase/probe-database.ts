/** Run the tests of a starter's stores in a generated app, on a copy of its SQLite database. */
import { DatabaseSync } from 'node:sqlite';
import { assert } from './visitor.ts';

/** Find the project SQLite database file under `.data/main` (Drizzle) or `database/sqlite`. */
function databaseFile(projectRoot: string): string {
  const candidates = [`${projectRoot}/.data/main`, `${projectRoot}/database/sqlite`];
  for (const folder of candidates) {
    let entries: Deno.DirEntry[];
    try {
      entries = [...Deno.readDirSync(folder)];
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      throw error;
    }
    const files = entries.filter(({ isFile, name }) => isFile && name.endsWith('.db'));
    if (files.length === 1) return `${folder}/${files[0]!.name}`;
    if (files.length > 1) {
      assert(false, `Expected one database file in ${folder}, found ${files.length}`);
    }
  }
  assert(
    false,
    `Expected one .db file in ${candidates.join(' or ')}, found none`,
  );
}

export async function probeDatabase(projectRoot: string, starter: string): Promise<void> {
  const tests = new URL(`./database/${starter}-database_test.ts.template`, import.meta.url);
  const service = `${projectRoot}/services/${starter}`;
  const copied = `${service}/src/database_test.ts`;
  const folder = await Deno.makeTempDir();
  try {
    const copy = `${folder}/copy.db`;
    const source = new DatabaseSync(databaseFile(projectRoot), {
      readOnly: true,
    });
    source.prepare('VACUUM INTO ?').run(copy);
    source.close();
    await Deno.copyFile(tests, copied);
    const url = `file:${copy}`;
    const { success } = await new Deno.Command(Deno.execPath(), {
      args: ['test', '-A', '--minimum-dependency-age=0', 'src/database_test.ts'],
      cwd: service,
      env: {
        ConnectionStrings__main: url,
        MAIN_URI: url,
        DATABASE_URL: url,
        SQLITE_URI: url,
      },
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
