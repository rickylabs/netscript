/** R10 matches contiguous whole lines. An excerpt may start at any indentation. */
import { isAbsolute, join, relative } from '@std/path';
import { pageNodes } from '../page-source.ts';
import { type GradeFinding, type GradeRuleResult, type PageOptions, verdict } from './types.ts';

function outside(path: string): boolean {
  return isAbsolute(path) || /^\.\.(?:[\\/]|$)/.test(path);
}

export async function checkR10Example(
  { file, source, content }: PageOptions,
): Promise<GradeRuleResult> {
  const findings: GradeFinding[] = [];
  let checked = 0;
  const root = join(content, '_example');
  for (const { node, line, notes } of pageNodes(source)) {
    if (
      node.type !== 'code' || !['ts', 'tsx', 'typescript'].includes(node.lang ?? '') ||
      node.meta?.startsWith('no-check:')
    ) continue;
    const path = notes.file?.replace(/\s*\(excerpt\)$/, '').trim();
    if (path === 'Terminal' || path === 'Signature') continue;
    checked++;
    if (!path) {
      findings.push({ file, line, message: 'Add a file: note before this TypeScript block.' });
      continue;
    }
    let example: string;
    try {
      const target = await Deno.realPath(join(root, path));
      if (isAbsolute(path) || outside(relative(await Deno.realPath(root), target))) {
        throw new Deno.errors.NotFound();
      }
      example = await Deno.readTextFile(target);
    } catch (e) {
      if (!(e instanceof Deno.errors.NotFound || e instanceof Deno.errors.IsADirectory)) throw e;
      findings.push({ file, line, message: `Missing example file _example/${path}.` });
      continue;
    }
    const lines = example.split('\n').map((s) => s.trim());
    const code = node.value.split('\n').map((s) => s.trim());
    const start = code.findIndex(Boolean);
    const end = code.findLastIndex(Boolean);
    if (start < 0) {
      findings.push({ file, line: line + 1, message: 'Empty TypeScript block.' });
      continue;
    }
    let candidates = lines.map((_, i) => i);
    for (let i = Math.max(0, start); i <= end; i++) {
      candidates = candidates.filter((n) => lines[n + i - start] === code[i]);
      if (!candidates.length) {
        findings.push({
          file,
          line: line + 1 + i,
          message: `This line differs from _example/${path}.`,
        });
        break;
      }
    }
  }
  return verdict('R10', 'Example', findings, `${checked} TypeScript blocks matched`);
}
