/**
 * @module kernel/adapters/database/adoption/workspace/adopt-workspace
 *
 * Plans and performs the change of a workspace from Prisma to Drizzle spaces. The plan has the text
 * of every file, so that nothing can fail in the conversion after the database changed.
 */

import { join, resolve } from '@std/path';
import type {
  AdoptBaseline,
  AdoptSchemaPlan,
  AdoptSchemaProblem,
  AdoptWorkspaceDraft,
  AdoptWorkspaceRequest,
} from '../../../../application/database/adopt-schema-plan.ts';
import { parseExpectedCatalogFromSnapshot } from '../../drizzle/catalog-matcher.ts';
import { parseMigrationsModule } from '../../drizzle/fast-schema-parser.ts';
import type { AppSchemaComparison } from '../catalog/app-schema-comparison.ts';
import { readPrismaSchemaSource } from '../prisma/schema-source.ts';
import { BASELINE_ID, draftAppSchema } from './app-schema-draft.ts';
import {
  type BaselineMigration,
  compareBaseline,
  isRecorded,
  recordBaseline,
} from './baseline.ts';
import {
  checkFileChanges,
  describeFileChanges,
  displayPath,
  type WorkspaceFile,
  writeWorkspaceFiles,
} from './file-changes.ts';
import { buildWorkspaceFiles } from './workspace-files.ts';

/** Plan with the text of the files, which only this module reads. */
interface WorkspaceDraft extends AdoptWorkspaceDraft {
  readonly files: readonly WorkspaceFile[];
  readonly removals: readonly string[];
  readonly baseline?: BaselineMigration;
}

const EMPTY_PLAN = {
  files: [],
  models: [],
  pluginModels: [],
  problems: [],
  extensions: [],
  conflicts: [],
  fromDatabase: [],
  onlyInDatabase: [],
  changes: [],
} as const;

async function readTextIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

async function listFolders(path: string): Promise<readonly string[]> {
  try {
    const entries = await Array.fromAsync(Deno.readDir(path));
    return entries.filter(({ isDirectory }) => isDirectory).map(({ name }) => name).sort();
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  }
}

function planOf(comparison: AppSchemaComparison | undefined): Pick<
  AdoptSchemaPlan,
  'database' | 'conflicts' | 'fromDatabase' | 'onlyInDatabase'
> {
  const { database, conflicts, fromDatabase, onlyInDatabase } = comparison ??
    { ...EMPTY_PLAN, database: 'empty' as const };
  return { database, conflicts, fromDatabase, onlyInDatabase };
}

/** Read the first migration of the space `public`, if the workspace has that space. */
async function readBaseline(publicDir: string): Promise<BaselineMigration | undefined> {
  const module = await readTextIfExists(join(publicDir, 'migrations.generated.ts'));
  const first = module && parseMigrationsModule(module)[0];
  if (!first) return undefined;
  const snapshot = await readTextIfExists(join(publicDir, 'snapshot.json'));
  return {
    id: first.id,
    sql: first.sql,
    tables: snapshot ? [...parseExpectedCatalogFromSnapshot(snapshot).keys()] : [],
  };
}

/** Plan the baseline of one more database for a workspace that is already converted. */
async function draftConverted(
  request: AdoptWorkspaceRequest,
  publicDir: string,
): Promise<WorkspaceDraft> {
  const baseline = await readBaseline(publicDir);
  const unchanged = { status: 'converted', ...EMPTY_PLAN } as const;
  if (!baseline || await isRecorded(request, baseline)) {
    return { plan: { ...unchanged, ok: true, database: 'matches' }, files: [], removals: [] };
  }
  const comparison = await compareBaseline(request, baseline);
  return {
    plan: { ...unchanged, ok: comparison.database !== 'differs', ...planOf(comparison) },
    files: [],
    removals: [],
    ...(comparison.database === 'matches' ? { baseline } : {}),
  };
}

/** Report spaces that a conversion would overwrite. */
async function reportExistingSpaces(
  projectRoot: string,
  spacesDir: string,
  tables: ReadonlySet<string>,
): Promise<readonly AdoptSchemaProblem[]> {
  const problems: AdoptSchemaProblem[] = [];
  for (const name of await listFolders(spacesDir)) {
    const dir = join(spacesDir, name);
    const report = (message: string): void => {
      problems.push({ file: displayPath(projectRoot, dir), message });
    };
    if (name !== 'public') {
      report('The workspace has this space and also Prisma files. Remove one of them.');
      continue;
    }
    const module = await readTextIfExists(join(dir, 'migrations.generated.ts'));
    const migrations = module ? parseMigrationsModule(module) : [];
    const snapshot = await readTextIfExists(join(dir, 'snapshot.json'));
    const missing = snapshot
      ? [...parseExpectedCatalogFromSnapshot(snapshot).keys()].filter((name) => !tables.has(name))
      : [];
    if (migrations.some(({ id }) => id !== BASELINE_ID)) {
      report('This space has migrations of its own. Delete the Prisma files that are left.');
    } else if (missing.length > 0) {
      report(
        `This space has tables that the Prisma files do not have: ${missing.join(', ')}. ` +
          'Restore all Prisma files, or delete the ones that are left.',
      );
    }
  }
  return problems;
}

/** Plan the change of a workspace without writing anything. */
export async function draftAdoptWorkspace(
  request: AdoptWorkspaceRequest,
): Promise<AdoptWorkspaceDraft> {
  const projectRoot = resolve(request.projectRoot);
  const workspaceDir = join(projectRoot, 'database', 'postgres');
  const spacesDir = join(workspaceDir, 'spaces');
  const source = await readPrismaSchemaSource(projectRoot, workspaceDir);
  const hasPrisma = source.files.length > 0 || source.unread.length > 0;
  const hasSpaces = (await listFolders(spacesDir)).length > 0;
  if (!hasPrisma && hasSpaces && source.problems.length === 0) {
    return await draftConverted(request, join(spacesDir, 'public'));
  }

  const converts = hasPrisma || source.location !== undefined || source.problems.length > 0;
  const draft = converts ? await draftAppSchema(source, request) : undefined;
  const problems = [
    ...(draft?.problems ?? []),
    ...await reportExistingSpaces(
      projectRoot,
      spacesDir,
      new Set(draft?.space ? parseExpectedCatalogFromSnapshot(draft.space.snapshot).keys() : []),
    ),
  ];
  if (converts && source.files.length === 0) {
    problems.push({
      file: source.location ?? 'database/postgres',
      message: 'There is no `.prisma` file at the place where Prisma looks for the schema.',
    });
  }
  const convertible = problems.length === 0;
  const files = convertible
    ? await buildWorkspaceFiles({
      projectRoot,
      target: request.target,
      publicSpace: draft?.space,
    })
    : [];
  const removals = convertible ? source.files.map(({ path }) => path) : [];
  problems.push(...await checkFileChanges(projectRoot, files, removals));

  const comparison = planOf(draft?.comparison);
  const plan: AdoptSchemaPlan = {
    ok: problems.length === 0 && comparison.database !== 'differs',
    status: converts ? 'convert' : 'new',
    ...(source.location === undefined ? {} : { location: source.location }),
    files: source.files.map(({ file }) => file),
    models: draft?.models ?? [],
    pluginModels: draft?.pluginModels ?? [],
    problems,
    extensions: draft?.extensions ?? [],
    ...comparison,
    changes: await describeFileChanges(projectRoot, files, removals),
  };
  const space = draft?.space;
  const result: WorkspaceDraft = {
    plan,
    files,
    removals,
    ...(space && {
      baseline: {
        id: space.migration.id,
        sql: space.migration.sql,
        tables: [...parseExpectedCatalogFromSnapshot(space.snapshot).keys()],
      },
    }),
  };
  return result;
}

/**
 * Write the planned files, record the first migration, and remove the Prisma files last.
 *
 * A run that stops before its end still has every Prisma file, so the next run starts again.
 */
export async function applyAdoptWorkspace(
  request: AdoptWorkspaceRequest,
  draft: AdoptWorkspaceDraft,
): Promise<{
  readonly filesWritten: readonly string[];
  readonly filesRemoved: readonly string[];
  readonly baseline?: AdoptBaseline;
}> {
  const { files, removals, baseline: migration } = draft as WorkspaceDraft;
  const filesWritten = await writeWorkspaceFiles(files);
  const baseline = migration ? await recordBaseline(request, migration) : undefined;
  for (const path of removals) await Deno.remove(path);
  return { filesWritten, filesRemoved: removals, ...(baseline && { baseline }) };
}
