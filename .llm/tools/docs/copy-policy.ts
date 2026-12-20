/**
 * The rules of `docs/architecture/doctrine/12-public-writing.md` that a script can decide.
 *
 * Only rules with very few false positives are in here: a finding should be worth fixing without a
 * discussion. Everything that needs judgement (is the claim true, does the heading name its subject,
 * is the term the right one) stays with the author and the reviewer.
 *
 * This module is pure. `check-copy.ts` reads the files, applies the baseline and reports.
 */

/** One rule. `id` is what a baseline and an exception refer to. */
export interface CopyRule {
  readonly id: string;
  /** The doctrine rule it enforces. */
  readonly ref: string;
  readonly pattern: RegExp;
  /** What to do about a finding. */
  readonly fix: string;
  /** Headings are the only text that this rule reads. */
  readonly headings?: boolean;
  /** The rule also reads code, because readers copy it. */
  readonly code?: boolean;
}

export interface CopyFinding {
  readonly rule: string;
  readonly ref: string;
  readonly line: number;
  readonly column: number;
  readonly text: string;
  readonly fix: string;
}

/** Documentation is wrapped at 100 columns, so a space in a phrase is also one line break. */
const GAP = '(?:[ \\t]|\\n[ \\t]{0,8})';
const phrase = (source: string) => source.replaceAll(' ', GAP);
const words = (...list: string[]) =>
  new RegExp(`(?<![\\w-])(?:${list.map(phrase).join('|')})\\b`, 'giu');

export const COPY_RULES: readonly CopyRule[] = [
  {
    id: 'dash',
    ref: 'R-COPY-PLAIN',
    // An em dash, or an en dash with spaces. A range (1 – 3) and an empty table cell are fine.
    // The lookarounds are bounded: an open `\s*` is quadratic over long blanked code.
    pattern: /(?<![|][ \t]{0,3})(?:—|(?<!\d) – (?!\d))(?![ \t]{0,3}[|])/gu,
    fix: 'Use a period, a comma, a colon or a table.',
  },
  {
    id: 'middot',
    ref: 'R-COPY-PLAIN',
    pattern: /[·•]/gu,
    fix: 'Use a comma, a list or a table.',
  },
  {
    id: 'praise',
    ref: 'R-COPY-PLAIN',
    pattern: words(
      'seamless(?:ly)?',
      'effortless(?:ly)?',
      'powerful',
      'robust',
      'blazing(?:ly)?(?:[-\\s]fast)?',
      'lightning[-\\s]fast',
      'cutting[-\\s]edge',
      'state[-\\s]of[-\\s]the[-\\s]art',
      'world[-\\s]class',
      'best[-\\s]in[-\\s]class',
      'enterprise[-\\s]grade',
      'battle[-\\s]tested',
      'rock[-\\s]solid',
      'next[-\\s]gen(?:eration)?',
      'revolutionary',
      'game[-\\s]chang(?:er|ers|ing)',
      'delightful',
    ),
    fix: 'State the fact behind the praise, with a number or a named behaviour.',
  },
  {
    id: 'advertising',
    ref: 'R-COPY-PLAIN',
    pattern: words(
      // Not "unlock the account": authentication and locks use the verb literally.
      'unlock(?:s|ed|ing)? (?:new|full|(?:the|your) (?:full|true|real|power|potential|next))',
      'unleash(?:es|ed|ing)?',
      'empower(?:s|ed|ing)?',
      'supercharg(?:e|es|ed|ing)',
      // Not the noun: "high-leverage" is excluded by the hyphen, "the leverage" by the word before it.
      '(?<!\\b(?:the|of|more|much|no|some|any|little|real|with|our|your|their|its) )leverage',
      'leverag(?:es|ed|ing)',
      'delv(?:e|es|ed|ing)',
      'harness(?:es|ing)? the (?:power|full)',
      'take (?:it|your \\w+) to the next level',
    ),
    fix: 'Use the plain verb: use, run, add, read, start.',
  },
  {
    id: 'minimiser',
    ref: 'R-COPY-PLAIN',
    pattern: words('simply', 'easily', 'obviously', 'of course'),
    fix: 'Delete the word. The reader decides what is easy.',
  },
  {
    id: 'announcement',
    ref: 'R-COPY-PLAIN',
    pattern: words(
      "in this (?:guide|page|article|section|tutorial|post),? (?:we|you|you'll|we'll|I)",
      "let(?:'|’)s (?!encrypt)\\w+",
      'dive (?:in|into|deeper)',
      "it(?:'|’)s worth noting",
      'it is worth noting',
      '(?:it is )?important to note',
      "in today(?:'|’)s",
      'look no further',
      'say goodbye to',
      'gone are the days',
      // Not the condition "depends on whether you're offline".
      "whether you(?:'|’)re (?:a|an|new|just|building)",
      'when it comes to',
    ),
    fix: 'Start with the fact.',
  },
  {
    id: 'contrast',
    ref: 'R-COPY-PLAIN',
    // The forms that advertise. "Applies to every directory, not only the top level" is a fact.
    pattern: new RegExp(
      [
        "\\b(?:(?:is|are|was|it(?:'|’)s) not|(?:is|are|was)n(?:'|’)t) (?:just|merely|only)\\b",
        '\\bnot (?:just|merely) (?:a|an|another)\\b',
        '\\bmore than just\\b',
        "\\b(?:is not|isn(?:'|’)t) (?:a|an|the|about)\\b[^.;:!?]{1,60}[.;,] " +
        "(?:it(?:'|’)s|it is) (?:a|an|the|about|your)\\b",
      ].map(phrase).join('|'),
      'giu',
    ),
    fix: 'State what is true, without the half that is not.',
  },
  {
    id: 'exclamation',
    ref: 'R-COPY-PLAIN',
    pattern: /(?<=\p{L}{2})!(?=\s|$|["”’)])/gmu,
    fix: 'End with a period.',
  },
  {
    id: 'emoji',
    ref: 'R-COPY-PLAIN',
    pattern: /[\u{1F300}-\u{1FAFF}\u{2728}\u{2705}\u{274C}\u{26A1}]/gu,
    fix: 'Remove it, or write the word it stands for.',
  },
  {
    id: 'heading-question',
    ref: 'R-COPY-HEADING',
    headings: true,
    pattern: /[?!]\s*$/gmu,
    fix: 'Name the subject of the section.',
  },
  {
    id: 'heading-count',
    ref: 'R-COPY-HEADING',
    headings: true,
    pattern:
      /^(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?:things|ways|reasons|decisions|questions|doors|truths|ideas|promises|minutes|steps)\b/gimu,
    fix: 'Name the subject. A count is not a subject.',
  },
  {
    id: 'multiplier',
    ref: 'R-COPY-NUMBER',
    // Not when the measurement follows it: "3.5x faster than the 219 ms of V8".
    pattern:
      /\b\d+(?:\.\d+)?\s?[x×] (?:faster|slower|smaller|lighter|less|more|better|quicker|cheaper)\b(?!(?:[^.;]|\.(?=\d)){0,60}\b\d[\d.,]*\s{0,8}(?:(?:[mµn]?s|(?:milli)?seconds|[KMG]i?B|rps|req\/s|requests(?:\/s|\s{1,8}per\s{1,8}second))\b|%))/giu,
    fix: 'Give both measurements with their conditions, and link to the results.',
  },
  {
    id: 'version',
    ref: 'R-COPY-VERSION',
    code: true,
    // A NetScript version, a pinned `@netscript` package, or an exact version of a tool to install.
    // A bare 0.0.x or 0.1.x is a NetScript version. Other packages have a bare 0.12.2, so a later
    // NetScript version is only found after the name. Not an address (0.0.0.0, 127.0.0.1) and not a
    // longer number.
    pattern: new RegExp(
      [
        '(?<![\\w.-])v?0\\.[01]\\.\\d+(?:-[a-z]+\\.\\d+)?(?![\\w-]|\\.\\d)',
        '(?<=@netscript\\/[\\w-]{1,40}@)[~^]?\\d[\\w.-]*',
        '(?<=\\b(?:NetScript|Deno|Aspire(?: CLI| SDK)?|\\.NET(?: SDK)?) )v?\\d+\\.\\d+(?:\\.\\d+)?\\b',
      ].map(phrase).join('|'),
      'gu',
    ),
    fix: 'Leave the version out, or use a version token that the build fills in.',
  },
];

/** Additional copy rules enforced only under `docs/content/`. */
export const DOCS_CONTENT_RULES: readonly CopyRule[] = [
  {
    id: 'issue-or-rfc',
    ref: 'R-COPY-PRIVATE',
    // GitHub issue/PR references (#3067) and RFC numbers (RFC 0026, RFC-13) do not belong in
    // user-facing documentation under docs/content/. Inline code, fences, and URLs are already
    // masked by readableText.
    pattern: /(?<![\w/])#\d{1,5}(?![\da-fA-F\w])|\bRFC[-\s]?\d{1,5}\b/giu,
    fix:
      'Describe the behavior or link to a public docs page instead of citing an issue or RFC number.',
  },
  {
    id: 'term-paraphrase',
    ref: 'R-COPY-TERM',
    pattern: words('time limit', 'acked', 'equal reads'),
    fix:
      'Use the standard engineering and API term: timeout, acknowledged, concurrent identical reads.',
  },
  {
    id: 'heading-vague-object',
    ref: 'R-COPY-HEADING',
    headings: true,
    pattern: /\b(?:something|anything|stuff|things)\b/giu,
    fix: 'Name the concrete subject instead of a vague placeholder.',
  },
];

/** Select the copy rules that apply to a repository-relative file path. */
export function rulesForPath(filePath: string): readonly CopyRule[] {
  const normalized = filePath.replaceAll('\\', '/').replace(/^\.\//, '');
  return normalized.startsWith('docs/content/') || normalized.includes('/docs/content/')
    ? [...COPY_RULES, ...DOCS_CONTENT_RULES]
    : COPY_RULES;
}

/** Everything that is not a line break becomes a space, so that positions stay correct. */
const blank = (text: string) => text.replace(/[^\n]/g, ' ');
const mask = (text: string, pattern: RegExp) => text.replace(pattern, blank);

/** An opening fence, also inside a quotation or a list item. Backticks may not follow backticks. */
const FENCE = /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_END = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;

/** Blank the fenced code blocks. A fence without an end runs to the end of the file. */
function maskFences(text: string): string {
  let fence = '';
  return text.split('\n').map((line) => {
    if (!fence) {
      fence = FENCE.exec(line)?.[1] ?? '';
      return fence ? blank(line) : line;
    }
    if (FENCE_END.exec(line)?.[1].startsWith(fence)) fence = '';
    return blank(line);
  }).join('\n');
}

/**
 * Blank inline code, comments, template expressions and the elements that hold code.
 *
 * One pass from left to right: the span that opens first wins, so `<pre>` in inline code does not
 * open an element. A regular expression per kind would get that wrong, and would read to the end of
 * the file again for every span that has no end.
 */
function maskSpans(text: string): string {
  const opener = /<(script|style|pre|code|svg)\b|<!--|\{\{|`+/gi, unclosed = new Set<string>();
  let out = '', at = 0, paragraphEnd = -1;
  for (let m = opener.exec(text); m; m = opener.exec(text)) {
    const from = m.index + m[0].length;
    let end = -1;
    if (m[0][0] === '`') {
      // Inline code ends at a run of the same length, in the same paragraph.
      if (paragraphEnd < from) {
        const gap = /\n[ \t]*\n/g;
        gap.lastIndex = from;
        paragraphEnd = gap.exec(text)?.index ?? text.length;
      }
      const run = /`+/g;
      run.lastIndex = from;
      for (let c = run.exec(text); c && c.index < paragraphEnd; c = run.exec(text)) {
        if (c[0].length === m[0].length) {
          end = run.lastIndex;
          break;
        }
      }
    } else {
      const close = m[1] ? `</${m[1]}>` : m[0] === '{{' ? '}}' : '-->';
      const found = unclosed.has(close) ? -1 : text.indexOf(close, from);
      if (found < 0) unclosed.add(close);
      else end = found + close.length;
    }
    if (end < 0) continue;
    out += text.slice(at, m.index) + blank(text.slice(m.index, end));
    at = opener.lastIndex = end;
  }
  return out + text.slice(at);
}

/** Blank a tag, except the attributes that a reader sees or hears. */
const maskTag = (tag: string) => {
  let out = '', at = 0;
  for (const m of tag.matchAll(/\s(?:alt|title|placeholder|aria-label)=(["'])([^"']*)\1/gi)) {
    const to = m.index + m[0].length - 1, from = to - m[2].length;
    out += blank(tag.slice(at, from)) + m[2];
    at = to;
  }
  return out + blank(tag.slice(at));
};

/**
 * Blank the front matter, except the values that a reader sees: title, description, tagline,
 * summary, task, and when. Typed data fields such as `since` stay masked.
 */
const maskFrontMatter = (text: string) =>
  text.replace(
    /^---\n[\s\S]*?\n---(?=\n|$)/,
    (block) => {
      let keepIndented = false;
      return block.split('\n').map((line) => {
        if (/^(?:title|description|tagline|summary|task|when):/.test(line)) {
          keepIndented = true;
          return line.replace(/^\w+:/, blank);
        }
        if (keepIndented && /^[ \t]+\S/.test(line)) {
          return line;
        }
        keepIndented = false;
        return blank(line);
      }).join('\n');
    },
  );

/**
 * The words that a reader sees, at their original positions. Code, markup, addresses and template
 * expressions are blank. Of the front matter, only the title and the description stay.
 */
export function readableText(source: string): string {
  let text = source.replace(/\r\n/g, '\n');
  text = maskFrontMatter(text);
  text = maskSpans(maskFences(text));
  text = mask(text, /^[ \t]*\[[^\]\n]+\]:[^\n]*$/gm);
  text = mask(text, /(?<=\])\([^()\n]*(?:\([^()\n]*\)[^()\n]*)?\)/g);
  text = text.replace(/<\/?[a-z][^<>]*>/gi, maskTag);
  text = mask(text, /\bhttps?:\/\/[^\s)>\]]+/g);
  return text;
}

/**
 * The source with comments and template expressions blank. Code stays, because a reader copies it.
 * Of the front matter, only the title and the description stay.
 */
export function copiedText(source: string): string {
  const text = maskFrontMatter(source.replace(/\r\n/g, '\n'));
  return mask(mask(text, /<!--[\s\S]*?-->/g), /\{\{[\s\S]*?\}\}/g);
}

/** Markdown headings, and the text of `<h1>` to `<h6>`, with their original positions. */
function headings(source: string, readable: string): { at: number; text: string }[] {
  const found: { at: number; text: string }[] = [];
  const add = (from: number, to: number) => {
    const raw = readable.slice(from, to), text = raw.trim();
    if (text) found.push({ at: from + raw.length - raw.trimStart().length, text });
  };
  for (const m of readable.matchAll(/^#{1,6}[ \t]([^\n]*)$/gm)) {
    add(m.index + m[0].length - m[1].length, m.index + m[0].length);
  }
  for (const m of source.matchAll(/<h([1-6])\b[^<>]*>([\s\S]{0,2000}?)<\/h\1>/gi)) {
    add(m.index, m.index + m[0].length);
  }
  return found;
}

/** `<!-- copy-ok: rule reason -->` on a line, or on the line above it. */
function exceptions(source: string): Map<number, Set<string>> {
  const allowed = new Map<number, Set<string>>();
  source.split('\n').forEach((line, index) => {
    for (const m of line.matchAll(/<!--\s*copy-ok:\s*([\w-]+)\s+(?!-->)\S.*?-->/g)) {
      for (const at of [index + 1, index + 2]) {
        allowed.set(at, (allowed.get(at) ?? new Set()).add(m[1]));
      }
    }
  });
  return allowed;
}

/** Check the text of one Markdown, Vento or HTML file. */
export function checkCopy(
  source: string,
  rules: readonly CopyRule[] = COPY_RULES,
): CopyFinding[] {
  const text = source.replace(/\r\n/g, '\n');
  const readable = readableText(text), titles = headings(text, readable);
  const allowed = exceptions(text), found: CopyFinding[] = [];
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  for (const rule of rules) {
    const matches = rule.headings
      ? titles.flatMap(({ at, text }) =>
        [...text.matchAll(rule.pattern)].map((m) => ({ at: at + m.index, value: text }))
      )
      : [...(rule.code ? copiedText(text) : readable).matchAll(rule.pattern)].map((m) => ({
        at: m.index,
        value: m[0],
      }));
    let line = 1;
    for (const { at, value } of matches.sort((a, b) => a.at - b.at)) {
      while (line < starts.length && starts[line] <= at) line++;
      if (allowed.get(line)?.has(rule.id)) continue;
      found.push({
        rule: rule.id,
        ref: rule.ref,
        line,
        column: at - starts[line - 1] + 1,
        text: value.replace(/\s+/g, ' ').trim() || value,
        fix: rule.fix,
      });
    }
  }
  return found.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** Allowed findings per file and rule. A file that is missing allows none. */
export type CopyBaseline = Readonly<Record<string, Readonly<Record<string, number>>>>;

export const countByRule = (findings: readonly CopyFinding[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const { rule } of findings) out[rule] = (out[rule] ?? 0) + 1;
  return out;
};

export interface CopyVerdict {
  /** Rules with more findings than the baseline allows, per file. */
  readonly over: readonly { file: string; rule: string; found: number; allowed: number }[];
  /** Baseline numbers that can go down. */
  readonly slack: readonly { file: string; rule: string; found: number; allowed: number }[];
}

export function compare(
  baseline: CopyBaseline,
  counts: Readonly<Record<string, Readonly<Record<string, number>>>>,
): CopyVerdict {
  const over: CopyVerdict['over'][number][] = [], slack: CopyVerdict['slack'][number][] = [];
  for (const file of new Set([...Object.keys(baseline), ...Object.keys(counts)])) {
    const was = baseline[file] ?? {}, is = counts[file] ?? {};
    for (const rule of new Set([...Object.keys(was), ...Object.keys(is)])) {
      const row = { file, rule, found: is[rule] ?? 0, allowed: was[rule] ?? 0 };
      if (row.found > row.allowed) over.push(row);
      if (row.found < row.allowed) slack.push(row);
    }
  }
  return { over, slack };
}

/** Lower the baseline to what is there now. It never rises and never gains a file. */
export function tighten(
  baseline: CopyBaseline,
  counts: Readonly<Record<string, Readonly<Record<string, number>>>>,
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [file, rules] of Object.entries(baseline)) {
    const kept = Object.entries(rules)
      .map(([rule, n]) => [rule, Math.min(n, counts[file]?.[rule] ?? 0)] as const)
      .filter(([, n]) => n > 0);
    if (kept.length) out[file] = Object.fromEntries(kept);
  }
  return out;
}
