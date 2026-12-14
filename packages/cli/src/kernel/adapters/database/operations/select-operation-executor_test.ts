import { assertInstanceOf, assertRejects } from 'jsr:@std/assert@^1';

import { ScaffoldValidationError } from '../../../domain/errors.ts';
import { MemoryFileSystemAdapter } from '../../scaffold/memory-fs.ts';
import { DbOperationRunner } from './operation-runner.ts';
import { selectDbOperationExecutor } from './select-operation-executor.ts';
import { DbWorkspaceTaskRunner } from './workspace-task-runner.ts';

Deno.test('selectDbOperationExecutor drives the AppHost when the project has one', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/project/aspire/apphost.mts', '// apphost');

  assertInstanceOf(await selectDbOperationExecutor('/project', fs), DbOperationRunner);
});

// #1996: a --no-aspire project must never try to start an AppHost that does not exist.
Deno.test('selectDbOperationExecutor uses the workspace tasks without an AppHost', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/project/appsettings.json', '{}');

  assertInstanceOf(await selectDbOperationExecutor('/project', fs), DbWorkspaceTaskRunner);
});

// #2923: validate and generate can bypass Aspire via --offline even when an AppHost exists.
Deno.test('#2923: selectDbOperationExecutor bypasses AppHost for offline validate and generate', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/project/aspire/apphost.mts', '// apphost');

  assertInstanceOf(
    await selectDbOperationExecutor('/project', fs, { offline: true, operation: 'validate' }),
    DbWorkspaceTaskRunner,
  );
  assertInstanceOf(
    await selectDbOperationExecutor('/project', fs, { offline: true, operation: 'generate' }),
    DbWorkspaceTaskRunner,
  );
  await assertRejects(
    () => selectDbOperationExecutor('/project', fs, { offline: true, operation: 'migrate' }),
    ScaffoldValidationError,
    '--offline',
  );
});
