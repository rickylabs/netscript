/**
 * Live PostgreSQL proof that a second run of `netscript db adopt` finishes a workspace, whatever step
 * the first one stopped at.
 *
 * Active when `DRIZZLE_POSTGRES_URL` is set.
 */
import { assert, assertEquals, assertMatch } from '@std/assert';
import { join, relative } from '@std/path';
import { stub } from '@std/testing/mock';
import { ADMIN_URL } from '../support/adopt-plugins.ts';
import {
  checkLive,
  PLUGIN_SQL,
  SHOP,
  SHOP_SQL,
  withoutSnapshotIds,
} from '../support/adopt-shop.ts';
import {
  adopt,
  readDefinitions,
  readTree,
  withAdoptDatabase,
  withPrismaProject,
  writePrismaFiles,
} from '../support/adopt-workspace.ts';

const RECORD = 'database/postgres/prisma-cleanup.json';

/** Run work in which one change of a file of the project fails, as if the process ended there. */
async function stopAtChange(
  projectRoot: string,
  number: number,
  work: () => Promise<unknown>,
): Promise<string | undefined> {
  let changes = 0;
  let stoppedAt: string | undefined;
  const { remove, rename } = Deno;
  const change = (path: string | URL): void => {
    // Temporary files do not count.
    if (!String(path).startsWith(projectRoot) || /\.netscript-adopt-|\.tmp$/.test(String(path))) {
      return;
    }
    if (++changes !== number) return;
    stoppedAt = String(path);
    throw new Error('stop');
  };
  using _remove = stub(Deno, 'remove', async (path, options) => {
    change(path);
    await remove(path, options);
  });
  using _rename = stub(Deno, 'rename', async (from, to) => {
    change(to);
    await rename(from, to);
  });
  const error = await work().then(() => undefined, (cause: unknown) => cause);
  assertEquals(error instanceof Error ? error.message : error, stoppedAt && 'stop');
  return stoppedAt;
}

Deno.test({
  name: 'db adopt finishes in a second run, whatever file the first one stopped at',
  ignore: !ADMIN_URL,
  fn: () =>
    withPrismaProject(SHOP, ({ root }) =>
      withAdoptDatabase(ADMIN_URL, async (original) => {
        await original.run(SHOP_SQL + PLUGIN_SQL);
        const files = await readTree(root);
        /** Stop a first run at a change, finish with a second one, and return what is there. */
        const adoptTwice = async (number: number) => {
          const projectRoot = join(root, `run-${number}`);
          await writePrismaFiles(projectRoot, files);
          let stopped: string | undefined;
          await withAdoptDatabase(ADMIN_URL, async (database) => {
            const request = { projectRoot, ownerUrl: database.url };
            stopped = await stopAtChange(projectRoot, number, () => adopt(request));
            if (stopped !== undefined) {
              const second = await adopt(request);
              assertEquals(second.exitCode, 0, `${stopped}: ${JSON.stringify(second.schema)}`);
            }
            assertEquals((await checkLive(projectRoot, database.url, ['ns_auth'])).exitCode, 0);
          }, original);
          return {
            stopped: stopped && relative(projectRoot, stopped),
            tree: withoutSnapshotIds(await readTree(projectRoot)),
          };
        };
        const { tree: finished } = await adoptTwice(0);
        assertEquals(Object.keys(finished).filter((path) => path.includes('prisma')), []);

        const stops: string[] = [];
        for (let number = 1;; number++) {
          const { stopped, tree } = await adoptTwice(number);
          assertEquals(tree, finished, stopped);
          if (stopped === undefined) break;
          stops.push(stopped);
        }
        const written = Object.keys(finished).filter((path) => finished[path] !== files[path]);
        const removed = Object.keys(files).filter((path) => path.endsWith('.prisma'));
        assertEquals(stops.length, written.length + 1 + removed.length + 1, stops.join('\n'));
        assertEquals(stops.slice(0, written.length).sort(), written.sort());
        assertEquals([stops[written.length], stops.at(-1)], [RECORD, RECORD]);
        assertEquals(stops.slice(written.length + 1, -1).sort(), removed.sort());
      })),
});

Deno.test({
  name: 'db adopt keeps a Prisma file that changed after its conversion, and names it',
  ignore: !ADMIN_URL,
  fn: () =>
    withPrismaProject(
      SHOP,
      ({ root, workspace }) =>
        withAdoptDatabase(ADMIN_URL, async (database) => {
          await database.run(SHOP_SQL + PLUGIN_SQL);
          const request = { projectRoot: root, ownerUrl: database.url };
          const entry = 'schema/shop/deep/entry.prisma';
          const stop = (path: string | URL) => String(path).endsWith('.prisma');
          const { remove } = Deno;
          {
            using _remove = stub(Deno, 'remove', async (path, options) => {
              if (stop(path)) throw new Error('stop');
              await remove(path, options);
            });
            const error = await adopt(request).then(() => undefined, (cause: unknown) => cause);
            assertEquals(error instanceof Error && error.message, 'stop');
          }
          const changed = `${SHOP[entry]}\nmodel Later {\n  id Int @id\n}\n`;
          await writePrismaFiles(workspace, { [entry]: changed });

          const file = `database/postgres/${entry}`;
          const dry = await adopt({ ...request, dryRun: true });
          assertEquals(dry.exitCode, 0);
          assertEquals(dry.schema?.changes.filter(({ action }) => action === 'keep'), [
            { file, action: 'keep' },
          ]);
          const second = await adopt(request);
          assertEquals([second.exitCode, second.ok], [4, false]);
          assertEquals(second.workspaceCutover?.filesKept, [join(root, file)]);
          assertMatch(second.message!, /changed after they were converted/);
          const prisma = async () =>
            Object.keys(await readTree(root)).filter((path) => path.includes('prisma'));
          assertEquals((await prisma()).sort(), [RECORD, file].sort());
          assertEquals(await Deno.readTextFile(join(root, file)), changed);

          await Deno.remove(join(root, file));
          assertEquals((await adopt(request)).exitCode, 0);
          assertEquals(await prisma(), []);
        }),
    ),
});

Deno.test({
  name: 'db adopt continues after the plugin tables moved, and adopts the next database',
  ignore: !ADMIN_URL,
  fn: () =>
    withPrismaProject(SHOP, ({ root }) =>
      withAdoptDatabase(ADMIN_URL, async (database) => {
        await database.run(SHOP_SQL + PLUGIN_SQL);
        const request = { projectRoot: root, ownerUrl: database.url };
        const files = await readTree(root);

        const stopped = await adopt(request, {
          applyWorkspace: () => Promise.reject(new Error('stop')),
        }).then(() => undefined, (cause: unknown) => cause);
        assertEquals(stopped instanceof Error && stopped.message, 'stop');
        assertEquals(await readTree(root), files);
        assert((await readDefinitions(database, ['ns_auth'])).length > 0);

        // Without the workspace part, only the database counts.
        const databaseOnly = await adopt({ ...request, skipWorkspaceCutover: true });
        assertEquals(databaseOnly.exitCode, 0);
        assertEquals(databaseOnly.execution?.skippedSpaces, ['ns_auth']);
        assertEquals(await readTree(root), files);

        const second = await adopt(request);
        assertEquals(second.exitCode, 0);
        assertEquals(second.workspaceCutover?.baseline?.status, 'recorded');
        assertEquals((await checkLive(root, database.url, ['ns_auth'])).exitCode, 0);

        const last = await readTree(root);
        const again = await adopt(request);
        assertEquals([again.exitCode, again.schema?.status], [0, 'converted']);
        await withAdoptDatabase(ADMIN_URL, async (production) => {
          await production.run(SHOP_SQL + PLUGIN_SQL);
          const other = await adopt({ projectRoot: root, ownerUrl: production.url });
          assertEquals(other.workspaceCutover?.baseline?.status, 'recorded');
          assertEquals((await checkLive(root, production.url, ['ns_auth'])).exitCode, 0);
        });
        assertEquals(await readTree(root), last);
      })),
});
