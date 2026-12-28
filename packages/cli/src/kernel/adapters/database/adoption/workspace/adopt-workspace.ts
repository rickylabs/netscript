/**
 * @module kernel/adapters/database/adoption/workspace/adopt-workspace
 *
 * Plans and performs the change of a workspace from Prisma to Drizzle spaces. The plan has the text
 * of every file, so that nothing can fail in the conversion after the database changed.
 */

import { join, resolve } from '@std/path';
import { migrationMode } from '@netscript/database-drizzle/control-plane';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import {
  describePrismaCleanup,
  PRISMA_CLEANUP_FILE,
  type PrismaSource,
  readPrismaSource,
} from '@netscript/database-drizzle/prisma-source';
import {
  AdoptPlanChangedError,
  type AdoptWorkspaceCutover,
} from '../../../../application/database/adopt-prisma-database.ts';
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
import { ShadowStatementError } from '../catalog/shadow-schema.ts';
import { BASELINE_ID, draftAppSchema } from './app-schema-draft.ts';
import {
  type BaselineMigration,
  compareBaseline,
  describeJournalConflict,
  readPublicJournal,
  recordBaseline,
} from './baseline.ts';
import {
  checkFileChanges,
  describeFileChanges,
  displayPath,
  removeUnchangedFiles,
  type WorkspaceFile,
  writeWorkspaceFiles,
} from './file-changes.ts';
import { buildWorkspaceFiles } from './workspace-files.ts';

const WORKSPACE = 'database/postgres';

/** Plan with the text of the files, which only this module reads. */
interface WorkspaceDraft extends AdoptWorkspaceDraft {
  readonly files: readonly WorkspaceFile[];
  /** Prisma files with the text that was converted. */
  readonly converted: readonly WorkspaceFile[];
  /** Files that an earlier run converted and that have another text now. */
  readonly kept: readonly string[];
  /** Saved before the first Prisma file is removed, and removed after the last one. */
  readonly record?: WorkspaceFile;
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
    digest: await migrationDigest(first.sql),
    tables: snapshot ? [...parseExpectedCatalogFromSnapshot(snapshot).keys()] : [],
  };
}

interface PlannedBaseline {
  readonly comparison?: AppSchemaComparison;
  readonly baseline?: AdoptBaseline;
  readonly problem?: string;
}

/** Plan the journal entry for the first migration of a workspace that is converted already. */
async function planBaseline(
  request: AdoptWorkspaceRequest,
  migration: BaselineMigration,
): Promise<PlannedBaseline> {
  const { id, digest, sql } = migration;
  const planned = (status: AdoptBaseline['status']): AdoptBaseline => ({
    migration: id,
    digest,
    status,
  });
  const journal = await readPublicJournal(request);
  const conflict = describeJournalConflict(migration, journal);
  if (conflict !== undefined) return { problem: conflict };
  if (journal.has(id)) return { baseline: planned('present') };
  if (migrationMode('postgres', sql).kind !== 'transaction') {
    return {
      problem: 'This migration must run outside a transaction, so this command cannot compare it ' +
        'with the database.',
    };
  }
  try {
    const comparison = await compareBaseline(request, migration);
    if (comparison.database === 'differs') return { comparison };
    return {
      comparison,
      baseline: planned(comparison.database === 'matches' ? 'recorded' : 'pending'),
    };
  } catch (error) {
    if (!(error instanceof ShadowStatementError)) throw error;
    return { problem: error.message };
  }
}

/**
 * Plan the work for a workspace that has its spaces already: the baseline of one more database, and
 * the Prisma files that a stopped run did not remove.
 */
async function draftConverted(
  request: AdoptWorkspaceRequest,
  projectRoot: string,
  source: PrismaSource,
): Promise<WorkspaceDraft> {
  const { cleanup } = source;
  const migration = await readBaseline(join(projectRoot, WORKSPACE, 'spaces', 'public'));
  const { baseline, comparison, problem } = migration
    ? await planBaseline(request, migration)
    : {} as PlannedBaseline;
  const converted = cleanup?.files ?? [];
  const kept = cleanup?.changed ?? [];
  const removals = cleanup
    ? [...converted.map(({ path }) => path), ...(kept.length === 0 ? [cleanup.record.path] : [])]
    : [];
  const problems: AdoptSchemaProblem[] = [
    ...source.problems,
    ...(problem === undefined
      ? []
      : [{ file: `${WORKSPACE}/spaces/public/migrations.generated.ts`, message: problem }]),
    ...source.unread.map(({ file }) => ({
      file,
      message: 'The schema is converted already, and this file was not a part of it. ' +
        'Add its models to a space and delete the file.',
    })),
    ...await checkFileChanges(projectRoot, [], removals),
  ];
  const { database, ...differences } = planOf(comparison);
  return {
    plan: {
      ...EMPTY_PLAN,
      ok: problems.length === 0 && database !== 'differs',
      status: 'converted',
      problems,
      ...differences,
      database: comparison ? database : 'matches',
      ...(baseline && { baseline }),
      changes: [
        ...await describeFileChanges(projectRoot, [], removals),
        ...kept.map(({ file }) => ({ file, action: 'keep' as const })),
      ],
    },
    files: [],
    converted,
    kept: kept.map(({ path }) => path),
    ...(cleanup && { record: cleanup.record }),
    ...(migration && { baseline: migration }),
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

/** Whether the workspace has a space with its tables. */
async function hasSpaces(spacesDir: string): Promise<boolean> {
  for (const name of await listFolders(spacesDir)) {
    if (await readTextIfExists(join(spacesDir, name, 'schema.ts')) !== undefined) return true;
  }
  return false;
}

/** Plan the conversion of the Prisma files, or a starter space when there are none. */
async function draftConversion(
  request: AdoptWorkspaceRequest,
  projectRoot: string,
  source: PrismaSource,
): Promise<WorkspaceDraft> {
  const spacesDir = join(projectRoot, WORKSPACE, 'spaces');
  const converts = source.files.length > 0 || source.unread.length > 0 ||
    source.location !== undefined || source.problems.length > 0;
  const draft = converts ? await draftAppSchema(source, request) : undefined;
  const space = draft?.space;
  const tables = space ? [...parseExpectedCatalogFromSnapshot(space.snapshot).keys()] : [];
  const problems = [
    ...(draft?.problems ?? []),
    ...await reportExistingSpaces(projectRoot, spacesDir, new Set(tables)),
  ];
  if (converts && source.files.length === 0) {
    problems.push({
      file: source.location ?? WORKSPACE,
      message: 'There is no `.prisma` file at the place where Prisma looks for the schema.',
    });
  }
  const migration = space && {
    id: space.migration.id,
    sql: space.migration.sql,
    digest: await migrationDigest(space.migration.sql),
    tables,
  };
  const journal = await readPublicJournal(request);
  const conflict = describeJournalConflict(migration ?? { id: BASELINE_ID, digest: '' }, journal);
  if (conflict !== undefined && (migration || problems.length === 0)) {
    problems.push({ file: source.location ?? WORKSPACE, message: conflict });
  }

  const convertible = problems.length === 0;
  const files = convertible
    ? await buildWorkspaceFiles({ projectRoot, target: request.target, publicSpace: space })
    : [];
  const converted = convertible ? source.files : [];
  const removals = converted.map(({ path }) => path);
  const record = converted.length === 0 ? undefined : {
    path: join(projectRoot, WORKSPACE, PRISMA_CLEANUP_FILE),
    content: describePrismaCleanup(converted),
  };
  problems.push(
    ...await checkFileChanges(projectRoot, [...files, ...(record ? [record] : [])], removals),
  );

  const comparison = planOf(draft?.comparison);
  const status = migration && journal.has(migration.id)
    ? 'present'
    : comparison.database === 'matches'
    ? 'recorded'
    : 'pending';
  return {
    plan: {
      ok: problems.length === 0 && comparison.database !== 'differs',
      status: converts ? 'convert' : 'new',
      ...(source.location === undefined ? {} : { location: source.location }),
      files: source.files.map(({ file }) => file),
      models: draft?.models ?? [],
      pluginModels: draft?.pluginModels ?? [],
      problems,
      extensions: draft?.extensions ?? [],
      ...comparison,
      ...(migration && convertible && comparison.database !== 'differs'
        ? { baseline: { migration: migration.id, digest: migration.digest, status } }
        : {}),
      changes: await describeFileChanges(projectRoot, files, removals),
    },
    files,
    converted,
    kept: [],
    ...(record && { record }),
    ...(migration && { baseline: migration }),
  };
}

/** Plan the change of a workspace without writing anything. */
export async function draftAdoptWorkspace(
  request: AdoptWorkspaceRequest,
): Promise<AdoptWorkspaceDraft> {
  const projectRoot = resolve(request.projectRoot);
  const source = await readPrismaSource(projectRoot, WORKSPACE);
  const isConverted = await hasSpaces(join(projectRoot, WORKSPACE, 'spaces'));
  if (source.cleanup && !isConverted) {
    const { file } = source.cleanup.record;
    const message = 'This record says that the Prisma files are converted, but the workspace has ' +
      'no space. Restore the spaces, or delete the record to convert the files again.';
    const draft: WorkspaceDraft = {
      plan: {
        ...EMPTY_PLAN,
        ok: false,
        status: 'converted',
        database: 'matches',
        problems: [{ file, message }],
      },
      files: [],
      converted: [],
      kept: [],
    };
    return draft;
  }
  const isLeft = source.files.length > 0 || source.unread.length > 0 || source.problems.length > 0;
  return source.cleanup || (isConverted && !isLeft)
    ? await draftConverted(request, projectRoot, source)
    : await draftConversion(request, projectRoot, source);
}

/**
 * Write the planned files, record the first migration, and remove the Prisma files last.
 *
 * The list of the Prisma files is saved first, so that the next run finishes when this one stops.
 *
 * @throws AdoptPlanChangedError when a Prisma file or the database changed after the plan was made.
 */
export async function applyAdoptWorkspace(
  request: AdoptWorkspaceRequest,
  draft: AdoptWorkspaceDraft,
): Promise<AdoptWorkspaceCutover> {
  const { plan, files, converted, kept, record, baseline: migration } = draft as WorkspaceDraft;
  if (files.length > 0) {
    for (const { path, content } of converted) {
      if (await readTextIfExists(path) === content) continue;
      throw new AdoptPlanChangedError(
        `The file ${displayPath(resolve(request.projectRoot), path)}`,
      );
    }
  }
  const filesWritten = await writeWorkspaceFiles(files);
  if (record && files.length > 0) await writeWorkspaceFiles([record]);
  const { baseline } = plan;
  if (migration && baseline?.status === 'recorded') await recordBaseline(request, migration);
  const removal = await removeUnchangedFiles(resolve(request.projectRoot), converted);
  const filesKept = [...kept, ...removal.kept];
  if (record && filesKept.length === 0) await Deno.remove(record.path);
  return { filesWritten, filesRemoved: removal.removed, filesKept, ...(baseline && { baseline }) };
}
