import type { SourceRewrite } from './app-codemod.ts';
import { ModuleEdits } from './module-edits.ts';
import { scanSource } from './source-scan.ts';

const MODULE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** Apply one rewrite to each module, turning unsupported syntax into a diagnostic. */
export function rewriteSources(
  files: ReadonlyMap<string, string>,
  relevant: RegExp,
  rewrite: SourceRewrite,
): { files: Map<string, string>; diagnostics: string[] } {
  const changed = new Map<string, string>();
  const diagnostics: string[] = [];
  for (const [path, source] of files) {
    if (!MODULE.test(path) || !relevant.test(source)) continue;
    try {
      const edits = new ModuleEdits(scanSource(source, /\.[jt]sx$/.test(path)));
      rewrite(path, edits);
      const content = edits.apply();
      diagnostics.push(...edits.diagnostics.map((message) => `${path}:${message}`));
      if (content !== source) changed.set(path, content);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      diagnostics.push(`${path}: cannot be migrated automatically (${reason}).`);
    }
  }
  return { files: changed, diagnostics };
}
