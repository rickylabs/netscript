import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SpaceDialect } from '../domain/space.ts';
import type { KitRequest, KitResult, KitRunner } from '../ports/kit-runner.ts';
import { collectOutput, prepareOutput, writeSchema } from './files.ts';
import { normalizePull, resolveSchema } from './pull.ts';
import { snapshotRequest } from './request.ts';

type KitDialect = 'postgresql' | 'mysql' | 'mssql' | 'sqlite' | 'turso';

function toKitDialect(dialect: SpaceDialect): KitDialect {
  return dialect === 'postgres' ? 'postgresql' : dialect;
}

function matchesKitDialect(expected: KitDialect, observed: string | undefined): boolean {
  if (observed === expected) return true;
  // Drizzle Kit routes offline Turso operations through its SQLite engine and tags output 'sqlite'.
  return expected === 'turso' && observed === 'sqlite';
}

function liveFilter(dialect: KitDialect, space: string): {
  schemaFilter: string;
  tablesFilter?: never;
} | {
  tablesFilter: string;
  schemaFilter?: never;
} {
  if (dialect === 'postgresql' || dialect === 'mssql') {
    return { schemaFilter: space };
  }
  return { tablesFilter: `${space}__*` };
}

async function execute(runner: KitRunner, input: KitRequest, root: string): Promise<KitResult> {
  const dialect = toKitDialect(input.dialect ?? 'postgres');
  const out = join(root, 'migrations');
  await prepareOutput(out, 'migrations' in input ? input.migrations : {});
  const schema = 'schema' in input ? await writeSchema(root, resolveSchema(input.schema)) : '';
  const run = () => {
    switch (input.operation) {
      case 'up':
        return runner.up({ dialect, out });
      case 'check':
        return runner.check({ dialect, out });
      case 'exportSql':
        return runner.exportSql({ dialect, schema });
      case 'generate':
        return runner.generate({
          dialect,
          schema,
          out,
          name: input.name,
          fixConflicts: input.fixConflicts ?? false,
          hints: [...input.hints ?? []],
        });
      case 'pull':
        return runner.pull({
          dialect,
          out,
          url: input.url,
          ...(input.authToken !== undefined ? { authToken: input.authToken } : {}),
          ...liveFilter(dialect, input.space),
        });
      case 'push':
        return runner.push({
          dialect,
          schema,
          url: input.url,
          ...(input.authToken !== undefined ? { authToken: input.authToken } : {}),
          ...liveFilter(dialect, input.space),
        });
    }
  };
  const failure = { status: 'error', code: 'kit_failed' } as const;
  let response;
  try {
    response = await run();
  } catch {
    return failure;
  }
  if (response.status === 'missing_hints') {
    if (input.operation !== 'generate' && input.operation !== 'push') return failure;
    if (!Array.isArray(response.unresolved) || !response.unresolved.length) return failure;
    return { status: 'missing_hints', unresolved: response.unresolved.length };
  }
  if (
    (response.status !== 'ok' && response.status !== 'no_changes') ||
    !matchesKitDialect(dialect, response.dialect) ||
    (response.status === 'no_changes' && input.operation !== 'generate' &&
      input.operation !== 'push')
  ) return failure;
  const statements = response.status === 'ok' && input.operation === 'exportSql'
    ? response.statements
    : [];
  if (!Array.isArray(statements) || statements.some((s) => typeof s !== 'string')) return failure;
  const files = await collectOutput(out);
  if (input.operation === 'pull' && !Object.hasOwn(files, 'schema.ts')) return failure;
  return {
    status: response.status,
    files: input.operation === 'pull' ? normalizePull(files) : files,
    statements: Object.freeze([...statements]),
  };
}

export async function stage(input: KitRequest, runner: KitRunner): Promise<KitResult> {
  let request;
  try {
    request = snapshotRequest(input);
  } catch {
    return { status: 'error', code: 'invalid_request' };
  }
  try {
    const root = await mkdtemp(join(tmpdir(), 'netscript-kit-'));
    try {
      return await execute(runner, request, root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  } catch {
    return { status: 'error', code: 'staging_failed' };
  }
}
