/**
 * Evaluate how well a coding agent finds answers in one or two Markdown documentation folders.
 *
 * Usage:
 *   deno task docs:agent-eval --old <dir> [--new <dir>] [--questions <dir|file>] [--group <n>] [--measure 1|2|1,2] [--json]
 *   deno task docs:agent-eval --counts-only --old <dir> [--new <dir>] --questions <private-dir> [--json]
 *   deno task docs:agent-eval --measure 1,2,3 --old <dir> --new <dir> --group 1 --runs <dir>
 *   deno task docs:agent-eval --embedded --measure 3 --dry-run
 *
 * Measures 1 (right page) and 2 (answer in reach, with token counts) run offline through the MCP
 * server and one immutable FilesystemDocsCorpus snapshot per folder. Both folders are measured with
 * heading route hints off, and the old folder is measured once more with route hints on.
 *
 * Main answer-in-reach calls get_doc for the first result, then the second result (skipping the
 * second call when both results name the same page). A second metric (`twoPages`) fetches the first
 * two distinct pages across all recommendations.
 *
 * Measure 3 runs the configured reader three times. Measure 4 runs the tasks in a fresh project.
 * `--hard` asks the hard questions. A model of another vendor marks the decisions.
 */
import { ReleaseEmbeddedDocsCorpus } from '../src/infrastructure/release-embedded-docs-corpus.ts';
import { type ExtraChecks, type ExtraScore, scoreExtras, summarizeExtra } from './extra-checks.ts';
import { basename, dirname, join, relative, resolve } from '@std/path';
import { createDocsFlows } from '../src/application/docs/docs-flows.ts';
import { createMcpServer } from '../src/application/runner/mcp-server.ts';
import type { DocRetrievalResult } from '../src/domain/docs/doc-retrieval-contract.ts';
import {
  type DocsCorpusPort,
  type DocsDocument,
  normalizeDocsSlug,
} from '../src/domain/docs/docs-corpus-port.ts';
import type { GuidanceResult } from '../src/domain/docs/guidance-contract.ts';
import { GuidanceIndex } from '../src/domain/docs/guidance-index.ts';
import {
  FilesystemDocsCorpus,
  rankDocument,
  tokenize,
} from '../src/infrastructure/filesystem-docs-corpus.ts';
import { tokens } from './doc-retrieval.ts';
import { loadHardQuestions } from './hard-questions.ts';

/** Revision identifier of this scorer recorded in baseline.json and reports. */
export const AGENT_EVAL_SCORER_VERSION = '3';

/** Explicit description of what `tokens` counts on every question. */
export const AGENT_EVAL_TOKEN_SCOPE =
  'Lexical token proxy over JSON-serialized structuredContent of find_guidance plus each get_doc response (or error payload when get_doc fails).';

/**
 * One required fact entry:
 * - A `string` is exact, including its case: commands, names, symbols, options, codes, values.
 * - A `readonly string[]` holds prose alternatives of which any one is enough, and only there case
 *   does not matter.
 */
export type DocFact = string | readonly string[];

/** One benchmark question shared by open and held-out sets. */
export interface DocQuestion {
  readonly extra?: ExtraChecks;
  readonly id: string;
  readonly group: number;
  /** In the words of a developer, without the name of the page. */
  readonly question: string;
  readonly api: 'same' | 'changed';
  /** Pages that count as right, for the old and the new set. */
  readonly pages: {
    readonly old: readonly string[];
    readonly new: readonly string[];
  };
  /**
   * Required facts: a `string` matches with exact case (commands, names, settings), while a
   * `readonly string[]` holds prose alternatives matched without case sensitivity.
   */
  readonly facts: readonly DocFact[];
  /** Names that a correct answer for the release does not contain. */
  readonly removed: readonly string[];
  /** The answer contains code that has to compile on `next`. */
  readonly compile: boolean;
}

/** Per-question result for measures 1 (right page) and 2 (answer in reach). */
export interface QuestionRetrievalResult extends ExtraScore {
  readonly id: string;
  readonly group: number;
  readonly api: 'same' | 'changed';
  readonly expectedPages: readonly string[];
  readonly topThreePages: readonly string[];
  /** Null when the corpus side has no expected page for this question (unavailable). */
  readonly rightPage: boolean | null;
  /** Pages fetched by the main metric (from positions 1 and 2 only, deduplicated if same page). */
  readonly fetchedPages: readonly string[];
  readonly factsTotal: number;
  readonly factsFound: number;
  readonly missingFacts: readonly DocFact[];
  /** Null when measure 2 was not run or `facts` is empty. */
  readonly answerInReach: boolean | null;
  readonly tokens: number;
  /** Pages fetched by the secondary `twoPages` metric (first two distinct pages across all results). */
  readonly twoPagesFetchedPages: readonly string[];
  /** Null when measure 2 was not run or `facts` is empty. */
  readonly twoPagesAnswerInReach: boolean | null;
  readonly twoPagesTokens: number;
  readonly failedDocFetches: number;
}

/** Aggregate summary over one cohort of questions. */
export interface RetrievalCohortSummary extends ReturnType<typeof summarizeExtra> {
  readonly questions: number;
  /** Questions that have at least one expected page on this side (denominator for rightPageRate). */
  readonly comparableQuestions: number;
  /** Questions with no expected page on this side (not counted as missed). */
  readonly unavailableQuestions: number;
  readonly rightPageHits: number;
  readonly rightPageRate: number;
  readonly reachEvaluated: number;
  /** Main metric: get_doc on positions 1 and 2 only (skipping position 2 when same slug as 1). */
  readonly answerInReachHits: number;
  readonly answerInReachRate: number;
  readonly medianTokens: number;
  /** Secondary metric: get_doc on the first two distinct pages across all recommendations. */
  readonly twoPagesAnswerInReachHits: number;
  readonly twoPagesAnswerInReachRate: number;
  readonly twoPagesMedianTokens: number;
  readonly failedDocFetches: number;
}

/** Per-group retrieval breakdown. */
export interface GroupRetrievalSummary {
  readonly group: number;
  readonly all: RetrievalCohortSummary;
  readonly same: RetrievalCohortSummary;
  readonly changed: RetrievalCohortSummary;
}

/** Complete measure 1 and 2 result for one corpus configuration (public mode). */
export interface CorpusEvalResult {
  readonly root: string;
  readonly side: 'old' | 'new';
  readonly useRouteHints: boolean;
  readonly measures: readonly (1 | 2)[];
  readonly all: RetrievalCohortSummary;
  readonly same: RetrievalCohortSummary;
  readonly changed: RetrievalCohortSummary;
  readonly byGroup: readonly GroupRetrievalSummary[];
  readonly rows: readonly QuestionRetrievalResult[];
}

/** Sanitized counts-only result for private (held-out) question sets: no paths, IDs, facts, or rows. */
export interface CountsOnlyCorpusEvalResult {
  readonly side: 'old' | 'new';
  readonly useRouteHints: boolean;
  readonly measures: readonly (1 | 2)[];
  readonly all: RetrievalCohortSummary;
  readonly same: RetrievalCohortSummary;
  readonly changed: RetrievalCohortSummary;
  readonly byGroup: readonly GroupRetrievalSummary[];
}

/** Counts-only output emitted for private held-out runs. */
export interface CountsOnlyAgentEvalReport {
  readonly schemaVersion: 2;
  readonly scorerVersion: string;
  readonly tokenScope: string;
  readonly questionCount: number;
  readonly oldWithoutHints?: CountsOnlyCorpusEvalResult;
  readonly oldWithHints?: CountsOnlyCorpusEvalResult;
  readonly newWithoutHints?: CountsOnlyCorpusEvalResult;
}

/** Measure 4 (agent task) definition. */
export interface AgentTaskDefinition {
  readonly id: 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6';
  readonly group: number;
  readonly prompt: string;
  readonly verification: string;
  readonly maxToolCalls: 40;
  readonly timeoutMinutes: 30;
}

/** The six end-to-end tasks from `docs/site/_plan/16-docs-engine-plan.md`. */
export const AGENT_TASKS: readonly AgentTaskDefinition[] = Object.freeze([
  {
    id: 'T1',
    group: 1,
    prompt: 'Add a job that emails an invitation and is safe to run twice',
    verification: 'Two runs with one key send one mail',
    maxToolCalls: 40,
    timeoutMinutes: 30,
  },
  {
    id: 'T2',
    group: 2,
    prompt: 'Free the seat when nobody accepts an invitation within seven days',
    verification: 'The workflow ends as expired after the deadline',
    maxToolCalls: 40,
    timeoutMinutes: 30,
  },
  {
    id: 'T3',
    group: 6,
    prompt: 'Show the members on a new page with a summary that loads later',
    verification: 'The page answers 200 and contains the name of a member',
    maxToolCalls: 40,
    timeoutMinutes: 30,
  },
  {
    id: 'T4',
    group: 7,
    prompt: 'Add revoke to the members contract, implement it and call it from the web app',
    verification: 'The first call returns 200, the second 409',
    maxToolCalls: 40,
    timeoutMinutes: 30,
  },
  {
    id: 'T5',
    group: 8,
    prompt: 'Allow members.remove for the role admin only',
    verification: 'A guest gets 401, a viewer 403, an administrator 200',
    maxToolCalls: 40,
    timeoutMinutes: 30,
  },
  {
    id: 'T6',
    group: 9,
    prompt: 'Add a column to Member and return it from members.getById',
    verification: 'The migration applies and the call returns the column',
    maxToolCalls: 40,
    timeoutMinutes: 30,
  },
]);

/** Combined output of `deno task docs:agent-eval` (public mode). */
export interface AgentEvalReport {
  readonly schemaVersion: 2;
  readonly scorerVersion: string;
  readonly tokenScope: string;
  readonly questionsSource: string;
  readonly questionCount: number;
  readonly oldWithoutHints?: CorpusEvalResult;
  readonly oldWithHints?: CorpusEvalResult;
  readonly newWithoutHints?: CorpusEvalResult;
}

/** Deterministic code-point string comparator (independent of host locale). */
export function compareCodePoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Normalize a page path or slug for anchor-free comparison. */
export function normalizeExpectedPage(page: string): string {
  const withoutAnchor = page.split('#', 1)[0] ?? '';
  const trimmed = withoutAnchor.trim();
  if (trimmed === '/' || trimmed === '' || trimmed === 'index' || trimmed === 'index.md') {
    return 'index';
  }
  return normalizeDocsSlug(trimmed);
}

/** Compute the median of a numeric array (average of middle two for even length). */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Format a filesystem path for reports without exposing absolute host directories. */
export function formatReportPath(input: string, cwd: string = Deno.cwd()): string {
  const resolvedInput = resolve(input);
  const resolvedCwd = resolve(cwd);
  const normalizedInput = resolvedInput.replace(/\\/g, '/');
  const normalizedCwd = resolvedCwd.replace(/\\/g, '/');
  if (normalizedInput === normalizedCwd) return '.';
  if (normalizedInput.startsWith(`${normalizedCwd}/`)) {
    return relative(resolvedCwd, resolvedInput).replace(/\\/g, '/');
  }
  const siteMatch = /(?:^|\/)(docs\/site\/_site(?:\/.*)?)$/.exec(normalizedInput);
  if (siteMatch?.[1]) return `<dir>/${siteMatch[1]}`;
  return `<dir>/${basename(normalizedInput)}`;
}

const WORD_CHAR_START = /^[\p{L}\p{N}_]/u;
const WORD_CHAR_END = /[\p{L}\p{N}_]$/u;

function normalizeQuotes(value: string): string {
  return value.replace(/["`]/g, "'");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Match a single fact string in `haystack` with token boundaries for identifiers and values while
 * preserving literal punctuation in commands, flags, paths, and method calls.
 *
 * Single quotes, double quotes, and backticks are normalized so quote style never causes a false
 * miss. Case is exact unless `caseInsensitive` is explicitly set (used only for prose lists).
 */
export function singleFactMatches(
  haystack: string,
  fact: string,
  caseInsensitive = false,
): boolean {
  const trimmed = normalizeQuotes(fact.trim());
  if (!trimmed) return false;
  const normalizedHaystack = normalizeQuotes(haystack);

  const body = escapeRegExp(trimmed).replace(/ +/g, '\\s+');

  let prefix = '';
  if (WORD_CHAR_START.test(trimmed)) {
    prefix = '(?<![\\p{L}\\p{N}_])';
  } else if (trimmed.startsWith('-')) {
    prefix = '(?<![\\p{L}\\p{N}_-])';
  } else if (trimmed.startsWith('/')) {
    prefix = '(?<![\\p{L}\\p{N}_/])';
  } else if (trimmed.startsWith('@')) {
    prefix = '(?<![\\p{L}\\p{N}_@])';
  }

  let suffix = '';
  if (WORD_CHAR_END.test(trimmed)) {
    suffix = trimmed.startsWith('/') || trimmed.startsWith('-') || trimmed.startsWith('@')
      ? '(?![\\p{L}\\p{N}_-])'
      : '(?![\\p{L}\\p{N}_])';
  }
  const flags = caseInsensitive ? 'iu' : 'u';
  return new RegExp(`${prefix}${body}${suffix}`, flags).test(normalizedHaystack);
}

/**
 * Return true when `haystack` satisfies a `DocFact`.
 * A plain string matches with exact case; a string array holds prose alternatives matched
 * case-insensitively.
 */
export function factMatches(haystack: string, fact: DocFact): boolean {
  if (typeof fact === 'string') return singleFactMatches(haystack, fact, false);
  return fact.some((alternative) => singleFactMatches(haystack, alternative, true));
}

function findLineForQuestionId(rawJson: string, id: string): number {
  const needle = `"id": ${JSON.stringify(id)}`;
  const idx = rawJson.split('\n').findIndex((line) => line.includes(needle));
  return idx >= 0 ? idx + 1 : 1;
}

function validateNonBlankStringArray(
  value: unknown,
  field: string,
  file: string,
  line: number,
  id: string,
  allowEmpty = true,
): string[] {
  if (!Array.isArray(value)) {
    throw new Error(
      `${file}:${line} Question "${id}" field "${field}" must be a JSON array of strings.`,
    );
  }
  if (!allowEmpty && value.length === 0) {
    throw new Error(
      `${file}:${line} Question "${id}" field "${field}" must contain at least one non-empty string.`,
    );
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const entry = value[i];
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new Error(
        `${file}:${line} Question "${id}" field "${field}[${i}]" has value ${
          JSON.stringify(entry)
        }. Write a non-empty string.`,
      );
    }
    out.push(entry);
  }
  return out;
}

function validateFactsArray(
  value: unknown,
  file: string,
  line: number,
  id: string,
): DocFact[] {
  if (!Array.isArray(value)) {
    throw new Error(
      `${file}:${line} Question "${id}" field "facts" must be an array of strings or string arrays.`,
    );
  }
  const out: DocFact[] = [];
  for (let i = 0; i < value.length; i++) {
    const entry = value[i];
    if (typeof entry === 'string') {
      if (!entry.trim()) {
        throw new Error(
          `${file}:${line} Question "${id}" field "facts[${i}]" is blank. Write a non-empty fact string.`,
        );
      }
      out.push(entry);
    } else if (Array.isArray(entry)) {
      if (entry.length === 0) {
        throw new Error(
          `${file}:${line} Question "${id}" field "facts[${i}]" is empty. List at least one equivalent string.`,
        );
      }
      const alternatives: string[] = [];
      for (let j = 0; j < entry.length; j++) {
        const alt = entry[j];
        if (typeof alt !== 'string' || !alt.trim()) {
          throw new Error(
            `${file}:${line} Question "${id}" field "facts[${i}][${j}]" has value ${
              JSON.stringify(alt)
            }. Write a non-empty string.`,
          );
        }
        alternatives.push(alt);
      }
      out.push(alternatives);
    } else {
      throw new Error(
        `${file}:${line} Question "${id}" field "facts[${i}]" has value ${
          JSON.stringify(entry)
        }. Write a non-empty string or non-empty string array.`,
      );
    }
  }
  return out;
}

/** Load and strictly validate question files from a directory or a single JSON file. */
export async function loadQuestions(
  path: string,
  groupFilter?: number,
): Promise<readonly DocQuestion[]> {
  const stat = await Deno.stat(path);
  const files: string[] = [];
  if (stat.isFile) {
    files.push(path);
  } else {
    for await (const entry of Deno.readDir(path)) {
      if (entry.isFile && entry.name !== 'hard.json' && entry.name.endsWith('.json')) {
        files.push(join(path, entry.name));
      }
    }
    files.sort(compareCodePoints);
  }

  const questions: DocQuestion[] = [];
  const seenIds = new Set<string>();
  for (const file of files) {
    const extraFile = join(dirname(file), 'extra', basename(file));
    const extras = new Map<string, ExtraChecks>();
    try {
      const parsedExtra: unknown = JSON.parse(await Deno.readTextFile(extraFile));
      if (!Array.isArray(parsedExtra)) {
        throw new Error(`${extraFile}:1 Expected a JSON array of extra checks.`);
      }
      for (const entry of parsedExtra) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new Error(`${extraFile}:1 Each extra check entry must be an object.`);
        }
        const rec = entry as Record<string, unknown>;
        if (typeof rec.question !== 'string' || !rec.question.trim()) {
          throw new Error(`${extraFile}:1 Extra check entry needs a non-empty question id.`);
        }
        if (extras.has(rec.question)) {
          throw new Error(extraFile + ' repeats ' + rec.question + '. Combine its checks.');
        }
        if (rec.wordings !== undefined) {
          if (!Array.isArray(rec.wordings)) {
            throw new Error(`${extraFile}:1 "${rec.question}" wordings must be an array.`);
          }
          for (const w of rec.wordings) {
            const wr = w as Record<string, unknown> | null;
            if (
              !wr || typeof wr !== 'object' ||
              !['typo', 'other-framework', 'error', 'vague'].includes(String(wr.kind)) ||
              typeof wr.question !== 'string' || !wr.question.trim()
            ) {
              throw new Error(
                `${extraFile}:1 "${rec.question}" has an invalid wording entry.`,
              );
            }
          }
        }
        if (rec.links !== undefined) {
          const lr = rec.links as Record<string, unknown> | null;
          for (const side of ['old', 'new'] as const) {
            const sideLinks = lr?.[side] as Record<string, unknown> | undefined;
            if (
              !sideLinks || typeof sideLinks !== 'object' ||
              !Array.isArray(sideLinks.prerequisite) || !Array.isArray(sideLinks.next) ||
              !sideLinks.prerequisite.every((v) => typeof v === 'string' && v.trim()) ||
              !sideLinks.next.every((v) => typeof v === 'string' && v.trim())
            ) {
              throw new Error(
                `${extraFile}:1 "${rec.question}" needs links.${side}.prerequisite and links.${side}.next string arrays.`,
              );
            }
          }
        }
        extras.set(rec.question, rec as unknown as ExtraChecks);
      }
    } catch (e) {
      if (!(e instanceof Deno.errors.NotFound)) throw e;
    }
    const raw = await Deno.readTextFile(file);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${file}:1 Invalid JSON: ${reason}. Fix the syntax and run again.`);
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`${file}:1 Expected a JSON array of questions. Write an array of objects.`);
    }
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i] as Record<string, unknown> | null;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`${file}:1 Entry ${i} is not an object. Write a DocQuestion object.`);
      }
      const id = item.id;
      if (typeof id !== 'string' || !id.trim()) {
        throw new Error(`${file}:1 Entry ${i} has id ${JSON.stringify(id)}. Set a non-empty id.`);
      }
      const line = findLineForQuestionId(raw, id);
      if (seenIds.has(id)) {
        throw new Error(`${file}:${line} Duplicate question id "${id}". Make every id unique.`);
      }
      seenIds.add(id);
      if (
        typeof item.group !== 'number' || !Number.isInteger(item.group) || item.group < 0 ||
        item.group > 13
      ) {
        throw new Error(
          `${file}:${line} Question "${id}" has group ${
            JSON.stringify(item.group)
          }. Use an integer from 0 to 13.`,
        );
      }
      if (typeof item.question !== 'string' || !item.question.trim()) {
        throw new Error(
          `${file}:${line} Question "${id}" has empty question text. Write the developer question.`,
        );
      }
      if (item.api !== 'same' && item.api !== 'changed') {
        throw new Error(
          `${file}:${line} Question "${id}" has api ${
            JSON.stringify(item.api)
          }. Use "same" or "changed".`,
        );
      }
      const pages = item.pages as Record<string, unknown> | undefined;
      if (!pages || typeof pages !== 'object' || Array.isArray(pages)) {
        throw new Error(
          `${file}:${line} Question "${id}" needs pages.old and pages.new string arrays.`,
        );
      }
      const oldPages = validateNonBlankStringArray(pages.old, 'pages.old', file, line, id, true);
      const newPages = validateNonBlankStringArray(pages.new, 'pages.new', file, line, id, false);
      const facts = validateFactsArray(item.facts, file, line, id);
      const removed = validateNonBlankStringArray(item.removed, 'removed', file, line, id, true);
      if (item.api === 'same' && facts.length === 0) {
        throw new Error(
          `${file}:${line} Question "${id}" has api "same" with no facts. Add at least one required fact.`,
        );
      }
      if (typeof item.compile !== 'boolean') {
        throw new Error(
          `${file}:${line} Question "${id}" has compile ${
            JSON.stringify(item.compile)
          }. Use true or false.`,
        );
      }
      const question: DocQuestion = {
        id,
        group: item.group,
        question: item.question,
        api: item.api,
        pages: { old: oldPages, new: newPages },
        facts,
        removed,
        compile: item.compile,
        extra: extras.get(id),
      };
      if (groupFilter === undefined || question.group === groupFilter) {
        questions.push(question);
      }
    }
    const idsInFile = new Set(
      (parsed as Record<string, unknown>[]).map((entry) => String(entry.id)),
    );
    for (const extraId of extras.keys()) {
      if (!idsInFile.has(extraId)) {
        throw new Error(
          `${extraFile}:1 Extra check references unknown question "${extraId}" (not in ${file}).`,
        );
      }
    }
  }
  return questions;
}

/** One immutable snapshot of a Markdown root, shared across hint-off and hint-on evaluations. */
export interface FrozenDocsSnapshot {
  readonly root: string;
  readonly documents: readonly DocsDocument[];
  readonly bySlug: ReadonlyMap<string, DocsDocument>;
}

/** Scan a Markdown root once into an immutable snapshot for repeated evaluations. */
export async function snapshotDocsRoot(root: string): Promise<FrozenDocsSnapshot> {
  if (root === ':embedded:') {
    const source = new ReleaseEmbeddedDocsCorpus();
    const documents = await Promise.all(
      (await source.list()).map(async (d) => (await source.get(d.slug))!),
    );
    return { root, documents, bySlug: new Map(documents.map((d) => [d.slug, d])) };
  }
  const resolved = resolve(root);
  const source = new FilesystemDocsCorpus({ root: resolved });
  const documents = [...await source.snapshot()].sort((a, b) => compareCodePoints(a.slug, b.slug));
  const bySlug = new Map(documents.map((doc) => [doc.slug, doc]));
  return { root: resolved, documents, bySlug };
}

/** Build an in-memory DocsCorpusPort from one snapshot with a single GuidanceIndex. */
export function corpusFromSnapshot(
  snapshot: FrozenDocsSnapshot,
  useRouteHints: boolean,
): DocsCorpusPort {
  const guidance = new GuidanceIndex(snapshot.documents, { useRouteHints });
  return {
    list: () => Promise.resolve(snapshot.documents),
    get: (slug) => Promise.resolve(snapshot.bySlug.get(normalizeDocsSlug(slug))),
    search: (query) => {
      const terms = tokenize(query);
      if (terms.length === 0) return Promise.resolve([]);
      const matches = snapshot.documents
        .map((doc) => rankDocument(doc, terms))
        .filter((match): match is NonNullable<typeof match> => match !== undefined)
        .sort((a, b) => b.score - a.score || compareCodePoints(a.slug, b.slug));
      return Promise.resolve(matches);
    },
    findGuidance: (intent) => Promise.resolve(guidance.find(intent)),
  };
}

function summarizeCohort(
  rows: readonly QuestionRetrievalResult[],
  measures: readonly (1 | 2)[],
): RetrievalCohortSummary {
  const runMeasure1 = measures.includes(1);
  const runMeasure2 = measures.includes(2);
  const comparable = runMeasure1 ? rows.filter((row) => row.rightPage !== null) : [];
  const rightPageHits = runMeasure1 ? comparable.filter((row) => row.rightPage === true).length : 0;
  const evaluatedReach = runMeasure2 ? rows.filter((row) => row.answerInReach !== null) : [];
  const answerInReachHits = runMeasure2
    ? evaluatedReach.filter((row) => row.answerInReach === true).length
    : 0;
  const twoPagesHits = runMeasure2
    ? evaluatedReach.filter((row) => row.twoPagesAnswerInReach === true).length
    : 0;
  const failedDocFetches = runMeasure2
    ? rows.reduce((sum, row) => sum + row.failedDocFetches, 0)
    : 0;
  return {
    ...summarizeExtra(rows),
    questions: rows.length,
    comparableQuestions: comparable.length,
    unavailableQuestions: runMeasure1 ? rows.length - comparable.length : 0,
    rightPageHits,
    rightPageRate: comparable.length ? rightPageHits / comparable.length : 0,
    reachEvaluated: evaluatedReach.length,
    answerInReachHits,
    answerInReachRate: evaluatedReach.length ? answerInReachHits / evaluatedReach.length : 0,
    medianTokens: runMeasure2 ? median(rows.map((row) => row.tokens)) : 0,
    twoPagesAnswerInReachHits: twoPagesHits,
    twoPagesAnswerInReachRate: evaluatedReach.length ? twoPagesHits / evaluatedReach.length : 0,
    twoPagesMedianTokens: runMeasure2 ? median(rows.map((row) => row.twoPagesTokens)) : 0,
    failedDocFetches,
  };
}

/** Serve one set of pages offline, as an installed MCP server does. */
function offlineServer(snapshot: FrozenDocsSnapshot, useRouteHints: boolean) {
  return createMcpServer({
    probe: { probe: () => Promise.resolve({ reachable: true, message: 'offline' }) },
    flows: createDocsFlows(corpusFromSnapshot(snapshot, useRouteHints)),
  });
}

/** Call `find_guidance` and return its structured response. */
function guidanceFinder(server: ReturnType<typeof createMcpServer>) {
  return async (intent: string, limit?: number) => {
    const reply = await server.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'find_guidance',
        arguments: limit === undefined ? { intent } : { intent, limit },
      },
    });
    if (!reply?.result || reply.error || reply.result.isError) {
      throw new Error('find_guidance failed. Check the documentation snapshot.');
    }
    return reply.result.structuredContent as GuidanceResult;
  };
}

/** Run measures 1 and/or 2 on one Markdown corpus snapshot using the live MCP server. */
export async function evaluateCorpus(options: {
  readonly root: string;
  readonly snapshot?: FrozenDocsSnapshot;
  readonly side: 'old' | 'new';
  readonly useRouteHints: boolean;
  readonly questions: readonly DocQuestion[];
  readonly measures?: readonly (1 | 2)[];
}): Promise<CorpusEvalResult> {
  const measures = options.measures ?? [1, 2];
  const runMeasure1 = measures.includes(1);
  const runMeasure2 = measures.includes(2);
  const snapshot = options.snapshot ?? await snapshotDocsRoot(options.root);
  const server = offlineServer(snapshot, options.useRouteHints);

  const extras = scoreExtras(snapshot, options.side);
  const find = guidanceFinder(server);
  const rows: QuestionRetrievalResult[] = [];
  for (const question of options.questions) {
    const guidance = await find(question.question);
    const guidanceTokens = runMeasure2 ? tokens(JSON.stringify(guidance)) : 0;

    const topThreePages = runMeasure1
      ? guidance.recommendations.slice(0, 3).map((rec) => normalizeExpectedPage(rec.slug))
      : [];
    const expectedList = options.side === 'old' ? question.pages.old : question.pages.new;
    const expectedNormalized = expectedList.map(normalizeExpectedPage);
    const expectedSet = new Set(expectedNormalized);
    const rightPage = !runMeasure1 || expectedSet.size === 0
      ? null
      : topThreePages.some((slug) => expectedSet.has(slug));

    // Main metric: positions 1 and 2 only. When both name the same page, skip the duplicate call.
    const firstTwoSlugs: string[] = [];
    for (const rec of guidance.recommendations.slice(0, 2)) {
      if (!firstTwoSlugs.includes(rec.slug)) firstTwoSlugs.push(rec.slug);
    }

    // Secondary `twoPages` metric: first two distinct pages across all recommendations.
    const twoPageSlugs: string[] = [];
    for (const rec of guidance.recommendations) {
      if (!twoPageSlugs.includes(rec.slug)) twoPageSlugs.push(rec.slug);
      if (twoPageSlugs.length === 2) break;
    }

    const docCache = new Map<
      string,
      {
        readonly ok: boolean;
        readonly slug: string;
        readonly content: string;
        readonly tokens: number;
      }
    >();

    const fetchDoc = async (slug: string) => {
      const cached = docCache.get(slug);
      if (cached) return cached;
      const docResponse = await server.handle({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'get_doc', arguments: { slug } },
      });
      if (docResponse?.error || docResponse?.result?.isError) {
        const entry = {
          ok: false,
          slug: normalizeExpectedPage(slug),
          content: '',
          tokens: tokens(JSON.stringify(docResponse ?? {})),
        };
        docCache.set(slug, entry);
        return entry;
      }
      const docResult = docResponse!.result!.structuredContent as DocRetrievalResult;
      const entry = {
        ok: true,
        slug: normalizeExpectedPage(docResult.slug),
        content: docResult.content,
        tokens: tokens(JSON.stringify(docResult)),
      };
      docCache.set(slug, entry);
      return entry;
    };

    let mainTokens = guidanceTokens;
    let twoPagesTokens = guidanceTokens;
    let failedDocFetches = 0;
    const fetchedPages: string[] = [];
    const mainContents: string[] = [];
    const twoPagesFetchedPages: string[] = [];
    const twoPagesContents: string[] = [];

    if (runMeasure2) {
      for (const slug of firstTwoSlugs) {
        const fetched = await fetchDoc(slug);
        mainTokens += fetched.tokens;
        if (!fetched.ok) {
          failedDocFetches++;
          continue;
        }
        fetchedPages.push(fetched.slug);
        mainContents.push(fetched.content);
      }

      for (const slug of twoPageSlugs) {
        const fetched = await fetchDoc(slug);
        twoPagesTokens += fetched.tokens;
        if (!fetched.ok) {
          if (!firstTwoSlugs.includes(slug)) failedDocFetches++;
          continue;
        }
        twoPagesFetchedPages.push(fetched.slug);
        twoPagesContents.push(fetched.content);
      }
    }

    const factsTotal = question.facts.length;
    const mainCombined = mainContents.join('\n\n');
    const missingFacts = runMeasure2
      ? question.facts.filter((fact) => !factMatches(mainCombined, fact))
      : [];
    const factsFound = runMeasure2 ? factsTotal - missingFacts.length : 0;
    const answerInReach = !runMeasure2 || factsTotal === 0 ? null : missingFacts.length === 0;

    const twoPagesCombined = twoPagesContents.join('\n\n');
    const twoPagesMissing = runMeasure2
      ? question.facts.filter((fact) => !factMatches(twoPagesCombined, fact))
      : [];
    const twoPagesAnswerInReach = !runMeasure2 || factsTotal === 0
      ? null
      : twoPagesMissing.length === 0;

    rows.push({
      ...await extras(question, guidance, find, factMatches),
      id: question.id,
      group: question.group,
      api: question.api,
      expectedPages: expectedNormalized,
      topThreePages,
      rightPage,
      fetchedPages,
      factsTotal,
      factsFound,
      missingFacts,
      answerInReach,
      tokens: mainTokens,
      twoPagesFetchedPages,
      twoPagesAnswerInReach,
      twoPagesTokens,
      failedDocFetches,
    });
  }

  const groupIds = [...new Set(rows.map((row) => row.group))].sort((a, b) => a - b);
  const byGroup: GroupRetrievalSummary[] = groupIds.map((group) => {
    const groupRows = rows.filter((row) => row.group === group);
    return {
      group,
      all: summarizeCohort(groupRows, measures),
      same: summarizeCohort(groupRows.filter((row) => row.api === 'same'), measures),
      changed: summarizeCohort(groupRows.filter((row) => row.api === 'changed'), measures),
    };
  });

  return {
    root: formatReportPath(snapshot.root),
    side: options.side,
    useRouteHints: options.useRouteHints,
    measures,
    all: summarizeCohort(rows, measures),
    same: summarizeCohort(rows.filter((row) => row.api === 'same'), measures),
    changed: summarizeCohort(rows.filter((row) => row.api === 'changed'), measures),
    byGroup,
    rows,
  };
}

/** Strip every path, question ID, fact, and row from a corpus result for private counts-only output. */
export function toCountsOnlyCorpusResult(result: CorpusEvalResult): CountsOnlyCorpusEvalResult {
  return {
    side: result.side,
    useRouteHints: result.useRouteHints,
    measures: result.measures,
    all: result.all,
    same: result.same,
    changed: result.changed,
    byGroup: result.byGroup,
  };
}

/** Dedicated counts-only entry point for private (held-out) question sets. */
export async function runPrivateCountsEval(options: {
  readonly oldSnapshot?: FrozenDocsSnapshot;
  readonly newSnapshot?: FrozenDocsSnapshot;
  readonly oldDir?: string;
  readonly newDir?: string;
  readonly questionsPath: string;
  readonly group?: number;
  readonly measures?: readonly (1 | 2)[];
}): Promise<CountsOnlyAgentEvalReport> {
  let questions: readonly DocQuestion[];
  try {
    questions = await loadQuestions(resolve(options.questionsPath), options.group);
  } catch {
    throw new Error('Private question input could not be loaded or validated.');
  }
  if (questions.length === 0) {
    throw new Error('Private question input contains no matching questions.');
  }

  const measures = options.measures ?? [1, 2];
  let oldWithoutHints: CountsOnlyCorpusEvalResult | undefined;
  let oldWithHints: CountsOnlyCorpusEvalResult | undefined;
  let newWithoutHints: CountsOnlyCorpusEvalResult | undefined;

  try {
    if (options.oldDir) {
      const oldSnapshot = options.oldSnapshot ?? await snapshotDocsRoot(options.oldDir);
      oldWithoutHints = toCountsOnlyCorpusResult(
        await evaluateCorpus({
          root: options.oldDir,
          snapshot: oldSnapshot,
          side: 'old',
          useRouteHints: false,
          questions,
          measures,
        }),
      );
      oldWithHints = toCountsOnlyCorpusResult(
        await evaluateCorpus({
          root: options.oldDir,
          snapshot: oldSnapshot,
          side: 'old',
          useRouteHints: true,
          questions,
          measures,
        }),
      );
    }
    if (options.newDir) {
      const newSnapshot = options.newSnapshot ?? await snapshotDocsRoot(options.newDir);
      newWithoutHints = toCountsOnlyCorpusResult(
        await evaluateCorpus({
          root: options.newDir,
          snapshot: newSnapshot,
          side: 'new',
          useRouteHints: false,
          questions,
          measures,
        }),
      );
    }
  } catch {
    throw new Error('Private evaluation failed while scoring the corpus.');
  }

  return {
    schemaVersion: 2,
    scorerVersion: AGENT_EVAL_SCORER_VERSION,
    tokenScope: AGENT_EVAL_TOKEN_SCOPE,
    questionCount: questions.length,
    ...(oldWithoutHints ? { oldWithoutHints } : {}),
    ...(oldWithHints ? { oldWithHints } : {}),
    ...(newWithoutHints ? { newWithoutHints } : {}),
  };
}

/** One question whose facts all appear on at least one page outside its expected page list. */
export interface FactAuditHit {
  readonly id: string;
  readonly expectedPages: readonly string[];
  readonly unexpectedPages: readonly string[];
  readonly facts: readonly DocFact[];
}

/** Public `--audit-facts` result for one corpus. */
export interface FactAuditReport {
  readonly schemaVersion: 1;
  readonly side: 'old' | 'new';
  readonly root: string;
  readonly questionsAudited: number;
  readonly questionsWithHits: number;
  readonly totalUnexpectedHits: number;
  readonly hits: readonly FactAuditHit[];
}

/** Sanitized counts-only `--audit-facts` result for private question sets. */
export interface CountsOnlyFactAuditReport {
  readonly schemaVersion: 1;
  readonly side: 'old' | 'new';
  readonly questionsAudited: number;
  readonly questionsWithHits: number;
  readonly totalUnexpectedHits: number;
}

/**
 * Find every page in `snapshot` that satisfies all `facts` of a question without being listed in
 * `question.pages[side]` (skipping corpus index files `llms` and `llms-full`).
 */
export function auditFactsAgainstCorpus(options: {
  readonly snapshot: FrozenDocsSnapshot;
  readonly side: 'old' | 'new';
  readonly questions: readonly DocQuestion[];
}): FactAuditReport {
  const hits: FactAuditHit[] = [];
  let questionsAudited = 0;
  let totalUnexpectedHits = 0;

  for (const question of options.questions) {
    if (question.facts.length === 0) continue;
    questionsAudited++;
    const expectedList = options.side === 'old' ? question.pages.old : question.pages.new;
    const expectedNormalized = expectedList.map(normalizeExpectedPage);
    const expectedSet = new Set(expectedNormalized);
    const unexpectedPages: string[] = [];

    for (const doc of options.snapshot.documents) {
      if (doc.slug === 'llms' || doc.slug === 'llms-full') continue;
      if (expectedSet.has(doc.slug)) continue;
      if (question.facts.every((fact) => factMatches(doc.content, fact))) {
        unexpectedPages.push(doc.slug);
      }
    }

    if (unexpectedPages.length > 0) {
      unexpectedPages.sort(compareCodePoints);
      totalUnexpectedHits += unexpectedPages.length;
      hits.push({
        id: question.id,
        expectedPages: expectedNormalized,
        unexpectedPages,
        facts: question.facts,
      });
    }
  }

  return {
    schemaVersion: 1,
    side: options.side,
    root: formatReportPath(options.snapshot.root),
    questionsAudited,
    questionsWithHits: hits.length,
    totalUnexpectedHits,
    hits,
  };
}

function formatSummaryLine(
  label: string,
  summary: RetrievalCohortSummary,
  measures: readonly (1 | 2)[],
): string {
  const parts: string[] = [];
  if (measures.includes(1)) {
    const rpPct = (summary.rightPageRate * 100).toFixed(1);
    const unavail = summary.unavailableQuestions > 0
      ? ` (${summary.unavailableQuestions} unavailable)`
      : '';
    parts.push(
      `right-page ${summary.rightPageHits}/${summary.comparableQuestions} (${rpPct}%)${unavail}`,
    );
  }
  if (measures.includes(2)) {
    const reachPct = (summary.answerInReachRate * 100).toFixed(1);
    const twoPct = (summary.twoPagesAnswerInReachRate * 100).toFixed(1);
    parts.push(
      `answer-in-reach ${summary.answerInReachHits}/${summary.reachEvaluated} (${reachPct}%, median ${summary.medianTokens} tokens)`,
    );
    parts.push(
      `twoPages ${summary.twoPagesAnswerInReachHits}/${summary.reachEvaluated} (${twoPct}%, median ${summary.twoPagesMedianTokens} tokens)`,
    );
  }
  if (summary.otherWordsTotal) {
    parts.push(`other words ${summary.otherWordsHits}/${summary.otherWordsTotal}`);
  }
  if (summary.recommendationTokens) {
    parts.push(`useful results ${(summary.usefulResults * 100).toFixed(1)}%`);
  }
  if (summary.firstResponseTotal) {
    parts.push(`first response ${summary.firstResponseHits}/${summary.firstResponseTotal}`);
  }
  if (summary.linksTotal) parts.push(`links ${summary.linksHits}/${summary.linksTotal}`);
  return `${label}: ${parts.join(', ')}`;
}

function formatFactLabel(fact: DocFact): string {
  return typeof fact === 'string' ? JSON.stringify(fact) : JSON.stringify([...fact]);
}

function printFailedRows(label: string, result: CorpusEvalResult): void {
  const failed = result.rows.filter(
    (row) => row.rightPage === false || row.answerInReach === false,
  );
  if (failed.length === 0) return;
  console.log(`Failed questions (${label}):`);
  for (const row of failed) {
    const pagesRead = result.measures.includes(2) ? row.fetchedPages : row.topThreePages;
    const pagesLabel = pagesRead.length > 0 ? pagesRead.join(', ') : '(none)';
    const missingLabel = row.missingFacts.length > 0
      ? row.missingFacts.map(formatFactLabel).join(', ')
      : '(none)';
    console.log(`  ${row.id} | pages: ${pagesLabel} | missing: ${missingLabel}`);
  }
}

function printHelp(): void {
  console.log(
    [
      'Evaluate documentation retrieval and answers on Markdown folders or embedded pages.',
      '',
      'Usage:',
      '  deno task docs:agent-eval --old <dir> [--new <dir>] [options]',
      '  deno task docs:agent-eval --counts-only --old <dir> [--new <dir>] --questions <private-dir> [--json]',
      '  deno task docs:agent-eval --audit-facts --old <dir> [--questions <path>] [--counts-only] [--json]',
      '',
      'Options:',
      '  --old <dir>          Baseline Markdown folder (evaluated with route hints off and on)',
      '  --embedded           Use the embedded release pages as the new set',
      '  --new <dir>          New Markdown folder (evaluated with route hints off)',
      '  --questions <path>   Question folder or JSON file (default: packages/mcp/benchmarks/questions)',
      '  --group <n>          Evaluate only group <n> (0 to 13)',
      '  --audit-facts        List pages outside pages.old/pages.new that match all facts of a question',
      '  --counts-only        Private mode: emit aggregate counts only and suppress paths, IDs, facts, and parser details',
      '  --measure <list>     1,2 runs offline. Add 3 to run the reader three times per question.',
      '  --runs <dir>         Store and resume runs here (default .llm/tmp/docs-reader)',
      '  --dry-run            Count pending model runs without calling the reader',
      '  --yes                Authorize more than 50 pending runs',
      '  --sample             Show one answer in five without grades',
      '  --hard               Ask the hard questions and let a second model mark decisions',
      '  --seed <n>           Order of the answers and statements in a marking (default: random, kept with the runs)',
      '  --tasks              Let the reader solve the tasks in a fresh project (same as --measure 4)',
      '  --without-docs       With --tasks: no documentation tools',
      '  --json               Print the report as JSON',
      '  --help, -h           Print this help',
    ].join('\n'),
  );
}

const DEFAULT_QUESTIONS_DIR = new URL('./questions', import.meta.url).pathname;

async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  // Select counts-only mode before parsing any question input so failures never leak private text.
  const countsOnly = args.includes('--counts-only') || args.includes('--private');
  const auditFacts = args.includes('--audit-facts');
  let oldDir: string | undefined;
  let newDir: string | undefined;
  let questionsPath = DEFAULT_QUESTIONS_DIR;
  let group: number | undefined;
  let json = false;
  let requestedMeasure = args.includes('--dry-run') || args.includes('--sample') ? '3' : '1,2';
  let dir = '.llm/tmp/docs-reader';
  let seed: number | undefined;
  const hard = args.includes('--hard');

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (
      arg === '--' || arg === '--counts-only' || arg === '--private' || arg === '--audit-facts'
    ) continue;
    if (['--yes', '--dry-run', '--sample', '--hard', '--without-docs'].includes(arg ?? '')) {
      continue;
    }
    if (arg === '--seed') {
      seed = Number(args[++i]);
      if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
        console.error('Pass a whole number from 0 to 4294967295 after --seed.');
        return 2;
      }
      continue;
    }
    if (arg === '--runs') {
      dir = args[++i] ?? '';
      if (!dir || dir.startsWith('--')) {
        console.error('Pass a folder after --runs.');
        return 2;
      }
      continue;
    }
    if (arg === '--embedded') newDir = ':embedded:';
    else if (arg === '--old') {
      oldDir = args[++i];
      if (!oldDir || oldDir.startsWith('--')) {
        console.error('Missing folder path after --old. Pass a Markdown directory.');
        return 2;
      }
    } else if (arg === '--new') {
      newDir = args[++i];
      if (!newDir || newDir.startsWith('--')) {
        console.error('Missing folder path after --new. Pass a Markdown directory.');
        return 2;
      }
    } else if (arg === '--questions') {
      questionsPath = args[++i] ?? '';
      if (!questionsPath || questionsPath.startsWith('--')) {
        console.error('Missing path after --questions. Pass a question folder or JSON file.');
        return 2;
      }
    } else if (arg === '--group') {
      const value = args[++i];
      const parsed = Number(value);
      if (value === undefined || !Number.isInteger(parsed) || parsed < 0 || parsed > 13) {
        console.error(
          `Invalid --group value ${JSON.stringify(value)}. Pass an integer from 0 to 13.`,
        );
        return 2;
      }
      group = parsed;
    } else if (arg === '--measure') {
      requestedMeasure = args[++i] ?? '';
      if (!requestedMeasure) {
        console.error('Missing value after --measure. Pass 1, 2, 1,2, 3, or 4.');
        return 2;
      }
    } else if (arg === '--tasks') {
      requestedMeasure = '4';
    } else if (arg === '--json') {
      json = true;
    } else {
      console.error(`Unknown option "${arg}". Run with --help to list valid options.`);
      return 2;
    }
  }

  if (args.includes('--embedded') && args.includes('--new')) {
    console.error('Choose --embedded or --new.');
    return 2;
  }
  if (auditFacts) {
    const targetDir = oldDir ?? newDir;
    const targetSide: 'old' | 'new' = oldDir ? 'old' : 'new';
    if (!targetDir) {
      console.error(
        'No documentation folder supplied. Pass --old <dir> or --new <dir> with --audit-facts.',
      );
      return 2;
    }
    if (countsOnly) {
      try {
        const questions = await loadQuestions(resolve(questionsPath), group);
        const snapshot = await snapshotDocsRoot(targetDir);
        const full = auditFactsAgainstCorpus({ snapshot, side: targetSide, questions });
        const summary: CountsOnlyFactAuditReport = {
          schemaVersion: 1,
          side: full.side,
          questionsAudited: full.questionsAudited,
          questionsWithHits: full.questionsWithHits,
          totalUnexpectedHits: full.totalUnexpectedHits,
        };
        if (json) {
          console.log(JSON.stringify(summary, null, 2));
        } else {
          console.log(
            `Fact audit (${summary.side}, counts-only): ${summary.questionsAudited} questions audited, ` +
              `${summary.questionsWithHits} with unexpected matches (${summary.totalUnexpectedHits} page hits).`,
          );
        }
        return 0;
      } catch {
        console.error('Private fact audit failed.');
        return 1;
      }
    }
    const questions = await loadQuestions(resolve(questionsPath), group);
    const snapshot = await snapshotDocsRoot(targetDir);
    const report = auditFactsAgainstCorpus({ snapshot, side: targetSide, questions });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `Fact audit (${report.side}, ${report.root}): ${report.questionsAudited} questions audited, ` +
          `${report.questionsWithHits} with unexpected matches (${report.totalUnexpectedHits} page hits).`,
      );
      for (const hit of report.hits) {
        console.log(`  ${hit.id}: ${hit.unexpectedPages.join(', ')}`);
      }
    }
    return 0;
  }

  const requestedParts = requestedMeasure.split(',').map((part) => part.trim()).filter(Boolean);
  for (const part of requestedParts) {
    if (!['1', '2', '3', '4'].includes(part)) {
      console.error(`Unknown measure "${part}". Use 1, 2, 3, or 4.`);
      return 2;
    }
  }
  const tasks = requestedParts.includes('4');
  if (tasks && (hard || requestedParts.length > 1)) {
    console.error('Run the tasks alone: --tasks with --old, --new, --embedded or --without-docs.');
    return 2;
  }
  const load = (file: string) =>
    import(new URL(`../../../.llm/tools/docs/${file}`, import.meta.url).href);
  if (tasks && args.includes('--without-docs')) {
    const { taskEval } = await load('task-eval.ts');
    console.log(JSON.stringify(
      await taskEval({
        tasks: AGENT_TASKS,
        dir,
        group,
        yes: args.includes('--yes'),
        dryRun: args.includes('--dry-run'),
      }),
      null,
      2,
    ));
    return 0;
  }

  if (!oldDir && !newDir) {
    console.error(
      'No documentation folder supplied. Pass --old <dir>, --new <dir>, or both. Run with --help for usage.',
    );
    return 2;
  }

  const measures: (1 | 2)[] = [];
  if (requestedParts.includes('1')) measures.push(1);
  if (requestedParts.includes('2')) measures.push(2);
  const oldSnapshot = oldDir ? await snapshotDocsRoot(oldDir) : undefined;
  const newSnapshot = newDir ? await snapshotDocsRoot(newDir) : undefined;
  const switches = {
    old: oldSnapshot,
    new: newSnapshot,
    corpusFromSnapshot,
    dir,
    dryRun: args.includes('--dry-run'),
    yes: args.includes('--yes'),
  };
  if (tasks) {
    const { taskEval } = await load('task-eval.ts');
    console.log(
      JSON.stringify(await taskEval({ ...switches, tasks: AGENT_TASKS, group }), null, 2),
    );
    return 0;
  }
  if (hard) {
    const path = questionsPath === DEFAULT_QUESTIONS_DIR
      ? join(DEFAULT_QUESTIONS_DIR, 'hard.json')
      : resolve(questionsPath);
    const questions = await loadHardQuestions(path, group);
    if (!questions.length) {
      throw new Error(
        'No hard question has all its groups complete. Check --questions and --group.',
      );
    }
    const { hardEval } = await load('hard-eval.ts');
    const report = await hardEval({
      ...switches,
      factMatches,
      hard: questions,
      seed,
      countsOnly,
      sample: args.includes('--sample'),
      guidance: (side: 'old' | 'new') =>
        guidanceFinder(offlineServer((side === 'old' ? oldSnapshot : newSnapshot)!, false)),
    });
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  let model;
  if (requestedParts.includes('3')) {
    const questions = await loadQuestions(resolve(questionsPath), group);
    if (!questions.length) throw new Error('No matching questions. Check --questions and --group.');
    const { modelEval } = await load('model-eval.ts');
    model = await modelEval({
      factMatches,
      corpusFromSnapshot,
      old: oldSnapshot,
      new: newSnapshot,
      questions,
      dir,
      countsOnly,
      dryRun: args.includes('--dry-run'),
      yes: args.includes('--yes'),
      sample: args.includes('--sample'),
    });
    if (!measures.length || args.includes('--dry-run') || args.includes('--sample')) {
      console.log(JSON.stringify(model, null, 2));
      return 0;
    }
    if (!json) console.log(JSON.stringify(model, null, 2));
  } else if (!measures.length || args.includes('--dry-run') || args.includes('--sample')) {
    console.error('Include measure 3 for reader runs.');
    return 2;
  }
  if (countsOnly) {
    try {
      const report = await runPrivateCountsEval({
        oldDir,
        oldSnapshot,
        newSnapshot,
        newDir,
        questionsPath,
        group,
        measures,
      });
      if (json) {
        console.log(JSON.stringify({ ...report, model }, null, 2));
      } else {
        console.log(`Evaluated ${report.questionCount} questions (counts-only).`);
        if (report.oldWithoutHints) {
          console.log(
            formatSummaryLine(
              'old (route hints off, all) ',
              report.oldWithoutHints.all,
              report.oldWithoutHints.measures,
            ),
          );
          console.log(
            formatSummaryLine(
              'old (route hints off, same)',
              report.oldWithoutHints.same,
              report.oldWithoutHints.measures,
            ),
          );
        }
        if (report.oldWithHints) {
          console.log(
            formatSummaryLine(
              'old (route hints on,  all) ',
              report.oldWithHints.all,
              report.oldWithHints.measures,
            ),
          );
          console.log(
            formatSummaryLine(
              'old (route hints on,  same)',
              report.oldWithHints.same,
              report.oldWithHints.measures,
            ),
          );
        }
        if (report.newWithoutHints) {
          console.log(
            formatSummaryLine(
              'new (route hints off, all) ',
              report.newWithoutHints.all,
              report.newWithoutHints.measures,
            ),
          );
          console.log(
            formatSummaryLine(
              'new (route hints off, same)',
              report.newWithoutHints.same,
              report.newWithoutHints.measures,
            ),
          );
        }
      }
      return 0;
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Private evaluation failed.');
      return 1;
    }
  }

  const questions = await loadQuestions(resolve(questionsPath), group);
  if (questions.length === 0) {
    console.error(
      `No questions loaded from ${
        formatReportPath(questionsPath)
      }. Check the path or --group filter.`,
    );
    return 1;
  }

  const oldWithoutHints = oldDir && oldSnapshot
    ? await evaluateCorpus({
      root: oldDir,
      snapshot: oldSnapshot,
      side: 'old',
      useRouteHints: false,
      questions,
      measures,
    })
    : undefined;
  const oldWithHints = oldDir && oldSnapshot
    ? await evaluateCorpus({
      root: oldDir,
      snapshot: oldSnapshot,
      side: 'old',
      useRouteHints: true,
      questions,
      measures,
    })
    : undefined;
  const newWithoutHints = newDir && newSnapshot
    ? await evaluateCorpus({
      root: newDir,
      snapshot: newSnapshot,
      side: 'new',
      useRouteHints: false,
      questions,
      measures,
    })
    : undefined;

  const report: AgentEvalReport = {
    schemaVersion: 2,
    scorerVersion: AGENT_EVAL_SCORER_VERSION,
    tokenScope: AGENT_EVAL_TOKEN_SCOPE,
    questionsSource: formatReportPath(questionsPath),
    questionCount: questions.length,
    ...(oldWithoutHints ? { oldWithoutHints } : {}),
    ...(oldWithHints ? { oldWithHints } : {}),
    ...(newWithoutHints ? { newWithoutHints } : {}),
  };

  if (json) {
    console.log(JSON.stringify({ ...report, model }, null, 2));
  } else {
    console.log(`Evaluated ${questions.length} questions from ${report.questionsSource}.`);
    if (oldWithoutHints) {
      console.log(
        formatSummaryLine('old (route hints off, all) ', oldWithoutHints.all, measures),
      );
      console.log(
        formatSummaryLine('old (route hints off, same)', oldWithoutHints.same, measures),
      );
      printFailedRows('old, route hints off', oldWithoutHints);
    }
    if (oldWithHints) {
      console.log(
        formatSummaryLine('old (route hints on,  all) ', oldWithHints.all, measures),
      );
      console.log(
        formatSummaryLine('old (route hints on,  same)', oldWithHints.same, measures),
      );
    }
    if (newWithoutHints) {
      console.log(
        formatSummaryLine('new (route hints off, all) ', newWithoutHints.all, measures),
      );
      console.log(
        formatSummaryLine('new (route hints off, same)', newWithoutHints.same, measures),
      );
      printFailedRows('new, route hints off', newWithoutHints);
    }
  }
  return 0;
}

if (import.meta.main) {
  try {
    Deno.exit(await main(Deno.args));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Evaluation failed.';
    const privateMode = Deno.args.includes('--counts-only') || Deno.args.includes('--private');
    console.error(
      privateMode && !/^\d+ model runs remain/.test(message)
        ? 'Private evaluation failed. Check the question set and documentation folders.'
        : message,
    );
    Deno.exit(1);
  }
}
