/** Formatting and CLI output helpers for `docs:coverage`. */
import type { BaselineInventory, CoverageValidationResult } from './types.ts';

export function printCoverageHelp(): void {
  console.log(
    [
      'Check or initialize docs/content/_data/coverage.json.',
      '',
      'Usage:',
      '  deno task docs:coverage [--group <n>] [--file <path>] [--json]',
      '  deno task docs:coverage --verify-git [--commit <sha>] [--rendered-site <dir>]',
      '  deno task docs:coverage --init [--out <path>] [--force]',
      '',
      'Options:',
      '  --group <n>            Fail when any row in group <n> (0 to 13) has no "to" field',
      '  --file <path>          Coverage JSON file to validate (default: docs/content/_data/coverage.json)',
      '  --verify-git           Re-read docs/site/ from the pinned baseline Git commit',
      '  --rendered-site <dir>  Verify every row anchor exists in the built baseline HTML',
      '  --init                 Write an initial unmapped coverage map from the baseline commit',
      '  --out <path>           Output path for --init (default: docs/content/_data/coverage.json)',
      '  --force                Allow --init to overwrite an existing file',
      '  --commit <sha>         Baseline commit hash for --init / --verify-git',
      '  --json                 Print the result as JSON',
      '  --help, -h             Print this help',
    ].join('\n'),
  );
}

export function printInitReport(options: {
  readonly json: boolean;
  readonly file: string;
  readonly outArg: string;
  readonly inventory: BaselineInventory;
  readonly rows: number;
  readonly sourcesSha256: string;
  readonly sourceGroupSha256: string;
}): void {
  const { json, file, outArg, inventory, rows, sourcesSha256, sourceGroupSha256 } = options;
  if (json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          file,
          commit: inventory.commit,
          files: inventory.files.length,
          markdown: inventory.markdown,
          vento: inventory.vento,
          pageTs: inventory.pageTs,
          headings: inventory.headings,
          rows,
          sourcesSha256,
          sourceGroupSha256,
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log(
    `Wrote ${rows} coverage rows (${inventory.files.length} files: ${inventory.markdown} md, ` +
      `${inventory.vento} vto, ${inventory.pageTs} page.ts; ${inventory.headings} headings) to ${outArg}.`,
  );
}

export function printValidationReport(options: {
  readonly result: CoverageValidationResult;
  readonly commit: string;
  readonly group?: number;
  readonly verifyGit: boolean;
  readonly json: boolean;
}): void {
  const { result, commit, group, verifyGit, json } = options;
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.ok) {
    const scope = group !== undefined ? ` (group ${group} complete)` : '';
    const gitNote = verifyGit ? ' [verified against Git]' : '';
    console.log(
      `PASS: ${result.rowCount} coverage rows match baseline ${commit.slice(0, 9)}` +
        `, ${result.mappedCount} mapped${scope}${gitNote}.`,
    );
    return;
  }
  for (const problem of result.problems.slice(0, 50)) {
    console.error(`${problem.file}:${problem.line} ${problem.message}`);
  }
  if (result.problems.length > 50) {
    console.error(`... and ${result.problems.length - 50} more errors.`);
  }
  console.error(
    `FAIL: ${result.problems.length} coverage errors across ${result.rowCount} rows.`,
  );
}
