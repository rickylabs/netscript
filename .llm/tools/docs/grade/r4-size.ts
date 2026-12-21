/**
 * R4 Size: validate Pass 1 tokens and front matter using `apps/docs/content/`, then count prose
 * words from the built article HTML (or parsed Markdown AST in source-only preview) against
 * RFC 0026 word limits.
 */
import type { Nodes } from 'npm:@types/mdast@^4.0.4';
import { join } from 'jsr:@std/path@^1';
import { readFrontMatter } from '../../../../apps/docs/content/front-matter.ts';
import { pageKey } from '../../../../apps/docs/content/links.ts';
import { parseBody } from '../../../../apps/docs/content/page.ts';
import { Problems } from '../../../../apps/docs/content/problems.ts';
import { replaceTokens, type VersionTokens } from '../../../../apps/docs/content/tokens.ts';
import {
  type GradeFinding,
  type GradeRuleResult,
  type PageType,
  WORD_LIMIT_CEILING_FACTOR,
  WORD_LIMITS,
} from './types.ts';

export interface R4Options {
  readonly file: string;
  readonly source: string;
  readonly tokens: VersionTokens;
  readonly contentDir?: string;
  readonly builtDir?: string;
  /** True only for generated reference pages, which are checked on their own path. */
  readonly generatedReference?: boolean;
}

const WORD_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

function countWordsInText(text: string): number {
  return (text.match(WORD_RE) ?? []).length;
}

/**
 * Count prose words of a Markdown document using the shared `apps/docs/content/page.ts` AST,
 * excluding front matter, fenced/inline code, tables, raw HTML comments, and diagrams/images.
 */
export function countProseWords(markdown: string): number {
  return countNodeWords(parseBody(markdown));
}

/** Count one subtree with the same exclusions as a whole page. */
export function countNodeWords(root: Nodes): number {
  let total = 0;

  function walk(node: Nodes): void {
    if (
      node.type === 'code' ||
      node.type === 'inlineCode' ||
      node.type === 'table' ||
      node.type === 'html' ||
      node.type === 'image' ||
      node.type === 'imageReference'
    ) {
      return;
    }
    if (node.type === 'text') {
      total += countWordsInText(node.value);
      return;
    }
    if ('children' in node) {
      for (const child of node.children) walk(child);
    }
  }

  walk(root);
  return total;
}

/**
 * Count prose words in a built HTML page, reading `<article>` (or `<main>` / `<body>`) and
 * excluding code blocks, inline code, tables, diagrams (`<svg>`), navigation, scripts/styles and
 * type cards (`<template>`).
 */
export function countBuiltArticleWords(html: string): number {
  const articleMatch = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html) ??
    /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html) ??
    /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const scope = articleMatch ? articleMatch[1]! : html;

  const stripped = scope
    .replace(/<!--[\s\S]*?-->/g, ' ')
    // Charts draw their marks and axis labels in HTML. Keep the caption as prose.
    .replace(
      /<figure\b[^>]*\bdata-scope="plot"[^>]*>([\s\S]*?)<\/figure>/gi,
      (_, plot: string) => /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(plot)?.[1] ?? ' ',
    )
    .replace(/<(script|style|template|pre|code|table|svg|nav)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

  return countWordsInText(stripped);
}

/** Grade one Markdown page against R4 (Size: front matter, tokens, and RFC 0026 word limit). */
export async function checkR4Size(options: R4Options): Promise<GradeRuleResult> {
  const {
    file,
    source,
    tokens,
    contentDir = 'docs/content',
    builtDir,
    generatedReference = false,
  } = options;
  const findings: GradeFinding[] = [];
  const normalized = source.replaceAll('\r\n', '\n');

  // Pass 1a: replace version tokens with the shared token pass.
  const tokenProblems = new Problems();
  const resolvedSource = replaceTokens(normalized, tokens, file, tokenProblems);
  for (const problem of tokenProblems.all()) {
    findings.push({ file: problem.file, line: problem.line, message: problem.message });
  }

  // Pass 1b: validate front matter with the shared `readFrontMatter` for authored pages.
  let pageType: PageType | undefined;
  if (generatedReference) {
    pageType = 'reference';
  } else {
    const fmProblems = new Problems();
    const frontMatter = readFrontMatter(resolvedSource, file, fmProblems);
    for (const problem of fmProblems.all()) {
      findings.push({ file: problem.file, line: problem.line, message: problem.message });
    }
    if (frontMatter) pageType = frontMatter.type;
  }

  // Prefer built article HTML when present; otherwise count from the shared Markdown AST.
  let words: number;
  let sourceKind = 'source preview';
  if (builtDir) {
    const key = file.startsWith(`${contentDir}/`)
      ? pageKey(file.slice(contentDir.length + 1))
      : pageKey(file);
    const builtHtmlPath = join(builtDir, key, 'index.html');
    try {
      const html = await Deno.readTextFile(builtHtmlPath);
      words = countBuiltArticleWords(html);
      sourceKind = 'built article';
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      words = countProseWords(resolvedSource);
    }
  } else {
    words = countProseWords(resolvedSource);
  }

  if (findings.length > 0 || !pageType) {
    return {
      rule: 'R4',
      name: 'Size',
      status: 'FAIL',
      summary: `${findings.length} front-matter or token error${
        findings.length === 1 ? '' : 's'
      } (${words} prose words, ${sourceKind})`,
      findings,
    };
  }

  const limit = WORD_LIMITS[pageType];
  const ceiling = Math.floor(limit * WORD_LIMIT_CEILING_FACTOR);

  if (words > ceiling) {
    return {
      rule: 'R4',
      name: 'Size',
      status: 'FAIL',
      summary:
        `${words}/${limit} words for "${pageType}" (${sourceKind}, exceeds 125% ceiling of ${ceiling})`,
      findings: [{
        file,
        line: 1,
        message:
          `The "${pageType}" page has ${words} prose words, above the 125% ceiling of ${ceiling} (target limit ${limit}). Cut ${
            words - ceiling
          } or more prose words.`,
      }],
    };
  }

  if (words > limit) {
    return {
      rule: 'R4',
      name: 'Size',
      status: 'WARN',
      summary:
        `${words}/${limit} words for "${pageType}" (${sourceKind}, warning: over 100% limit, within 125% ceiling of ${ceiling})`,
      findings: [{
        file,
        line: 1,
        message:
          `The "${pageType}" page has ${words} prose words, above the ${limit}-word target but within the 125% ceiling of ${ceiling}. Consider trimming ${
            words - limit
          } words.`,
      }],
    };
  }

  return {
    rule: 'R4',
    name: 'Size',
    status: 'PASS',
    summary: `${words}/${limit} words for "${pageType}" (${sourceKind}), front matter valid`,
    findings: [],
  };
}
