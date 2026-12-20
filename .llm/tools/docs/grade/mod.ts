/**
 * Grade a documentation page against Group 0 rules R1, R2, R3, R4, and R6 in order.
 *
 * Usage:
 *   deno task docs:grade <page> [--built-dir <dir>] [--json]
 *   deno task docs:grade --help
 *
 * Exit codes: 0 = passed (including R4 100%-125% warning); 1 = one or more rules failed; 2 = wrong usage.
 */
import { fromFileUrl, join, relative, resolve } from 'jsr:@std/path@^1';
import { readToolVersions, type VersionTokens } from '../../../../apps/docs/content/tokens.ts';
import { parseDocsChannel } from '../../../../tools/docs-site/channels.ts';
import { readDocsVersions } from '../../../../tools/docs-site/resolve-versions.ts';
import { checkR1Code } from './r1-code.ts';
import { checkR2Links } from './r2-links.ts';
import { checkR3Wording } from './r3-wording.ts';
import { checkR4Size } from './r4-size.ts';
import { checkR6Versions } from './r6-versions.ts';
import type { GradeReport, GradeRuleResult } from './types.ts';

export interface GradeOptions {
  readonly repoRoot?: string;
  readonly contentDir?: string;
  readonly builtDir?: string;
  readonly tokens?: VersionTokens;
}

const DEFAULT_REPO_ROOT = resolve(fromFileUrl(new URL('../../../..', import.meta.url)));
const DEFAULT_CONTENT_DIR = 'docs/content';

/** Resolve the build version tokens from `DOCS_VERSIONS_FILE` or workspace defaults. */
export async function resolveGradeTokens(repoRoot: string): Promise<VersionTokens> {
  const cliPkg = JSON.parse(
    await Deno.readTextFile(join(repoRoot, 'packages/cli/deno.json')),
  ) as { version: string };
  const toolchain = await Deno.readTextFile(join(repoRoot, '.github/toolchain.env'));
  const versionsFile = Deno.env.get('DOCS_VERSIONS_FILE');
  const versions = versionsFile ? readDocsVersions(versionsFile) : undefined;
  const channel = parseDocsChannel(Deno.env.get('DOCS_CHANNEL') || 'next');
  return {
    version: versions?.[channel] ?? cliPkg.version,
    'version.stable': versions?.stable ?? cliPkg.version,
    ...readToolVersions(toolchain),
  };
}

/** Run rules R1, R2, R3, R4, and R6 in order on one Markdown page. */
export async function gradePage(
  pagePath: string,
  options: GradeOptions = {},
): Promise<GradeReport> {
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const contentDir = options.contentDir ?? DEFAULT_CONTENT_DIR;
  const absPage = resolve(repoRoot, pagePath);
  const relFile = relative(repoRoot, absPage).replaceAll('\\', '/');
  const source = (await Deno.readTextFile(absPage)).replaceAll('\r\n', '\n');
  const tokens = options.tokens ?? await resolveGradeTokens(repoRoot);

  let builtDir = options.builtDir ? resolve(repoRoot, options.builtDir) : undefined;
  if (!builtDir) {
    const defaultDist = join(repoRoot, 'apps/docs/dist');
    try {
      if ((await Deno.stat(defaultDist)).isDirectory) builtDir = defaultDist;
    } catch {
      builtDir = undefined;
    }
  }

  const r1 = await checkR1Code({ file: relFile, source, repoRoot });
  const r2 = await checkR2Links({ file: relFile, source, contentDir, repoRoot });
  const r3 = checkR3Wording({ file: relFile, source });
  const r4 = checkR4Size({ file: relFile, source, tokens });
  const r6 = await checkR6Versions({
    file: relFile,
    source,
    contentDir,
    repoRoot,
    tokens,
    builtDir,
  });

  const rules: readonly GradeRuleResult[] = [r1, r2, r3, r4, r6];
  const ok = rules.every((rule) => rule.status !== 'FAIL');
  return {
    schemaVersion: 1,
    file: relFile,
    ok,
    rules,
  };
}

function formatRuleLine(result: GradeRuleResult): string {
  const detail = result.findings.length > 0
    ? ` (${result.findings.map((f) => `${f.file}:${f.line} ${f.message}`).join('; ')})`
    : '';
  return `${result.rule} ${result.name.padEnd(8)} ${
    result.status.padEnd(4)
  } ${result.summary}${detail}`;
}

function printHelp(): void {
  console.log(
    [
      'Grade one documentation page against rules R1 (Code), R2 (Links), R3 (Wording), R4 (Size), and R6 (Versions).',
      '',
      'Usage:',
      '  deno task docs:grade <page> [--built-dir <dir>] [--json]',
      '',
      'Options:',
      '  --built-dir <dir>  Built HTML/Markdown output directory for R6 (default: apps/docs/dist if present)',
      '  --json             Print the full grading report as JSON',
      '  --help, -h         Print this help',
    ].join('\n'),
  );
}

async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  let pageArg: string | undefined;
  let builtDir: string | undefined;
  let json = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--json') {
      json = true;
    } else if (arg === '--built-dir') {
      builtDir = args[++i];
      if (!builtDir || builtDir.startsWith('--')) {
        console.error('Missing directory path after --built-dir. Pass a built output folder.');
        return 2;
      }
    } else if (arg.startsWith('--')) {
      console.error(`Unknown option "${arg}". Run with --help to list valid options.`);
      return 2;
    } else if (!pageArg) {
      pageArg = arg;
    } else {
      console.error(
        `Unexpected argument "${arg}". Pass one page path, for example docs/content/guides/ui/change-the-theme.md.`,
      );
      return 2;
    }
  }

  if (!pageArg) {
    console.error(
      'Missing page path. Run "deno task docs:grade docs/content/guides/ui/change-the-theme.md".',
    );
    return 2;
  }

  try {
    const report = await gradePage(pageArg, { builtDir });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const rule of report.rules) {
        console.log(formatRuleLine(rule));
      }
    }
    return report.ok ? 0 : 1;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      console.error(`${pageArg}:1 File not found. Check the path and run docs:grade again.`);
      return 1;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}
