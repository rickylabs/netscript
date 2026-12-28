import { DbError, type DbErrorCode } from '@netscript/database/contracts';
import { settleTransaction } from '@netscript/database/driver';
import type {
  ConcurrentIndexStatement,
  MigrationStep,
} from '@netscript/database-drizzle/migrations';
import { quoteIdent } from '../domain/identifiers.ts';
import type { PostgresClientPort } from '../ports/pool.ts';
import { type CreateIndex, createIndex, definitionOnCopy } from './index-comparison.ts';
import { type IndexReport, type IndexState, readIndexes } from './index-state.ts';
import { openJournal, recordStep } from './migration-journal.ts';

/** One index statement on the connection that holds the migration lock. */
export interface ConcurrentIndexRun {
  readonly client: PostgresClientPort;
  readonly target: string;
  readonly step: MigrationStep;
  readonly statement: ConcurrentIndexStatement;
  readonly signal?: AbortSignal;
}

interface Finding {
  readonly problem: string;
  readonly action: string;
}

const inToast = ({ name }: IndexState) => name.startsWith('pg_toast.');

const unfinished = (indexes: readonly IndexState[]): Finding => ({
  problem: `The index ${
    indexes.map(({ name }) => name).join(', ')
  } is invalid. A build did not finish.`,
  action: `Run ${
    indexes.map(({ name }) => `\`DROP INDEX CONCURRENTLY ${name};\``).join(' and ')
  }, then apply again.${
    indexes.some(inToast) ? ' Only a superuser can drop an index in `pg_toast`.' : ''
  }`,
});

/**
 * Compare the index that already has the name with the one of the statement.
 *
 * @returns What stops the run. Nothing when the two are the same.
 */
async function difference(
  { client, signal }: ConcurrentIndexRun,
  statement: CreateIndex,
  index: IndexState,
): Promise<Finding | undefined> {
  if (!index.complete && index.sameTable) return unfinished([index]);
  const wanted = await definitionOnCopy(client, statement, signal);
  if (index.complete && index.definition === wanted) return undefined;
  const { name, definition } = index;
  return {
    problem: wanted === undefined
      ? `The index ${name} already exists as \`${definition}\`. PostgreSQL cannot build the ` +
        `index of the migration on an empty copy of its table, so the two cannot be compared. ` +
        `The migration asks for \`${createIndex(statement, statement.table)}\`.`
      : `The index ${name} already exists with another definition, \`${definition}\`. ` +
        `The migration asks for \`${wanted}\`.`,
    action: `Give the existing index another name with ` +
      `\`ALTER INDEX ${name} RENAME TO <new name>;\`, then apply again.`,
  };
}

/** What is missing before the migration counts as complete. */
function defect(statement: ConcurrentIndexStatement, report: IndexReport): Finding | undefined {
  const { index, leftovers } = report;
  if (leftovers.length) return unfinished(leftovers);
  if (statement.action === 'drop') {
    return index && {
      problem: `The index ${index.name} is still there. The statement did not finish.`,
      action: 'Apply again.',
    };
  }
  if (statement.action === 'reindex' && statement.object === 'table') return undefined;
  if (!index) {
    const name = statement.action === 'create' ? statement.index : statement.name;
    return {
      problem: `The index ${name} does not exist after the statement. ` +
        `A table, view or sequence may have this name.`,
      action: 'Give that object another name, then apply again.',
    };
  }
  if (!index.complete) return unfinished([index]);
  if (statement.action === 'create' && (!index.sameTable || index.unique !== statement.unique)) {
    return {
      problem: `Another session created the index ${index.name} at the same time.`,
      action: 'Apply again. The next run compares the two.',
    };
  }
  return undefined;
}

/** What a failed statement left behind. Nothing means that the next run can start over. */
function remains(statement: ConcurrentIndexStatement, report: IndexReport): Finding | undefined {
  const { index, leftovers } = report;
  if (leftovers.length) return unfinished(leftovers);
  if (!index || index.complete) return undefined;
  return statement.action === 'drop'
    ? {
      problem: `The index ${index.name} is invalid but still there.`,
      action: 'Apply again.',
    }
    : unfinished([index]);
}

/** A transaction of its own, because the statement cannot share one. */
async function prepareJournal({ client, step, signal }: ConcurrentIndexRun): Promise<void> {
  await settleTransaction<void>({
    signal,
    async run(done) {
      await client.query('BEGIN', [], { signal });
      done(await openJournal(client, step.namespace, signal));
    },
    commit: () => client.commit({ signal }),
    rollback: () => client.rollback({ signal }),
    retire: () => client.destroy(),
  });
}

/** Resolve names in the space, as `SET LOCAL` does for a migration inside a transaction. */
async function inNamespace<T>(run: ConcurrentIndexRun, work: () => Promise<T>): Promise<T> {
  const { client, step, signal } = run;
  const { rows } = await client.query<{ readonly path: string }>(
    `SELECT pg_catalog.current_setting('search_path') AS path`,
    [],
    { signal },
  );
  const resolveIn = (path: string) =>
    client.query(`SELECT pg_catalog.set_config('search_path', $1, false)`, [path]);
  await resolveIn(`${quoteIdent(step.namespace, 'namespace')}, pg_catalog`);
  try {
    return await work();
  } finally {
    // A session that cannot be put back must not serve the next migration.
    if (!signal?.aborted) await resolveIn(rows[0].path).catch(() => client.destroy());
  }
}

async function runStatement(run: ConcurrentIndexRun): Promise<void | 'already-built'> {
  const { client, target, step, statement, signal } = run;
  const migration = `${step.namespace}.${step.id}`;
  const failure = (code: DbErrorCode, finding: Finding, cause?: unknown) =>
    Object.assign(new DbError(code, { target }), {
      message: `Migration ${migration}: ${finding.problem} ${finding.action}`,
      nextAction: finding.action,
      ...(cause instanceof DbError ? { cause } : {}),
    });

  const unrecorded = (cause: unknown) =>
    failure('db.tx.unknown_commit_outcome', {
      problem: 'The statement is complete, but the migration may not be recorded.',
      action: 'Apply again. The next run checks the index first.',
    }, cause);

  const before = await readIndexes(client, statement, signal);
  if (before.leftovers.length) {
    throw failure('db.migration.stale_plan', unfinished(before.leftovers));
  }
  if (statement.action === 'create' && before.index) {
    const found = await difference(run, statement, before.index);
    if (found) throw failure('db.migration.stale_plan', found);
    try {
      await recordStep(client, step, signal);
    } catch (error) {
      throw unrecorded(error);
    }
    return 'already-built';
  }

  try {
    await client.query(step.statements[0], [], { signal });
  } catch (error) {
    if (signal?.aborted || !(error instanceof DbError)) throw error;
    let report: IndexReport;
    try {
      report = await readIndexes(client, statement, signal);
    } catch {
      throw failure('db.tx.unknown_commit_outcome', {
        problem: 'The connection was lost while the statement ran.',
        action: 'Apply again. The next run checks the index first.',
      }, error);
    }
    const left = remains(statement, report);
    if (!left) throw error;
    if (error.code === 'db.constraint.unique') {
      throw failure(error.code, {
        problem: `The table holds duplicate values. ${left.problem}`,
        action: `Correct the duplicates. ${left.action}`,
      }, error);
    }
    throw failure('db.migration.stale_plan', {
      problem: `The statement failed (${error.code}). ${left.problem}`,
      action: left.action,
    }, error);
  }

  let after: Finding | undefined;
  try {
    after = defect(statement, await readIndexes(client, statement, signal));
    if (!after) await recordStep(client, step, signal);
  } catch (error) {
    throw unrecorded(error);
  }
  if (after) throw failure('db.migration.stale_plan', after);
}

/**
 * Run the one statement of a step outside a transaction, check the index, then record the step.
 *
 * PostgreSQL commits a concurrent statement in several steps of its own. When it stops halfway,
 * an invalid index stays in the catalog. Nothing is recorded before the index is complete.
 *
 * @returns `already-built` when an earlier run stopped between the index and the entry.
 */
export async function commitConcurrentIndex(
  run: ConcurrentIndexRun,
): Promise<void | 'already-built'> {
  const { client, signal } = run;
  try {
    await prepareJournal(run);
    return await inNamespace(run, () => runStatement(run));
  } catch (error) {
    if (!signal?.aborted) throw error;
    // The server may still work on the statement. Give up the session, and with it the lock.
    await client.destroy();
    // Only a failure with instructions has a message other than its code.
    if (error instanceof DbError && error.message !== error.code) throw error;
    throw new DOMException('Migration cancelled.', 'AbortError');
  }
}
