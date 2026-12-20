/**
 * R6 Versions: verify built HTML/Markdown carries exact build metadata, no unresolved version
 * tokens, and no stray typed versions mismatched to their product's resolved build value.
 */
import { join } from 'jsr:@std/path@^1';
import { pageKey } from '../../../../apps/docs/content/links.ts';
import { Problems } from '../../../../apps/docs/content/problems.ts';
import { replaceTokens, type VersionTokens } from '../../../../apps/docs/content/tokens.ts';
import { copiedText } from '../copy-policy.ts';
import type { GradeFinding, GradeRuleResult } from './types.ts';

export interface R6Options {
  readonly file: string;
  readonly source: string;
  readonly contentDir: string;
  readonly repoRoot: string;
  readonly tokens: VersionTokens;
  /** Optional `.NET` channel version (e.g. `10.0`) from `.github/toolchain.env`. */
  readonly dotnetVersion?: string;
  /** Built HTML / `index.md` output directory (e.g. `apps/docs/dist`). */
  readonly builtDir?: string;
  /** True when the caller explicitly passed `--built-dir <dir>`. */
  readonly explicitBuiltDir?: boolean;
}

const blank = (s: string) => s.replace(/[^\n]/g, ' ');

/** Mask HTML elements marked as receipt, release-notes, or `since`, keeping newlines intact. */
function maskExemptHtml(html: string): string {
  return html
    .replace(/<meta\b[^>]*name=["']netscript-version["'][^>]*>/gi, blank)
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

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

function lineNumberAt(starts: readonly number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (starts[mid]! <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

interface ProductVersionRule {
  readonly product: string;
  readonly pattern: RegExp;
  readonly allowed: ReadonlySet<string>;
  readonly tokenHint: string;
}

function buildProductRules(tokens: VersionTokens, dotnetVersion?: string): ProductVersionRule[] {
  const netscriptAllowed = new Set([tokens.version, tokens['version.stable']]);
  const denoAllowed = new Set([tokens['version.deno']]);
  const aspireAllowed = new Set([tokens['version.aspire']]);
  const dotnetAllowed = new Set(dotnetVersion ? [dotnetVersion] : []);

  return [
    {
      product: 'NetScript',
      pattern: /\bNetScript\s+(v?\d+\.\d+(?:\.\d+)?(?:-[a-z]+\.\d+)?)\b/gu,
      allowed: netscriptAllowed,
      tokenHint: '{{version}} or {{version.stable}}',
    },
    {
      product: '@netscript package',
      pattern: /@netscript\/[\w-]{1,40}@([~^]?\d[\w.-]*)/gu,
      allowed: netscriptAllowed,
      tokenHint: '{{version}} or {{version.stable}}',
    },
    {
      product: 'NetScript',
      pattern: /(?<![\w.-])(v?0\.[01]\.\d+(?:-[a-z]+\.\d+)?)(?![\w-]|\.\d)/gu,
      allowed: netscriptAllowed,
      tokenHint: '{{version}} or {{version.stable}}',
    },
    {
      product: 'Deno',
      pattern: /\bDeno\s+(v?\d+\.\d+(?:\.\d+)?)\b/gu,
      allowed: denoAllowed,
      tokenHint: '{{version.deno}}',
    },
    {
      product: 'Aspire',
      pattern: /\bAspire(?: CLI| SDK)?\s+(v?\d+\.\d+(?:\.\d+)?)\b/gu,
      allowed: aspireAllowed,
      tokenHint: '{{version.aspire}}',
    },
    {
      product: '.NET',
      pattern: /(?<!\w)\.NET(?: SDK)?\s+(v?\d+\.\d+(?:\.\d+)?)\b/gu,
      allowed: dotnetAllowed,
      tokenHint: 'the pinned .NET SDK version or a reasoned copy-ok comment',
    },
  ];
}

function stripVersionPrefix(raw: string): string {
  return raw.replace(/^[~^]/, '').replace(/^v/, '');
}

/** Check HTML `<meta name="netscript-version" content="...">` matches `tokens.version`. */
function checkBuiltMetaVersion(
  html: string,
  fileLabel: string,
  expectedVersion: string,
): GradeFinding[] {
  const normalized = html.replaceAll('\r\n', '\n');
  const starts = lineStartsOf(normalized);
  const metaRe = /<meta\b[^>]*name=["']netscript-version["'][^>]*>/gi;
  const match = metaRe.exec(normalized);
  if (!match) {
    return [{
      file: fileLabel,
      line: 1,
      message:
        `Built HTML is missing <meta name="netscript-version" content="${expectedVersion}">. ` +
        'Ensure the docs build emits the netscript-version meta tag.',
    }];
  }
  const contentMatch = /\bcontent=["']([^"']*)["']/i.exec(match[0]);
  const actual = contentMatch?.[1]?.trim() ?? '';
  if (actual !== expectedVersion) {
    return [{
      file: fileLabel,
      line: lineNumberAt(starts, match.index),
      message:
        `<meta name="netscript-version"> has value "${actual}", expected "${expectedVersion}". ` +
        'Rebuild the docs with the current release version.',
    }];
  }
  return [];
}

/** Check built output for unresolved `{{...}}` version or template tokens. */
function checkUnresolvedTokens(text: string, fileLabel: string, isHtml: boolean): GradeFinding[] {
  const normalized = text.replaceAll('\r\n', '\n');
  const prepared = isHtml ? maskExemptHtml(normalized) : normalized;
  const starts = lineStartsOf(prepared);
  const findings: GradeFinding[] = [];
  const tokenRe = /\{\{(\s*version[\w.-]*\s*|[\w.-]+)\}\}/g;
  for (const match of prepared.matchAll(tokenRe)) {
    const line = lineNumberAt(starts, match.index ?? 0);
    findings.push({
      file: fileLabel,
      line,
      message: `Unresolved template token "${
        match[0]
      }" found in built output. Replace it with a supported token ({{version}}, {{version.stable}}, {{version.deno}}, {{version.aspire}}) or add spaces in code samples.`,
    });
  }
  return findings;
}

function scanTextForProductVersions(
  text: string,
  fileLabel: string,
  rules: readonly ProductVersionRule[],
  isHtml: boolean,
): GradeFinding[] {
  const normalized = text.replaceAll('\r\n', '\n');
  const allowedLines = versionCopyOkLines(normalized);
  // Mask `<!-- ... -->` comments and exempt blocks, plus front matter on Markdown.
  const prepared = isHtml
    ? maskExemptHtml(normalized).replace(/<!--[\s\S]*?-->/g, blank)
    : copiedText(normalized);
  const starts = lineStartsOf(prepared);
  const findings: GradeFinding[] = [];
  const seen = new Set<string>();

  for (const rule of rules) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of prepared.matchAll(pattern)) {
      const at = match.index ?? 0;
      const line = lineNumberAt(starts, at);
      if (allowedLines.has(line)) continue;
      const captured = match[1] ?? match[0];
      const normalizedVal = stripVersionPrefix(captured);
      if (rule.allowed.has(captured) || rule.allowed.has(normalizedVal)) continue;

      const dedupKey = `${line}:${captured}:${rule.product}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const expected = rule.allowed.size > 0 ? [...rule.allowed].join(', ') : 'none pinned';
      findings.push({
        file: fileLabel,
        line,
        message:
          `${rule.product} version "${captured}" does not match its resolved build value (${expected}). ` +
          `Use ${rule.tokenHint} or mark a justified example with data-version-source / copy-ok: version <reason>.`,
      });
    }
  }
  return findings;
}

/** Grade one page (and its built HTML and `index.md`) against R6 (Versions). */
export async function checkR6Versions(options: R6Options): Promise<GradeRuleResult> {
  const {
    file,
    source,
    contentDir,
    repoRoot,
    tokens,
    dotnetVersion,
    builtDir,
    explicitBuiltDir = false,
  } = options;
  const rules = buildProductRules(tokens, dotnetVersion);
  const findings: GradeFinding[] = [];
  const checkedTargets: string[] = [];

  // Always check the token-resolved Markdown source.
  const tokenProblems = new Problems();
  const resolvedMarkdown = replaceTokens(
    source.replaceAll('\r\n', '\n'),
    tokens,
    file,
    tokenProblems,
  );
  checkedTargets.push(file);
  findings.push(...scanTextForProductVersions(resolvedMarkdown, file, rules, false));

  // Locate built HTML and built `index.md` for this page.
  const key = file.startsWith(`${contentDir}/`)
    ? pageKey(file.slice(contentDir.length + 1))
    : pageKey(file);

  let builtHtmlFound = false;
  let builtTargetsChecked = 0;

  if (builtDir) {
    const htmlPath = join(builtDir, key, 'index.html');
    const mdPath = join(builtDir, key, 'index.md');
    const candidates: Array<{ path: string; isHtml: boolean }> = [
      { path: htmlPath, isHtml: true },
      { path: mdPath, isHtml: false },
    ];
    for (const candidate of candidates) {
      try {
        const text = await Deno.readTextFile(candidate.path);
        const rel = candidate.path.startsWith(`${repoRoot}/`)
          ? candidate.path.slice(repoRoot.length + 1)
          : candidate.path;
        checkedTargets.push(rel);
        builtTargetsChecked++;
        if (candidate.isHtml) {
          builtHtmlFound = true;
          findings.push(...checkBuiltMetaVersion(text, rel, tokens.version));
        }
        findings.push(...checkUnresolvedTokens(text, rel, candidate.isHtml));
        findings.push(...scanTextForProductVersions(text, rel, rules, candidate.isHtml));
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
    }
  }

  if (findings.length > 0) {
    return {
      rule: 'R6',
      name: 'Versions',
      status: 'FAIL',
      summary: `${findings.length} version error${
        findings.length === 1 ? '' : 's'
      } across ${checkedTargets.length} target${checkedTargets.length === 1 ? '' : 's'}`,
      findings,
    };
  }

  if (!builtHtmlFound) {
    const expectedPath = builtDir ? join(builtDir, key, 'index.html') : 'apps/docs/dist';
    const reason = explicitBuiltDir
      ? `Built HTML not found at "${expectedPath}". Build the docs site or fix --built-dir.`
      : `Built HTML not found (${expectedPath}). Build apps/docs before grading, or pass --source-only for local preview.`;
    return {
      rule: 'R6',
      name: 'Versions',
      status: 'SOURCE ONLY',
      summary: `source checked only (${
        builtTargetsChecked > 0 ? `${builtTargetsChecked} partial built file` : 'no built HTML'
      })`,
      findings: [{ file, line: 1, message: reason }],
    };
  }

  return {
    rule: 'R6',
    name: 'Versions',
    status: 'PASS',
    summary: `all versions match resolved build values (${checkedTargets.length} targets checked)`,
    findings: [],
  };
}
