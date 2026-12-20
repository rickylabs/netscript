import { join } from '@std/path';
import { SCAFFOLD_DIRS } from '../../../constants/scaffold/scaffold-dirs.ts';
import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../../domain/scaffold/scaffold-options.ts';
import type { InitPipelineContext } from '../context.ts';
import { writeNormalizedAppFiles } from './write-app-files.ts';

export async function scaffoldApp(
  context: InitPipelineContext,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  const start = performance.now();
  const filesCreated: string[] = [];
  const directoriesCreated: string[] = [];
  const filesSkipped: string[] = [];
  const appDir = join(
    options.targetPath,
    SCAFFOLD_DIRS.APPS,
    options.appName,
  );

  // Replace the workspace member placeholder written by scaffoldRoot in every init mode.
  const overwriteNormalizedFiles = true;

  await writeNormalizedAppFiles(
    context,
    options,
    appDir,
    overwriteNormalizedFiles,
    filesCreated,
    filesSkipped,
    directoriesCreated,
  );

  const durationMs = performance.now() - start;
  return {
    filesCreated,
    directoriesCreated,
    filesSkipped,
    totalOperations: filesCreated.length + directoriesCreated.length,
    durationMs,
  };
}
