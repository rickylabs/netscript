/**
 * check-copy.ts - F-21, the public copy check.
 *
 * Enforces the rules of `docs/architecture/doctrine/12-public-writing.md` that a script can decide,
 * on the Markdown, Vento and HTML files that users read, and on the words that the docs app keeps in
 * TypeScript. Existing findings are recorded per file and rule in `copy-baseline.json`. A file fails when it has more than its baseline allows; a file
 * that is not listed allows none. The baseline only goes down.
 *
 * Usage:
 *   deno task docs:copy                       check everything against the baseline
 *   deno task docs:copy <file> ...            list every finding of these files, baseline ignored
 *   deno task docs:copy --write-baseline      lower the baseline to the current numbers
 *   deno task docs:copy --json                machine-readable output
 *   deno task docs:copy --init                write the first baseline; refused when one exists
 *
 * Exit codes: 0 = within the baseline; 1 = new findings; 2 = wrong usage.
 */
import { expandGlob } from 'jsr:@std/fs@^1/expand-glob';
import { fromFileUrl, relative, resolve } from 'jsr:@std/path@^1';
import {
  checkCopy,
  compare,
  type CopyBaseline,
  type CopyFinding,
  countByRule,
  rulesForPath,
  tighten,
} from './copy-policy.ts';
import { checkSource } from './copy-source.ts';

const ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));
const BASELINE = fromFileUrl(new URL('./copy-baseline.json', import.meta.url));

/** Where users read text that people write. */
export const COPY_GLOBS = [
  'README.md',
  'packages/*/README.md',
  'plugins/*/README.md',
  'apps/*/README.md',
  'tools/**/README.md',
  'resources/examples/*/README.md',
  'apps/docs/content/*.ts',
  'docs/content/**/*.md',
  'docs/presentation/**/*.{md,html}',
  'docs/site/**/*.{md,vto,html}',
] as const;
const SKIP = ['node_modules', '_site', '_plan', '.generated'].map((name) => `**/${name}`);

/** The findings of one file. TypeScript is read by its syntax, everything else as Markdown. */
const check = (file: string, source: string): CopyFinding[] =>
  (/\.tsx?$/.test(file) ? checkSource : checkCopy)(source, rulesForPath(file));

async function discover(): Promise<string[]> {
  const files = new Set<string>();
  for (const glob of COPY_GLOBS) {
    for await (
      const entry of expandGlob(glob, {
        root: ROOT,
        includeDirs: false,
        extended: true,
        exclude: SKIP,
      })
    ) {
      files.add(relative(ROOT, entry.path).replaceAll('\\', '/'));
    }
  }
  return [...files].sort();
}

async function main(args: string[]): Promise<number> {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const named = args.filter((a) => !a.startsWith('--'));
  const unknown = [...flags].filter((f) => !['--json', '--write-baseline', '--init'].includes(f));
  if (unknown.length) {
    console.error(`Unknown option: ${unknown.join(', ')}`);
    return 2;
  }
  const files = named.length
    ? named.map((f) => relative(ROOT, resolve(f)).replaceAll('\\', '/'))
    : await discover();
  const all: Record<string, CopyFinding[]> = {};
  for (const file of files) {
    const found = check(file, await Deno.readTextFile(resolve(ROOT, file)));
    if (found.length) all[file] = found;
  }
  const line = (file: string, f: CopyFinding) =>
    `${file}:${f.line}:${f.column}  ${f.rule} (${f.ref})  "${f.text}"  ${f.fix}`;

  if (named.length) {
    const total = Object.values(all).flat().length;
    if (flags.has('--json')) console.log(JSON.stringify({ files: files.length, findings: all }));
    else {
      for (const [file, found] of Object.entries(all)) {
        found.forEach((f) => console.log(line(file, f)));
      }
      console.log(`${files.length} files, ${total} findings.`);
    }
    return total ? 1 : 0;
  }

  const counts = Object.fromEntries(Object.entries(all).map(([f, v]) => [f, countByRule(v)]));
  if (flags.has('--init')) {
    // `createNew` keeps the ratchet: a second run would raise the numbers.
    try {
      await Deno.writeTextFile(BASELINE, JSON.stringify(counts, null, 2) + '\n', {
        createNew: true,
      });
    } catch (error) {
      if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
      console.error(`${BASELINE} exists. Use --write-baseline to lower it.`);
      return 2;
    }
    console.log(`Baseline written: ${Object.keys(counts).length} of ${files.length} files.`);
    return 0;
  }
  const baseline: CopyBaseline = JSON.parse(await Deno.readTextFile(BASELINE));
  if (flags.has('--write-baseline')) {
    await Deno.writeTextFile(BASELINE, JSON.stringify(tighten(baseline, counts), null, 2) + '\n');
  }
  const { over, slack } = compare(baseline, counts);
  const total = Object.values(all).flat().length;
  if (flags.has('--json')) {
    console.log(JSON.stringify({ files: files.length, findings: total, over, slack }));
  } else {
    for (const { file, rule, found, allowed } of over) {
      console.log(`\n${file}: ${found} findings for "${rule}", the baseline allows ${allowed}.`);
      all[file].filter((f) => f.rule === rule).forEach((f) => console.log('  ' + line(file, f)));
    }
    if (slack.length && !flags.has('--write-baseline')) {
      console.log(
        `${slack.length} baseline numbers can go down: deno task docs:copy --write-baseline`,
      );
    }
    const verdict = over.length ? 'FAIL' : 'PASS';
    console.log(
      `${verdict}: ${files.length} files, ${total} findings, ${over.length} numbers above the baseline.`,
    );
  }
  return over.length ? 1 : 0;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
