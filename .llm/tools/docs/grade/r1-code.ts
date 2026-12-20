/**
 * R1 Code: extract every fenced code block via the shared extractor, check CLI examples, and
 * compile TS/TSX blocks. A page of the new site is compiled in its example project, like a build.
 */
import { checkCliExamples } from '../cli-example-policy.ts';
import { compileSnippetAnalysis } from '../snippet-compiler.ts';
import { extractFencedBlocks, type FencedBlock } from '../snippet-extractor.ts';
import type { SnippetSiteAnalysis } from '../snippet-policy.ts';
import type { GradeFinding, GradeRuleResult } from './types.ts';

export { extractFencedBlocks as extractCodeBlocksFromAst } from '../snippet-extractor.ts';

export interface R1Options {
  readonly file: string;
  readonly source: string;
  readonly repoRoot: string;
  readonly compile?: typeof compileSnippetAnalysis;
  /** Compiles the blocks of the page together, as its build does. Without it, each block is alone. */
  readonly checkPage?: (file: string) => Promise<readonly GradeFinding[]>;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse mapped TypeScript compiler diagnostics, skipping Deno download/package warnings and
 * `source fences:` inventory headers so findings point at the real failing code line.
 */
export function parseCompilerDiagnostics(
  diagnostics: string,
  file: string,
  fallbackLine: number,
): GradeFinding[] {
  const rawLines = diagnostics
    .split('\n')
    .map((line) => line.replace(/\r$/, ''));

  const filtered: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('source fences:')) continue;
    if (/^(?:Warning|Check|Download|Initialize)\b/.test(trimmed)) continue;
    filtered.push(trimmed);
  }

  const fileLocRe = new RegExp(`${escapeRegExp(file)}:(\\d+)(?::(\\d+))?`);
  const findings: GradeFinding[] = [];

  for (let i = 0; i < filtered.length; i++) {
    const line = filtered[i]!;
    if (!/^TS\d+\s+\[ERROR\]:|^error:/i.test(line)) continue;
    let mappedLine = fallbackLine;
    let snippet = '';
    for (let j = i + 1; j < Math.min(filtered.length, i + 8); j++) {
      const next = filtered[j]!;
      if (/^TS\d+\s+\[ERROR\]:|^error:/i.test(next)) break;
      const loc = fileLocRe.exec(next);
      if (loc) {
        mappedLine = Number(loc[1]);
        break;
      }
      if (!snippet && !/^[~^]+$/.test(next) && !next.startsWith('at ')) {
        snippet = next;
      }
    }
    const detail = snippet ? `${line} (code: ${snippet})` : line;
    findings.push({
      file,
      line: mappedLine,
      message: `${detail}. Fix the TypeScript code block and run docs:grade again.`,
    });
  }

  if (findings.length === 0 && filtered.length > 0) {
    const locLine = filtered.find((l) => fileLocRe.test(l));
    const loc = locLine ? fileLocRe.exec(locLine) : null;
    findings.push({
      file,
      line: loc ? Number(loc[1]) : fallbackLine,
      message: `TypeScript check failed: ${
        filtered.slice(0, 4).join(' | ')
      }. Fix the code block and run docs:grade again.`,
    });
  }

  return findings;
}

/** Grade one Markdown page against R1 (Code). */
export async function checkR1Code(options: R1Options): Promise<GradeRuleResult> {
  const { file, source, repoRoot, compile = compileSnippetAnalysis, checkPage } = options;
  const findings: GradeFinding[] = [];

  try {
    checkCliExamples(source, file);
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const lineMatch = /:(\d+)/.exec(raw);
    findings.push({
      file,
      line: lineMatch ? Number(lineMatch[1]) : 1,
      message: `${raw}. Correct the CLI command example and grade again.`,
    });
  }

  let blocks: FencedBlock[];
  try {
    blocks = extractFencedBlocks(source, file);
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const lineMatch = /:(\d+)/.exec(raw);
    findings.push({
      file,
      line: lineMatch ? Number(lineMatch[1]) : 1,
      message: `${raw}. Fix the code fence and grade again.`,
    });
    return {
      rule: 'R1',
      name: 'Code',
      status: 'FAIL',
      summary: `${findings.length} code fence error${findings.length === 1 ? '' : 's'}`,
      findings,
    };
  }

  const tsLikeBlocks = blocks.filter((block) => block.checkedLanguage !== undefined);
  const exemptions = tsLikeBlocks.filter((block) => block.exemptionReason !== undefined);
  const checked = tsLikeBlocks.length - exemptions.length;

  if (checked > 0 && checkPage) {
    findings.push(...await checkPage(file));
  } else if (checked > 0) {
    const analysis: SnippetSiteAnalysis = {
      blocks,
      tier1Blocks: tsLikeBlocks,
      exemptions,
      census: {
        scanned: blocks.length,
        ts: blocks.filter((b) => b.checkedLanguage === 'ts').length,
        tsx: blocks.filter((b) => b.checkedLanguage === 'tsx').length,
        typescript: blocks.filter((b) => b.checkedLanguage === 'typescript').length,
        tsLike: tsLikeBlocks.length,
        tier1: tsLikeBlocks.length,
        checked,
        exempt: exemptions.length,
        outsideFloor: 0,
        malformed: 0,
      },
    };
    const result = await compile(analysis, repoRoot);
    if (result.code !== 0) {
      const parsed = parseCompilerDiagnostics(
        result.diagnostics,
        file,
        tsLikeBlocks[0]?.openingLine ?? 1,
      );
      findings.push(...parsed);
    }
  }

  if (findings.length > 0) {
    return {
      rule: 'R1',
      name: 'Code',
      status: 'FAIL',
      summary: `${findings.length} failure${
        findings.length === 1 ? '' : 's'
      } across ${checked} TypeScript block${checked === 1 ? '' : 's'}`,
      findings,
    };
  }

  const exemptNote = exemptions.length > 0 ? `, ${exemptions.length} exempt with reason` : '';
  return {
    rule: 'R1',
    name: 'Code',
    status: 'PASS',
    summary: `${checked} TypeScript block${
      checked === 1 ? '' : 's'
    } compiled (${blocks.length} code blocks total${exemptNote})`,
    findings: [],
  };
}
