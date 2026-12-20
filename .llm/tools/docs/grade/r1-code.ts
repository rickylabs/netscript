/** R1 Code: extract fenced blocks, check CLI examples, and compile TypeScript/TSX blocks. */
import { checkCliExamples } from '../cli-example-policy.ts';
import { compileSnippetAnalysis } from '../snippet-compiler.ts';
import { extractFencedBlocks } from '../snippet-extractor.ts';
import type { SnippetSiteAnalysis } from '../snippet-policy.ts';
import type { GradeFinding, GradeRuleResult } from './types.ts';

export interface R1Options {
  readonly file: string;
  readonly source: string;
  readonly repoRoot: string;
  readonly compile?: typeof compileSnippetAnalysis;
}

/** Grade one Markdown page against R1 (Code). */
export async function checkR1Code(options: R1Options): Promise<GradeRuleResult> {
  const { file, source, repoRoot, compile = compileSnippetAnalysis } = options;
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

  let blocks;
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

  if (checked > 0) {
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
      const lines = result.diagnostics
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const firstLoc = lines.find((line) => line.includes(`${file}:`));
      const lineMatch = firstLoc
        ? new RegExp(`${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)`).exec(firstLoc)
        : null;
      findings.push({
        file,
        line: lineMatch ? Number(lineMatch[1]) : tsLikeBlocks[0]?.openingLine ?? 1,
        message: `TypeScript check failed: ${
          lines.slice(0, 6).join(' | ')
        }. Fix the code block and run docs:grade again.`,
      });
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

  return {
    rule: 'R1',
    name: 'Code',
    status: 'PASS',
    summary: `${checked} TypeScript block${
      checked === 1 ? '' : 's'
    } compiled (${blocks.length} fenced total)`,
    findings: [],
  };
}
