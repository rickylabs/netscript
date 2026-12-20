/**
 * Grade one documentation page or every page in a migration group.
 *
 * Usage:
 *   deno task docs:grade [<page>] [--built-dir <dir>] [--source-only] [--group <n>] [--all-rules] [--write-lock] [--json]
 *   deno task docs:grade --help
 *
 * Exit codes:
 *   0 = passed (including R4 100%-125% warning, or R6 SOURCE ONLY when --source-only is passed)
 *   1 = one or more rules failed (or R6 is SOURCE ONLY without --source-only)
 *   2 = wrong usage
 */
import { fromFileUrl, join, relative, resolve } from 'jsr:@std/path@^1';
import { checkPageCode } from '../../../../apps/docs/tasks/code-check.ts';
import { readToolVersions, type VersionTokens } from '../../../../apps/docs/content/tokens.ts';
import { parseDocsChannel } from '../../../../tools/docs-site/channels.ts';
import { readDocsVersions } from '../../../../tools/docs-site/resolve-versions.ts';
import { checkR1Code } from './r1-code.ts';
import { checkR2Links } from './r2-links.ts';
import { checkR3Wording } from './r3-wording.ts';
import { checkR4Size } from './r4-size.ts';
import { checkR6Versions } from './r6-versions.ts';
import { groupForPage, readPlan } from '../group-plan.ts';
import { receiptKey } from '../page-source.ts';
import { checkR7Run } from './r7-run.ts';
import { checkR8Names } from './r8-names.ts';
import { checkR9Sections } from './r9-sections.ts';
import { checkR10Example } from './r10-example.ts';
import type { GradeReport, GradeRuleResult } from './types.ts';

export interface GradeOptions {
  readonly group?: number;
  readonly allRules?: boolean;
  readonly writeLock?: boolean;
  readonly repoRoot?: string;
  readonly contentDir?: string;
  readonly builtDir?: string;
  readonly sourceOnly?: boolean;
  readonly generatedReference?: boolean;
  readonly tokens?: VersionTokens;
  readonly dotnetVersion?: string;
}

const DEFAULT_REPO_ROOT = resolve(fromFileUrl(new URL('../../../..', import.meta.url)));
const DEFAULT_CONTENT_DIR = 'docs/content';

/** Resolve the build version tokens and optional .NET channel from workspace config. */
export async function resolveGradeTokens(
  repoRoot: string,
): Promise<{ tokens: VersionTokens; dotnetVersion?: string }> {
  const cliPkg = JSON.parse(
    await Deno.readTextFile(join(repoRoot, 'packages/cli/deno.json')),
  ) as { version: string };
  const toolchain = await Deno.readTextFile(join(repoRoot, '.github/toolchain.env'));
  const versionsFile = Deno.env.get('DOCS_VERSIONS_FILE');
  const versions = versionsFile ? readDocsVersions(versionsFile) : undefined;
  const channel = parseDocsChannel(Deno.env.get('DOCS_CHANNEL') || 'next');
  const dotnetMatch = /^NETSCRIPT_DOTNET_CHANNEL=(\S+)$/m.exec(toolchain);
  return {
    tokens: {
      version: versions?.[channel] ?? cliPkg.version,
      'version.stable': versions?.stable ?? cliPkg.version,
      ...readToolVersions(toolchain),
    },
    dotnetVersion: dotnetMatch?.[1],
  };
}

/** Group 0 keeps its original five rules. A lock update also checks R8. */
export async function gradePage(
  pagePath: string,
  options: GradeOptions = {},
): Promise<GradeReport> {
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const contentDir = options.contentDir ?? DEFAULT_CONTENT_DIR;
  const absPage = resolve(repoRoot, pagePath);
  const relFile = relative(repoRoot, absPage).replaceAll('\\', '/');
  const source = (await Deno.readTextFile(absPage)).replaceAll('\r\n', '\n');
  const resolved = options.tokens
    ? { tokens: options.tokens, dotnetVersion: options.dotnetVersion }
    : await resolveGradeTokens(repoRoot);

  const explicitBuiltDir = options.builtDir !== undefined;
  let builtDir = options.builtDir ? resolve(repoRoot, options.builtDir) : undefined;
  if (!builtDir && !options.sourceOnly) {
    const defaultDist = join(repoRoot, 'apps/docs/dist');
    try {
      if ((await Deno.stat(defaultDist)).isDirectory) builtDir = defaultDist;
    } catch {
      builtDir = undefined;
    }
  }

  const isSitePage = repoRoot === DEFAULT_REPO_ROOT &&
    relFile.startsWith(`${DEFAULT_CONTENT_DIR}/`);
  const r1 = await checkR1Code({
    file: relFile,
    source,
    repoRoot,
    ...(isSitePage ? { checkPage: checkPageCode } : {}),
  });
  const r2 = await checkR2Links({ file: relFile, source, contentDir, repoRoot });
  const r3 = checkR3Wording({ file: relFile, source });
  const r4 = await checkR4Size({
    file: relFile,
    source,
    tokens: resolved.tokens,
    contentDir,
    builtDir,
    generatedReference: options.generatedReference,
  });
  const r6 = await checkR6Versions({
    file: relFile,
    source,
    contentDir,
    repoRoot,
    tokens: resolved.tokens,
    dotnetVersion: resolved.dotnetVersion,
    builtDir,
    explicitBuiltDir,
  });

  const rules: GradeRuleResult[] = [r1, r2, r3, r4, r6];
  const content = resolve(repoRoot, contentDir);
  const key = receiptKey(content, absPage);
  const page = { file: relFile, source, content, key, writeLock: options.writeLock };
  const full = options.allRules || (options.group ?? await groupForPage(content, key)) >= 1;
  if (full) rules.push(await checkR7Run(page));
  if (full || options.writeLock) rules.push(await checkR8Names(page));
  if (full) rules.push(checkR9Sections(page), await checkR10Example(page));
  const allowSourceOnly = options.sourceOnly === true && !explicitBuiltDir;
  const ok = rules.every((rule) =>
    rule.status === 'PASS' ||
    rule.status === 'WARN' ||
    (rule.status === 'SOURCE ONLY' && allowSourceOnly)
  );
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
    result.status.padEnd(11)
  } ${result.summary}${detail}`;
}

function printHelp(): void {
  console.log(
    [
      'Grade a page or group. Group 1 and later also require R7 through R10.',
      '',
      'Usage:',
      '  deno task docs:grade [<page>] [--built-dir <dir>] [--source-only] [--group <n>] [--all-rules] [--write-lock] [--json]',
      '',
      'Options:',
      '  --built-dir <dir>  Built HTML/Markdown output directory for R4 and R6 (default: apps/docs/dist if present)',
      '  --source-only      Allow R6 SOURCE ONLY verdict for local source preview without a built site',
      '  --group <n>        Grade every page in _groups/gNN.json or override a single page’s group',
      '  --all-rules        Include R7 through R10 for any page',
      '  --write-lock       Record current export signatures after checking names',
      '  --json             Print the full grading report as JSON',
      '  --help, -h         Print this help',
    ].join('\n'),
  );
}

export async function gradeMain(
  args: readonly string[],
  defaults: GradeOptions = {},
): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  let pageArg: string | undefined;
  let builtDir: string | undefined;
  let sourceOnly = false;
  let json = false;
  let group: number | undefined;
  let allRules = false, writeLock = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--json') {
      json = true;
    } else if (arg === '--all-rules') allRules = true;
    else if (arg === '--write-lock') writeLock = true;
    else if (arg === '--group') {
      const value = args[++i];
      if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        console.error('Pass an integer of 0 or more after --group.');
        return 2;
      }
      group = Number(value);
    } else if (arg === '--source-only') {
      sourceOnly = true;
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

  if (!pageArg && group === undefined) {
    console.error(
      'Missing page path. Run "deno task docs:grade docs/content/guides/ui/change-the-theme.md --source-only".',
    );
    return 2;
  }

  let currentFile = pageArg;
  try {
    const files: string[] = [];
    if (pageArg) files.push(pageArg);
    else if (group !== undefined) {
      const content = resolve(
        defaults.repoRoot ?? DEFAULT_REPO_ROOT,
        defaults.contentDir ?? DEFAULT_CONTENT_DIR,
      );
      currentFile = join(content, '_groups', `g${String(group).padStart(2, '0')}.json`);
      const plan = await readPlan(currentFile, group);
      for (const { key } of plan.pages) {
        const file = join(content, key + '.md');
        try {
          await Deno.stat(file);
          files.push(file);
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) throw error;
          files.push(join(content, key, 'index.md'));
        }
      }
    }
    const reports: GradeReport[] = [];
    for (const file of files) {
      currentFile = file;
      const report = await gradePage(file, {
        ...defaults,
        builtDir,
        sourceOnly,
        group,
        allRules,
        writeLock,
      });
      reports.push(report);
      if (!json) {
        if (!pageArg) console.log(report.file);
        for (const rule of report.rules) console.log(formatRuleLine(rule));
      }
    }
    if (json) console.log(JSON.stringify(pageArg ? reports[0] : reports, null, 2));
    return reports.every((report) => report.ok) ? 0 : 1;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      console.error(`${currentFile}:1 File not found. Check the path and run docs:grade again.`);
      return 1;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  Deno.exit(await gradeMain(Deno.args));
}
