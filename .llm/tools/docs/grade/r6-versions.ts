/** R6 Versions: verify built HTML/Markdown or resolved Markdown carries no stray typed versions. */
import { join } from 'jsr:@std/path@^1';
import { pageKey } from '../../../../apps/docs/content/links.ts';
import { Problems } from '../../../../apps/docs/content/problems.ts';
import { replaceTokens, type VersionTokens } from '../../../../apps/docs/content/tokens.ts';
import { copiedText, COPY_RULES } from '../copy-policy.ts';
import type { GradeFinding, GradeRuleResult } from './types.ts';

export interface R6Options {
  readonly file: string;
  readonly source: string;
  readonly contentDir: string;
  readonly repoRoot: string;
  readonly tokens: VersionTokens;
  /** Optional directory containing built HTML / `index.md` files (e.g. `apps/docs/dist`). */
  readonly builtDir?: string;
}

const VERSION_RULE = COPY_RULES.find((rule) => rule.id === 'version')!;

/** Mask HTML elements marked as receipt, release-notes, or `since`, keeping newlines for line numbers. */
function maskExemptVersionElements(html: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  return html
    // Built page version meta tag (`<meta name="netscript-version" content="...">`) is build data.
    .replace(/<meta\b[^>]*name=["']netscript-version["'][^>]*>/gi, blank)
    // Elements marked by the build as receipt, release notes, or since.
    .replace(
      /<([a-z][a-z0-9-]*)\b[^>]*\bdata-version-source=["'](?:receipt|release-notes|since)["'][^>]*>[\s\S]*?<\/\1>/gi,
      blank,
    );
}

function versionCopyOkLines(text: string): Set<number> {
  const allowed = new Set<number>();
  text.split('\n').forEach((line, index) => {
    if (/<!--\s*copy-ok:\s*version\s+(?!-->)\S.*?-->/.test(line)) {
      allowed.add(index + 1);
      allowed.add(index + 2);
    }
  });
  return allowed;
}

function scanTextForUnresolvedVersions(
  text: string,
  fileLabel: string,
  allowedValues: ReadonlySet<string>,
  isHtml: boolean,
): GradeFinding[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const allowedLines = versionCopyOkLines(normalized);
  const prepared = isHtml ? maskExemptVersionElements(normalized) : copiedText(normalized);
  const starts = [0];
  for (let i = 0; i < prepared.length; i++) if (prepared[i] === '\n') starts.push(i + 1);

  const findings: GradeFinding[] = [];
  const pattern = new RegExp(VERSION_RULE.pattern.source, VERSION_RULE.pattern.flags);
  let line = 1;
  for (const match of prepared.matchAll(pattern)) {
    const at = match.index ?? 0;
    while (line < starts.length && starts[line] <= at) line++;
    if (allowedLines.has(line)) continue;
    const rawValue = match[0].replace(/^v/, '').replace(/^[~^]/, '');
    if (allowedValues.has(match[0]) || allowedValues.has(rawValue)) continue;
    findings.push({
      file: fileLabel,
      line,
      message: `Found typed version "${match[0]}" that is not a resolved build value (${
        [...allowedValues].join(', ')
      }). Replace it with a version token ({{version}}, {{version.stable}}, {{version.deno}}, {{version.aspire}}) or mark it with data-version-source / copy-ok.`,
    });
  }
  return findings;
}

/** Grade one page (and its built HTML / `index.md` if present) against R6 (Versions). */
export async function checkR6Versions(options: R6Options): Promise<GradeRuleResult> {
  const { file, source, contentDir, repoRoot, tokens, builtDir } = options;
  const allowedValues = new Set<string>(Object.values(tokens));
  const findings: GradeFinding[] = [];
  const checkedTargets: string[] = [];

  // Always check the token-resolved Markdown source.
  const tokenProblems = new Problems();
  const resolvedMarkdown = replaceTokens(
    source.replace(/\r\n/g, '\n'),
    tokens,
    file,
    tokenProblems,
  );
  checkedTargets.push(file);
  findings.push(...scanTextForUnresolvedVersions(resolvedMarkdown, file, allowedValues, false));

  // If built output exists for this page, also scan the built HTML and `index.md` twin.
  if (builtDir) {
    const key = file.startsWith(`${contentDir}/`)
      ? pageKey(file.slice(contentDir.length + 1))
      : pageKey(file);
    const candidates: Array<{ path: string; isHtml: boolean }> = [
      { path: join(builtDir, key, 'index.html'), isHtml: true },
      { path: join(builtDir, key, 'index.md'), isHtml: false },
    ];
    for (const candidate of candidates) {
      try {
        const text = await Deno.readTextFile(candidate.path);
        const rel = candidate.path.startsWith(`${repoRoot}/`)
          ? candidate.path.slice(repoRoot.length + 1)
          : candidate.path;
        checkedTargets.push(rel);
        findings.push(...scanTextForUnresolvedVersions(text, rel, allowedValues, candidate.isHtml));
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
    }
  }

  return {
    rule: 'R6',
    name: 'Versions',
    status: findings.length > 0 ? 'FAIL' : 'PASS',
    summary: findings.length > 0
      ? `${findings.length} unmatched version string${
        findings.length === 1 ? '' : 's'
      } across ${checkedTargets.length} target${checkedTargets.length === 1 ? '' : 's'}`
      : `all versions match resolved build values (${checkedTargets.length} target${
        checkedTargets.length === 1 ? '' : 's'
      } checked)`,
    findings,
  };
}
