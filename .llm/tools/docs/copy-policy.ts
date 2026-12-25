/**
 * The rules of `docs/architecture/doctrine/12-public-writing.md` that a script can decide.
 *
 * Only rules with very few false positives are in here: a finding should be worth fixing without a
 * discussion. Everything that needs judgement (is the claim true, does the heading name its subject,
 * is the term the right one) stays with the author and the reviewer.
 *
 * This module is pure. `copy-text.ts` finds the text that a reader sees, `copy-source.ts` does so
 * for TypeScript, and `check-copy.ts` reads the files, applies the baseline and reports.
 */
import {
  copiedText,
  headings,
  leads,
  openers,
  paragraphs,
  type Passage,
  plain,
  read,
  readableText,
} from './copy-text.ts';

export { copiedText, readableText };

/**
 * The part of a file that a rule reads. Without one, a rule reads every visible word.
 *
 * - `headings`: headings, and the title of the page and of a component.
 * - `subheadings`: headings below the first level.
 * - `titles`: headings, and the taglines, captions, labels and leads beside them.
 * - `paragraphs`: each paragraph, list item, table cell and component text on its own.
 * - `openers`: the first paragraph of the page, and the lead of its hero.
 */
export type CopyScope = 'headings' | 'subheadings' | 'titles' | 'paragraphs' | 'openers';

/** One rule. `id` is what a baseline and an exception refer to. */
export interface CopyRule {
  readonly id: string;
  /** The doctrine rule it enforces. */
  readonly ref: string;
  readonly pattern: RegExp;
  /** What to do about a finding. */
  readonly fix: string;
  /** The only part of the text that this rule reads. */
  readonly reads?: CopyScope;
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

/** The number words that a teaser starts with. "One trace across processes" is a fact. */
const COUNT = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';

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
      'groundbreaking',
      'transformative',
      'holistic(?:ally)?',
      'pivotal',
      'paramount',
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
      // Not "elevate privileges", "elevate warnings", or "elevated latency": engineering terms.
      'elevat(?:e|es|ing)(?! (?:(?:the|its|their|your) )?(?:privileges?|permissions?|access|rights|roles?|warnings?))',
      'foster(?:s|ed|ing)?',
      'reimagin(?:e|es|ed|ing)',
      'synerg(?:y|ies|istic)',
      'tapestry',
      'testament',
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
      "here(?:'|’)s the (?:kicker|thing)",
      'think of it as',
      'imagine a world where',
      'the truth is simple',
      // With the comma, so that "a job that runs at the end of the day" stays.
      '(?:at the end of the day|in summary|in conclusion)(?=[,:])',
      'happy coding',
      'great question',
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
    reads: 'headings',
    pattern: /[?!]\s*$/gmu,
    fix: 'Name the subject of the section.',
  },
  {
    id: 'heading-count',
    ref: 'R-COPY-HEADING',
    reads: 'headings',
    // Any plural noun after a count from two to twelve, and the teasers after one or a digit.
    // Not a set that the API names: "The six diagnosis states".
    pattern: new RegExp(
      `^(?:(?!the\\s+\\w+\\s+(?:[\\w-]+\\s+)?states\\b)(?:the\\s+)?(?:${COUNT})\\s+(?:[\\w-]+\\s+){0,2}[\\w-]+s\\b|` +
        '(?:one|\\d+)\\s+(?:things|ways|reasons|decisions|questions|doors|truths|ideas|promises|minutes|steps)\\b)',
      'giu',
    ),
    fix: 'Name the subject. A count is not a subject.',
  },
  {
    id: 'heading-pair',
    ref: 'R-COPY-HEADING',
    reads: 'titles',
    pattern: new RegExp(
      `\\b(?:zero|one|${COUNT}|\\d+)\\s+[\\w-]+\\s*[,;.:]\\s*(?:and\\s+)?(?:zero|one|${COUNT}|\\d+)\\s+[\\w-]+`,
      'giu',
    ),
    fix: 'Name the subject. Two counts side by side are a slogan.',
  },
  {
    id: 'heading-orphan',
    ref: 'R-COPY-HEADING',
    reads: 'headings',
    // Upper case is a term: "OR conditions", "IT administrators".
    pattern:
      /^(?:[Oo]r|[Aa]nd|[Bb]ut|[Aa]lso|[Ss]o|[Tt]hen|[Ii]t|[Tt]hey|[Tt]his|[Tt]hat|[Tt]hese|[Tt]hose)\b(?!-)/gu,
    fix: 'Name the subject. The heading also stands alone, in the table of contents.',
  },
  {
    id: 'heading-period',
    ref: 'R-COPY-HEADING',
    reads: 'subheadings',
    pattern: /[a-z](?<!\b(?:etc|vs|e\.g|i\.e))\.$/gu,
    fix: 'Remove the period. Below the page title, a heading is a name and not a sentence.',
  },
  {
    id: 'heading-riddle',
    ref: 'R-COPY-HEADING',
    reads: 'headings',
    pattern: /^(?:without|no more|beyond)\b/giu,
    fix: 'Name what the section is about, not what is missing.',
  },
  {
    id: 'pitch-pair',
    ref: 'R-COPY-PLAIN',
    reads: 'paragraphs',
    pattern:
      /\bYou (?:write|bring|own|define|declare|describe|keep)\b[^.]{3,80}\.\s+(?:We|NetScript|The framework|It)\s+(?:ships?|does|handles?|brings?|runs?|generates?|wires?)\b/gu,
    fix: 'Say in one sentence what NetScript does with the input.',
  },
  {
    id: 'verb-triplet',
    ref: 'R-COPY-PLAIN',
    reads: 'paragraphs',
    pattern: /\b\w+s? (it|them), \w+ \1,? and \w+ \1\b/giu,
    fix: 'Name the steps in a list, or keep the one that matters here.',
  },
  {
    id: 'staccato',
    ref: 'R-COPY-PLAIN',
    reads: 'paragraphs',
    pattern: /\b(Not?) [^.!?]{1,60}[.!]\s+\1 [^.!?]{1,60}[.!]\s+(?:Just|Only)\b/gu,
    fix: 'State what is true, without the half that is not.',
  },
  {
    id: 'punch-closer',
    ref: 'R-COPY-PLAIN',
    reads: 'paragraphs',
    pattern:
      /(?<=^|[.?!]["”’)]?\s+)(?:That(?:(?:'|’)s| is) (?:it|all)|Nothing else|Full stop|Done(?=\.\s*$))\./gu,
    fix: 'Delete it. The sentence before it already ended.',
  },
  {
    id: 'page-meta-opener',
    ref: 'R-COPY-PLAIN',
    reads: 'paragraphs',
    pattern:
      /^This\s+(?:page|section|guide|document)\s+(?:explains|covers|shows|describes|introduces|walks\s+through)\b/gu,
    fix: 'Start with the subject: "A saga keeps its state in PostgreSQL."',
  },
  {
    id: 'opener-length',
    ref: 'R-COPY-LENGTH',
    reads: 'openers',
    pattern: /^(?:\S+\s+){60}\S+/gu,
    fix: 'Keep the definition in at most 60 words. Move the rest into the next paragraph.',
  },
  {
    id: 'not-yet',
    ref: 'R-COPY-PRODUCTION',
    // Only a statement about the product. "If the snapshot is not yet available" is a condition.
    pattern: new RegExp(
      `(?<!\\b(?:if|when|while|unless|until)${GAP}(?:[^.,;!?]{1,40}${GAP})?)(?<![\\w-])(?:` +
        [
          "(?:(?:has|have|is|are) not|(?:has|have|is|are)n(?:'|’)t) yet (?:been )?(?:verified|supported|available|implemented|shipped)",
          'coming soon',
          'work in progress',
          'is unverified',
          'known (?:issue|limitation|bug)s?',
          'provisional until',
        ].map(phrase).join('|') +
        ')\\b',
      'giu',
    ),
    fix: 'File an issue, and leave the sentence out of the public text.',
  },
  {
    id: 'issue-or-rfc',
    ref: 'R-COPY-PRIVATE',
    // An issue, a pull request, or an RFC of this repository, which has the numbers 0001 to 0099.
    // Not a published standard: "RFC 8291", "UAX #31".
    pattern:
      /(?<![\w/&]|\b(?:UAX|UTS|UTR|PKCS)[ -]?)#\d{1,5}(?![\da-fA-F\w])|\b[Rr][Ff][Cc][-\s]?00\d\d\b/gu,
    fix: 'Describe the behavior, or link to a page of the documentation.',
  },
  {
    id: 'heading-vague-object',
    ref: 'R-COPY-HEADING',
    reads: 'headings',
    pattern: /\b(?:something|anything|stuff|things)\b/giu,
    fix: 'Name the concrete subject instead of a vague placeholder.',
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
        // Not a measurement: "NetScript 10.4 ms" and "NetScript 10.4/s".
        '(?<=\\b(?:NetScript|Deno|Aspire(?: CLI| SDK)?|\\.NET(?: SDK)?) )v?\\d+\\.\\d+(?:\\.\\d+)?\\b' +
        '(?!\\s?(?:[%×]|\\/s\\b|(?:[mµn]?s|x|k|[KMG]i?B|rps|req\\/s|requests?|(?:milli)?seconds?|minutes?|hours?|times|points?)\\b))',
      ].map(phrase).join('|'),
      'gu',
    ),
    fix: 'Leave the version out, or use a version token that the build fills in.',
  },
];

/**
 * The rules that are stricter or that only apply under `docs/content/`. One with the id of a common
 * rule replaces it.
 */
export const DOCS_CONTENT_RULES: readonly CopyRule[] = [
  {
    id: 'issue-or-rfc',
    ref: 'R-COPY-PRIVATE',
    // Here a published standard needs a reason too: a guide explains the behavior, and the
    // reference cites the standard. Inline code, fences and URLs are already masked.
    pattern: /(?<![\w/&])#\d{1,5}(?![\da-fA-F\w])|\bRFC[-\s]?\d{1,5}\b/giu,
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
];

/** Select the copy rules that apply to a repository-relative file path. */
export function rulesForPath(filePath: string): readonly CopyRule[] {
  const normalized = filePath.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!/(?:^|\/)docs\/content\//.test(normalized) || normalized.includes('apps/docs/content/')) {
    return COPY_RULES;
  }
  const replaced = new Set(DOCS_CONTENT_RULES.map(({ id }) => id));
  return [...COPY_RULES.filter(({ id }) => !replaced.has(id)), ...DOCS_CONTENT_RULES];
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
  const reading = read(text), readable = plain(reading.marked);
  const titles = headings(text, reading), copied = copiedText(text, reading);
  const scopes: Record<CopyScope, readonly Passage[]> = {
    headings: titles,
    subheadings: titles.filter(({ level = 0 }) => level > 1),
    titles: [...titles, ...leads(reading)],
    paragraphs: paragraphs(reading),
    openers: openers(reading),
  };
  const allowed = exceptions(text), found: CopyFinding[] = [];
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  for (const rule of rules) {
    // A heading is quoted in full. Of other passages, the words that the rule found are enough.
    const whole = rule.reads && /headings$|^titles$/.test(rule.reads);
    const matches = rule.reads
      ? scopes[rule.reads].flatMap((passage) =>
        [...passage.text.matchAll(rule.pattern)].map((m) => {
          const at = passage.at + m.index;
          return {
            at,
            value: whole
              ? text.slice(passage.at, passage.at + passage.text.length)
              : text.slice(at, at + m[0].length),
          };
        })
      )
      : [...(rule.code ? copied : readable).matchAll(rule.pattern)].map((m) => ({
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
