/** R9 uses source positions from the site parser and the prose exclusions of R4. */
import { readFrontMatter } from '../../../../apps/docs/content/front-matter.ts';
import { textOf } from '../../../../apps/docs/content/page.ts';
import { Problems } from '../../../../apps/docs/content/problems.ts';
import { isTerminal, pageNodes } from '../page-source.ts';
import { countNodeWords } from './r4-size.ts';
import {
  type GradeFinding,
  type GradeRuleResult,
  type PageOptions,
  type PageType,
  verdict,
} from './types.ts';

const required: Record<PageType, string[]> = {
  guide: ['result', 'steps', 'check', 'errors', 'limits'],
  tutorial: ['goal', 'steps', 'check', 'errors', 'files created'],
  start: ['command', 'expected output', 'errors'],
  overview: ['definition', 'when to use it', 'smallest example', 'guides'],
  concept: ['answer', 'diagram', 'consequences'],
  decision: ['reasons to choose something else', 'method'],
  utility: ['table or list of steps'],
  home: ['command', 'feature in code', 'included parts', 'limits', 'next pages'],
  reference: ['signature', 'parameters', 'errors', 'related guides'],
  command: ['usage', 'options', 'errors', 'related guides'],
};

// Headings can include the object of a step ("Check the retries"). The home page uses
// "Before you choose NetScript" and "Start here" for its last two sections.
const headings: Record<string, RegExp> = {
  check: /^(?:check|verify|test)\b/i,
  errors: /^(?:errors?|recovery|troubleshooting|failure behaviour)\b/i,
  limits: /^(?:limits?|limitations|before you choose)\b/i,
  'files created': /^(?:files (?:created|you created)|created files)\b/i,
  'when to use it': /^when to use\b/i,
  'smallest example': /^(?:smallest|minimal) example\b/i,
  'feature in code': /^(?:a |one )?feature in\b/i,
  'included parts': /^(?:included|what.s included)\b/i,
  'next pages': /^(?:next|start here)\b/i,
  'related guides': /^related (?:guides|pages)\b/i,
  'reasons to choose something else':
    /^(?:reasons to choose something else|when to choose|alternatives)\b/i,
  method: /^method(?:ology)?\b/i,
};

export function checkR9Sections({ file, source, key }: PageOptions): GradeRuleResult {
  const problems = new Problems();
  const matter = readFrontMatter(source, file, problems);
  if (!matter) return verdict('R9', 'Sections', [...problems.all()], '');
  const { type } = matter;
  const structure = type === 'start' && key.split('/').at(-1) === 'project-structure';
  const sections = structure ? ['diagram'] : required[type];
  const needsCode = !structure && !['concept', 'decision', 'utility'].includes(type);
  const findings: GradeFinding[] = [];
  const fail = (line: number, message: string) => findings.push({ file, line, message });
  const seen = new Map<string, number[]>();
  function mark(name: string, line: number) {
    const lines = seen.get(name) ?? [];
    if (lines.at(-1) !== line) lines.push(line);
    seen.set(name, lines);
  }
  let opening = true, words = 0, intro = 0, firstCode = 0;
  let anchor: number | undefined;
  let proseSinceAnchor = 0;
  let diagramRole = false;
  let inFeatureSection = false;
  for (const item of pageNodes(source, true)) {
    const { node, line, notes, role } = item;
    if (node.type === 'html') {
      if (notes.role) {
        diagramRole = ['figure', 'tree'].includes(role);
        if (diagramRole) mark('diagram', line);
        if (role === 'step') {
          opening = false;
          anchor = words;
          proseSinceAnchor = 0;
          mark('steps', line);
        }
        if (role === 'result') {
          mark('expected output', line);
          anchor = words;
          proseSinceAnchor = 0;
        }
        if (role === 'next') {
          for (const name of ['guides', 'related guides', 'next pages']) mark(name, line);
        }
        if (role === 'recovery') {
          mark('errors', line);
          if (anchor === undefined) {
            fail(line, 'Recovery needs a preceding step, code block, result or check.');
          } else if (proseSinceAnchor > 60) {
            fail(
              line,
              `Recovery follows its check by ${proseSinceAnchor} words. The limit is 60.`,
            );
          }
        }
      }
      continue;
    }
    if (node.type === 'heading') {
      if (node.depth === 2) {
        opening = false;
        inFeatureSection = false;
      }
      if (node.depth > 1) {
        const title = textOf(node.children).trim().replace(/^(?:step )?\d+[.): -]+\s*/i, '');
        if (node.depth === 2 && type === 'home' && headings['feature in code']!.test(title)) {
          inFeatureSection = true;
        }
        for (const name of sections) {
          if (
            name === 'diagram' || name === 'table or list of steps' ||
            name === 'feature in code' || (type === 'guide' && name === 'steps')
          ) continue;
          if ((headings[name] ?? new RegExp(`^${name}\\b`, 'i')).test(title)) mark(name, line);
        }
        if (headings.check!.test(title)) {
          anchor = words;
          proseSinceAnchor = 0;
        }
      }
      continue;
    }
    if (node.type === 'code') {
      if (node.lang === 'mermaid') {
        if (!diagramRole) mark('diagram', line);
        continue;
      }
      if (role !== 'result' && !firstCode) {
        firstCode = line;
        if (needsCode && words > 150) {
          fail(line, `First code follows ${words} words. The limit is 150.`);
        }
      }
      if (isTerminal(item)) {
        mark('command', line);
        mark('usage', line);
      }
      if (notes.file === 'Signature') mark('signature', line);
      if (role !== 'result') {
        mark('smallest example', line);
        if (
          type === 'home' && inFeatureSection &&
          ['ts', 'tsx', 'typescript'].includes(node.lang ?? '')
        ) {
          mark('feature in code', line);
        }
      }
      anchor = words;
      proseSinceAnchor = 0;
      continue;
    }
    if (node.type === 'table' || node.type === 'list') mark('table or list of steps', line);
    if (['title', 'meta', 'facts'].includes(role)) continue;
    const size = countNodeWords(node);
    words += size;
    if (role !== 'recovery') proseSinceAnchor += size;
    if (opening && ['lede', 'body'].includes(role) && size) {
      for (const name of ['goal', 'result', 'answer', 'definition']) mark(name, line);
      if (intro <= 60 && intro + size > 60) fail(line, 'Opening exceeds 60 prose words.');
      intro += size;
    }
  }
  if (needsCode && !firstCode) fail(1, 'Add a code block within the first 150 prose words.');
  if (sections.includes('diagram') && (seen.get('diagram')?.length ?? 0) > 1) {
    fail(seen.get('diagram')![1]!, 'Keep one diagram.');
  }
  // Use the first occurrence after the previous section. A step can have its own early
  // recovery, but a guide still needs errors after the check.
  let after = 0;
  for (const [i, name] of sections.entries()) {
    const lines = seen.get(name) ?? [];
    const line = lines.find((l) => l > after);
    if (line) {
      after = line;
      continue;
    }
    if (lines.length) fail(lines[0]!, `Move "${name}" after "${sections[i - 1]}".`);
    else {
      const next = sections.slice(i + 1).map((s) => seen.get(s)?.[0]).find((l) =>
        l !== undefined && l > after
      );
      const hint = type === 'guide' && name === 'steps'
        ? ' (mark step headings with <!-- role: step -->)'
        : '';
      fail(next ?? (after || 1), `Missing "${name}" section${hint} for ${type}.`);
    }
  }
  return verdict('R9', 'Sections', findings, `${sections.length} sections, ${intro} opening words`);
}
