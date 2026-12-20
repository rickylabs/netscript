/**
 * Build and validate the documentation coverage map at `docs/content/_data/coverage.json`.
 *
 * Normal validation compares `coverage.json` against the counts and canonical checksums stored in
 * `docs/content/_data/baseline.json`, requiring no Git history (shallow-clone safe).
 * `--init` and `--verify-git` read the pinned baseline commit from Git.
 *
 * Usage:
 *   deno task docs:coverage [--group <n>] [--file <path>] [--json]
 *   deno task docs:coverage --verify-git [--commit <sha>] [--rendered-site <dir>]
 *   deno task docs:coverage --init [--out <path>] [--force]
 *
 * Exit codes: 0 = valid; 1 = validation or Git error; 2 = wrong usage.
 */
import { fromFileUrl, relative, resolve } from 'jsr:@std/path@^1';
import {
  printCoverageHelp,
  printInitReport,
  printValidationReport,
} from './coverage-map/report.ts';
import {
  buildInitialCoverageRows,
  computeSourceGroupSha256,
  computeSourcesSha256,
  readBaselineCoverageManifest,
  readBaselineInventory,
} from './coverage-map/sources.ts';
import { readKnownTargets, verifyRenderedAnchors } from './coverage-map/targets.ts';
import {
  BASELINE_COMMIT,
  type CoverageBaselineManifest,
  type CoverageProblem,
  type CoverageRow,
  type CoverageValidationResult,
  MAX_GROUP,
} from './coverage-map/types.ts';
import { validateCoverageRows } from './coverage-map/validate.ts';

export { BASELINE_COMMIT, BASELINE_COUNTS, MAX_GROUP } from './coverage-map/types.ts';
export type {
  BaselineInventory,
  CoverageBaselineManifest,
  CoverageOwnersConfig,
  CoveragePrefixRule,
  CoverageProblem,
  CoverageRow,
  CoverageTargetKind,
  CoverageValidationResult,
  KnownTargets,
} from './coverage-map/types.ts';
export {
  buildInitialCoverageRows,
  computeSourceGroupSha256,
  computeSourcesSha256,
  extractSecondLevelAnchors,
  groupForSource,
  isBaselinePageSource,
  loadCoverageOwnersSync,
  readBaselineCoverageManifest,
  readBaselineInventory,
  slugifyBaselineHeading,
  TEMPLATE_RENDERED_ANCHORS,
} from './coverage-map/sources.ts';
export {
  isValidCoverageTarget,
  readKnownTargets,
  verifyRenderedAnchors,
} from './coverage-map/targets.ts';
export { findSourceLine, validateCoverageRows } from './coverage-map/validate.ts';

const REPO_ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));
const DEFAULT_FILE = 'docs/content/_data/coverage.json';

async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printCoverageHelp();
    return 0;
  }

  let init = false;
  let force = false;
  let verifyGit = false;
  let json = false;
  let group: number | undefined;
  let fileArg = DEFAULT_FILE;
  let outArg = DEFAULT_FILE;
  let renderedSite: string | undefined;
  let commit = BASELINE_COMMIT;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--init') {
      init = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg === '--verify-git') {
      verifyGit = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--group') {
      const value = args[++i];
      const parsed = Number(value);
      if (value === undefined || !Number.isInteger(parsed) || parsed < 0 || parsed > MAX_GROUP) {
        console.error(
          `Invalid --group value ${JSON.stringify(value)}. Pass an integer from 0 to ${MAX_GROUP}.`,
        );
        return 2;
      }
      group = parsed;
    } else if (arg === '--file') {
      const value = args[++i];
      if (!value) {
        console.error('Missing path after --file. Pass a path to a coverage JSON file.');
        return 2;
      }
      fileArg = value;
    } else if (arg === '--out') {
      const value = args[++i];
      if (!value) {
        console.error('Missing path after --out. Pass an output file path.');
        return 2;
      }
      outArg = value;
    } else if (arg === '--rendered-site') {
      const value = args[++i];
      if (!value) {
        console.error(
          'Missing directory path after --rendered-site. Pass the built baseline directory.',
        );
        return 2;
      }
      renderedSite = value;
    } else if (arg === '--commit') {
      const value = args[++i];
      if (!value) {
        console.error('Missing commit hash after --commit. Pass a Git commit hash.');
        return 2;
      }
      commit = value;
    } else {
      console.error(`Unknown option "${arg}". Run with --help to list valid options.`);
      return 2;
    }
  }

  if (init) {
    const outPath = resolve(REPO_ROOT, outArg);
    if (!force) {
      try {
        await Deno.stat(outPath);
        console.error(
          `${outArg}:1 File already exists and may contain approved group mappings. ` +
            'Pass --force to overwrite it, or write to a temporary path with --out.',
        );
        return 1;
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
    }
    const inventory = await readBaselineInventory(REPO_ROOT, commit);
    const rows = buildInitialCoverageRows(inventory.sources);
    await Deno.writeTextFile(outPath, JSON.stringify(rows, null, 2) + '\n');
    const [sourcesSha256, sourceGroupSha256] = await Promise.all([
      computeSourcesSha256(inventory.sources),
      computeSourceGroupSha256(rows),
    ]);
    printInitReport({
      json,
      file: relative(REPO_ROOT, outPath).replaceAll('\\', '/'),
      outArg,
      inventory,
      rows: rows.length,
      sourcesSha256,
      sourceGroupSha256,
    });
    return 0;
  }

  const filePath = resolve(REPO_ROOT, fileArg);
  const relFile = relative(REPO_ROOT, filePath).replaceAll('\\', '/');
  let rawJson: string;
  try {
    rawJson = await Deno.readTextFile(filePath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      console.error(
        `${relFile}:1 File not found. Restore ${relFile} from Git or initialize a new file with --init.`,
      );
      return 1;
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`${relFile}:1 Invalid JSON: ${reason}. Correct the syntax and run again.`);
    return 1;
  }

  if (!Array.isArray(parsed)) {
    console.error(
      `${relFile}:1 Expected a JSON array of coverage rows. Restore the array structure.`,
    );
    return 1;
  }

  const knownTargets = await readKnownTargets(REPO_ROOT);
  const baselineSources = verifyGit
    ? (await readBaselineInventory(REPO_ROOT, commit)).sources
    : undefined;
  const baselineManifest: CoverageBaselineManifest = await readBaselineCoverageManifest(REPO_ROOT);

  const result = await validateCoverageRows({
    rows: parsed,
    rawJson,
    file: relFile,
    knownTargets,
    baselineSources,
    baselineManifest,
    group,
    commit,
  });

  const extraProblems: CoverageProblem[] = renderedSite
    ? await verifyRenderedAnchors(
      parsed as CoverageRow[],
      resolve(REPO_ROOT, renderedSite),
      relFile,
      rawJson,
    )
    : [];

  const allProblems = [...result.problems, ...extraProblems];
  const finalResult: CoverageValidationResult = {
    ...result,
    ok: allProblems.length === 0,
    problems: allProblems,
  };

  printValidationReport({ result: finalResult, commit, group, verifyGit, json });
  return finalResult.ok ? 0 : 1;
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}
