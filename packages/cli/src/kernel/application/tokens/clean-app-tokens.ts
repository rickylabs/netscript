import { TOKEN_PRESET_FILE } from '../../domain/tokens/token-config.ts';
import {
  type AppTokenDependencies,
  assertTokenApp,
  createTokenContainment,
  tokenOutputFile,
} from './token-files.ts';

/** Remove only known generated files, retaining app CSS, configuration and all sources. */
export async function cleanAppTokens(
  root: string,
  dependencies: AppTokenDependencies,
): Promise<readonly string[]> {
  const { fs, tokenEngine } = dependencies;
  const project = await createTokenContainment(root, fs);
  await assertTokenApp(root, fs, project);
  const outputFiles = await tokenEngine.outputFiles(true);
  const candidates = await Promise.all(
    outputFiles.filter((name) => name !== TOKEN_PRESET_FILE).map(async (name) => {
      const file = tokenOutputFile(name);
      const { path } = await project.resolve(file);
      return { file, path };
    }),
  );
  const removed: string[] = [];
  for (const { file, path } of candidates) {
    if (await fs.exists(path)) {
      if (!(await fs.stat(path)).isFile) {
        throw new Error(`Generated token asset is not a file: ${file}`);
      }
      await fs.remove(path);
      removed.push(file);
    }
  }
  return removed;
}
