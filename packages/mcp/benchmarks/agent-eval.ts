/**
 * Evaluate how well a coding agent finds answers in one or two Markdown documentation folders.
 *
 * Usage:
 *   deno task docs:agent-eval --old <dir> [--new <dir>] [--questions <dir|file>] [--group <n>] [--json]
 *   deno task docs:agent-eval --measure 3 | --measure 4
 *
 * Measures 1 (right page) and 2 (answer in reach, with token counts) run offline through the MCP
 * server and FilesystemDocsCorpus. Both folders are measured with route hints off, and the old
 * folder is measured once more with route hints on. Measures 3 (model answers) and 4 (tasks) define
 * their data types and options here and report that they are not available yet.
 */
import { join, resolve } from '@std/path';
import { createDocsFlows } from '../src/application/docs/docs-flows.ts';
import { createMcpServer } from '../src/application/runner/mcp-server.ts';
import type { DocRetrievalResult } from '../src/domain/docs/doc-retrieval-contract.ts';
import { type DocsCorpusPort, normalizeDocsSlug } from '../src/domain/docs/docs-corpus-port.ts';
import type { GuidanceResult } from '../src/domain/docs/guidance-contract.ts';
import { FilesystemDocsCorpus } from '../src/infrastructure/filesystem-docs-corpus.ts';
import { tokens } from './doc-retrieval.ts';

/** One benchmark question shared by open and held-out sets. */
export interface DocQuestion {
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
  /** Strings that an answer needs: a symbol, a command, an option, an error code, a value. */
  readonly facts: readonly string[];
  /** Names that a correct answer for the release does not contain. */
  readonly removed: readonly string[];
  /** The answer contains code that has to compile on `next`. */
  readonly compile: boolean;
}

/** Per-question result for measures 1 (right page) and 2 (answer in reach). */
export interface QuestionRetrievalResult {
  readonly id: string;
  readonly group: number;
  readonly api: 'same' | 'changed';
  readonly expectedPages: readonly string[];
  readonly topThreePages: readonly string[];
  readonly rightPage: boolean;
  readonly fetchedPages: readonly string[];
  readonly factsTotal: number;
  readonly factsFound: number;
  readonly missingFacts: readonly string[];
  /** Null when `facts` is empty (for `changed` questions before the group starts). */
  readonly answerInReach: boolean | null;
  readonly tokens: number;
}

/** Aggregate summary over one cohort of questions. */
export interface RetrievalCohortSummary {
  readonly questions: number;
  readonly rightPageHits: number;
  readonly rightPageRate: number;
  readonly reachEvaluated: number;
  readonly answerInReachHits: number;
  readonly answerInReachRate: number;
  readonly medianTokens: number;
}

/** Per-group retrieval breakdown. */
export interface GroupRetrievalSummary {
  readonly group: number;
  readonly all: RetrievalCohortSummary;
  readonly same: RetrievalCohortSummary;
  readonly changed: RetrievalCohortSummary;
}

/** Complete measure 1 and 2 result for one corpus configuration. */
export interface CorpusEvalResult {
  readonly root: string;
  readonly side: 'old' | 'new';
  readonly useRouteHints: boolean;
  readonly all: RetrievalCohortSummary;
  readonly same: RetrievalCohortSummary;
  readonly changed: RetrievalCohortSummary;
  readonly byGroup: readonly GroupRetrievalSummary[];
  readonly rows: readonly QuestionRetrievalResult[];
}

/** Measure 3 (model answer) data format. Execution is not available yet. */
export interface ModelAnswerRun {
  readonly run: number;
  readonly toolCalls: number;
  readonly factsMatched: boolean;
  readonly removedNamesFound: readonly string[];
  readonly compiled: boolean | null;
  readonly passed: boolean;
  readonly tokens: number;
}

/** Measure 3 per-question result across three runs. */
export interface ModelQuestionResult {
  readonly id: string;
  readonly group: number;
  readonly api: 'same' | 'changed';
  readonly role: 'docs_reader';
  readonly runs: readonly ModelAnswerRun[];
  readonly passed: boolean;
}

/** Measure 3 report format. */
export interface ModelEvalReport {
  readonly schemaVersion: 1;
  readonly available: false;
  readonly message: string;
  readonly role: 'docs_reader';
  readonly maxToolCalls: 6;
  readonly runsPerQuestion: 3;
  readonly results: readonly ModelQuestionResult[];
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

/** Measure 4 per-run result. */
export interface AgentTaskRunResult {
  readonly taskId: AgentTaskDefinition['id'];
  readonly run: number;
  readonly toolCalls: number;
  readonly elapsedSeconds: number;
  readonly passed: boolean;
}

/** Measure 4 report format. */
export interface TaskEvalReport {
  readonly schemaVersion: 1;
  readonly available: false;
  readonly message: string;
  readonly tasks: readonly AgentTaskDefinition[];
  readonly runs: readonly AgentTaskRunResult[];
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

/** Combined output of `deno task docs:agent-eval`. */
export interface AgentEvalReport {
  readonly schemaVersion: 1;
  readonly questionsSource: string;
  readonly questionCount: number;
  readonly oldWithoutHints?: CorpusEvalResult;
  readonly oldWithHints?: CorpusEvalResult;
  readonly newWithoutHints?: CorpusEvalResult;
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

/** Load and validate question files from a directory or a single JSON file. */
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
      if (entry.isFile && entry.name.endsWith('.json')) {
        files.push(join(path, entry.name));
      }
    }
    files.sort();
  }

  const questions: DocQuestion[] = [];
  const seenIds = new Set<string>();
  for (const file of files) {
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
      if (seenIds.has(id)) {
        throw new Error(`${file}:1 Duplicate question id "${id}". Make every id unique.`);
      }
      seenIds.add(id);
      if (typeof item.group !== 'number' || !Number.isInteger(item.group)) {
        throw new Error(
          `${file}:1 Question "${id}" has group ${JSON.stringify(item.group)}. Use an integer.`,
        );
      }
      if (typeof item.question !== 'string' || !item.question.trim()) {
        throw new Error(
          `${file}:1 Question "${id}" has empty question text. Write the developer question.`,
        );
      }
      if (item.api !== 'same' && item.api !== 'changed') {
        throw new Error(
          `${file}:1 Question "${id}" has api ${
            JSON.stringify(item.api)
          }. Use "same" or "changed".`,
        );
      }
      const pages = item.pages as Record<string, unknown> | undefined;
      if (!pages || !Array.isArray(pages.old) || !Array.isArray(pages.new)) {
        throw new Error(
          `${file}:1 Question "${id}" needs pages.old and pages.new string arrays.`,
        );
      }
      if (!Array.isArray(item.facts) || !Array.isArray(item.removed)) {
        throw new Error(`${file}:1 Question "${id}" needs facts and removed string arrays.`);
      }
      if (typeof item.compile !== 'boolean') {
        throw new Error(
          `${file}:1 Question "${id}" has compile ${
            JSON.stringify(item.compile)
          }. Use true or false.`,
        );
      }
      const question: DocQuestion = {
        id,
        group: item.group,
        question: item.question,
        api: item.api,
        pages: {
          old: pages.old.map(String),
          new: pages.new.map(String),
        },
        facts: item.facts.map(String),
        removed: item.removed.map(String),
        compile: item.compile,
      };
      if (groupFilter === undefined || question.group === groupFilter) {
        questions.push(question);
      }
    }
  }
  return questions;
}

/** Freeze a FilesystemDocsCorpus snapshot so batch evaluation scans the filesystem once. */
async function frozenCorpus(root: string, useRouteHints: boolean): Promise<DocsCorpusPort> {
  const source = new FilesystemDocsCorpus({ root, useRouteHints });
  const documents = await source.snapshot();
  const index = new Map(documents.map((doc) => [doc.slug, doc]));
  return {
    list: () => Promise.resolve([...index.values()]),
    get: (slug) => {
      const normalized = normalizeDocsSlug(slug);
      const hit = index.get(normalized);
      return hit ? Promise.resolve(hit) : source.get(slug);
    },
    search: (query) => source.search(query),
    findGuidance: (intent) => source.findGuidance(intent),
  };
}

function summarizeCohort(rows: readonly QuestionRetrievalResult[]): RetrievalCohortSummary {
  const rightPageHits = rows.filter((row) => row.rightPage).length;
  const evaluatedReach = rows.filter((row) => row.answerInReach !== null);
  const answerInReachHits = evaluatedReach.filter((row) => row.answerInReach === true).length;
  return {
    questions: rows.length,
    rightPageHits,
    rightPageRate: rows.length ? rightPageHits / rows.length : 0,
    reachEvaluated: evaluatedReach.length,
    answerInReachHits,
    answerInReachRate: evaluatedReach.length ? answerInReachHits / evaluatedReach.length : 0,
    medianTokens: median(rows.map((row) => row.tokens)),
  };
}

/** Run measures 1 and 2 on one Markdown corpus directory using the live MCP server. */
export async function evaluateCorpus(options: {
  readonly root: string;
  readonly side: 'old' | 'new';
  readonly useRouteHints: boolean;
  readonly questions: readonly DocQuestion[];
}): Promise<CorpusEvalResult> {
  const corpus = await frozenCorpus(options.root, options.useRouteHints);
  const server = createMcpServer({
    probe: { probe: () => Promise.resolve({ reachable: true, message: 'offline' }) },
    flows: createDocsFlows(corpus),
  });

  const rows: QuestionRetrievalResult[] = [];
  for (const question of options.questions) {
    const guidanceResponse = await server.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'find_guidance', arguments: { intent: question.question } },
    });
    if (guidanceResponse?.error || guidanceResponse?.result?.isError) {
      throw new Error(`find_guidance failed for question "${question.id}".`);
    }
    const guidance = guidanceResponse!.result!.structuredContent as GuidanceResult;
    let totalTokens = tokens(JSON.stringify(guidance));

    const topThreePages = guidance.recommendations
      .slice(0, 3)
      .map((rec) => normalizeExpectedPage(rec.slug));
    const expectedList = options.side === 'old' ? question.pages.old : question.pages.new;
    const expectedNormalized = expectedList.map(normalizeExpectedPage);
    const expectedSet = new Set(expectedNormalized);
    const rightPage = expectedSet.size > 0 &&
      topThreePages.some((slug) => expectedSet.has(slug));

    // Fetch up to the first two distinct recommended pages through get_doc.
    const slugsToFetch: string[] = [];
    for (const rec of guidance.recommendations) {
      if (!slugsToFetch.includes(rec.slug)) slugsToFetch.push(rec.slug);
      if (slugsToFetch.length === 2) break;
    }

    const fetchedContents: string[] = [];
    const fetchedPages: string[] = [];
    for (const slug of slugsToFetch) {
      const docResponse = await server.handle({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'get_doc', arguments: { slug } },
      });
      if (docResponse?.error || docResponse?.result?.isError) continue;
      const docResult = docResponse!.result!.structuredContent as DocRetrievalResult;
      totalTokens += tokens(JSON.stringify(docResult));
      fetchedPages.push(normalizeExpectedPage(docResult.slug));
      fetchedContents.push(docResult.content);
    }

    const combined = fetchedContents.join('\n\n');
    const missingFacts = question.facts.filter((fact) => !combined.includes(fact));
    const factsTotal = question.facts.length;
    const factsFound = factsTotal - missingFacts.length;
    const answerInReach = factsTotal === 0 ? null : missingFacts.length === 0;

    rows.push({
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
      tokens: totalTokens,
    });
  }

  const groupIds = [...new Set(rows.map((row) => row.group))].sort((a, b) => a - b);
  const byGroup: GroupRetrievalSummary[] = groupIds.map((group) => {
    const groupRows = rows.filter((row) => row.group === group);
    return {
      group,
      all: summarizeCohort(groupRows),
      same: summarizeCohort(groupRows.filter((row) => row.api === 'same')),
      changed: summarizeCohort(groupRows.filter((row) => row.api === 'changed')),
    };
  });

  return {
    root: resolve(options.root),
    side: options.side,
    useRouteHints: options.useRouteHints,
    all: summarizeCohort(rows),
    same: summarizeCohort(rows.filter((row) => row.api === 'same')),
    changed: summarizeCohort(rows.filter((row) => row.api === 'changed')),
    byGroup,
    rows,
  };
}

/** Build the placeholder report for Measure 3 (model answers). */
export function unavailableModelReport(): ModelEvalReport {
  return {
    schemaVersion: 1,
    available: false,
    message:
      'Measure 3 (model answers with the docs_reader role) is not available yet. Run measures 1 and 2 with --old and --new.',
    role: 'docs_reader',
    maxToolCalls: 6,
    runsPerQuestion: 3,
    results: [],
  };
}

/** Build the placeholder report for Measure 4 (agent tasks). */
export function unavailableTaskReport(): TaskEvalReport {
  return {
    schemaVersion: 1,
    available: false,
    message:
      'Measure 4 (agent tasks T1 to T6) is not available yet. Run measures 1 and 2 with --old and --new.',
    tasks: AGENT_TASKS,
    runs: [],
  };
}

function formatSummaryLine(label: string, summary: RetrievalCohortSummary): string {
  const rpPct = (summary.rightPageRate * 100).toFixed(1);
  const reachPct = (summary.answerInReachRate * 100).toFixed(1);
  return `${label}: right-page ${summary.rightPageHits}/${summary.questions} (${rpPct}%), ` +
    `answer-in-reach ${summary.answerInReachHits}/${summary.reachEvaluated} (${reachPct}%), ` +
    `median tokens ${summary.medianTokens}`;
}

function printHelp(): void {
  console.log(
    [
      'Evaluate MCP documentation retrieval (measures 1 and 2) on one or two Markdown folders.',
      '',
      'Usage:',
      '  deno task docs:agent-eval --old <dir> [--new <dir>] [options]',
      '',
      'Options:',
      '  --old <dir>          Baseline Markdown folder (evaluated with route hints off and on)',
      '  --new <dir>          New Markdown folder (evaluated with route hints off)',
      '  --questions <path>   Question folder or JSON file (default: packages/mcp/benchmarks/questions)',
      '  --group <n>          Evaluate only group <n> (0 to 13)',
      '  --measure <list>     Measures to run: 1,2 (default), 3, 4 (3 and 4 are not available yet)',
      '  --tasks              Alias for --measure 4 (not available yet)',
      '  --json               Print the full report as JSON',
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

  let oldDir: string | undefined;
  let newDir: string | undefined;
  let questionsPath = DEFAULT_QUESTIONS_DIR;
  let group: number | undefined;
  let json = false;
  let requestedMeasure = '1,2';

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--old') {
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
        console.error('Missing value after --measure. Pass 1,2, 3, or 4.');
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

  const requestedParts = requestedMeasure.split(',').map((part) => part.trim()).filter(Boolean);
  for (const part of requestedParts) {
    if (!['1', '2', '3', '4'].includes(part)) {
      console.error(`Unknown measure "${part}". Use 1, 2, 3, or 4.`);
      return 2;
    }
  }
  if (requestedParts.includes('3')) {
    const report = unavailableModelReport();
    if (json) console.log(JSON.stringify(report, null, 2));
    else console.error(report.message);
    return 2;
  }
  if (requestedParts.includes('4')) {
    const report = unavailableTaskReport();
    if (json) console.log(JSON.stringify(report, null, 2));
    else console.error(report.message);
    return 2;
  }

  if (!oldDir && !newDir) {
    console.error(
      'No documentation folder supplied. Pass --old <dir>, --new <dir>, or both. Run with --help for usage.',
    );
    return 2;
  }

  const questions = await loadQuestions(resolve(questionsPath), group);
  if (questions.length === 0) {
    console.error(`No questions loaded from ${questionsPath}. Check the path or --group filter.`);
    return 1;
  }

  const oldWithoutHints = oldDir
    ? await evaluateCorpus({
      root: oldDir,
      side: 'old',
      useRouteHints: false,
      questions,
    })
    : undefined;
  const oldWithHints = oldDir
    ? await evaluateCorpus({
      root: oldDir,
      side: 'old',
      useRouteHints: true,
      questions,
    })
    : undefined;
  const newWithoutHints = newDir
    ? await evaluateCorpus({
      root: newDir,
      side: 'new',
      useRouteHints: false,
      questions,
    })
    : undefined;

  const report: AgentEvalReport = {
    schemaVersion: 1,
    questionsSource: resolve(questionsPath),
    questionCount: questions.length,
    ...(oldWithoutHints ? { oldWithoutHints } : {}),
    ...(oldWithHints ? { oldWithHints } : {}),
    ...(newWithoutHints ? { newWithoutHints } : {}),
  };

  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Evaluated ${questions.length} questions from ${questionsPath}.`);
    if (oldWithoutHints) {
      console.log(formatSummaryLine('old (route hints off, all) ', oldWithoutHints.all));
      console.log(formatSummaryLine('old (route hints off, same)', oldWithoutHints.same));
    }
    if (oldWithHints) {
      console.log(formatSummaryLine('old (route hints on,  all) ', oldWithHints.all));
      console.log(formatSummaryLine('old (route hints on,  same)', oldWithHints.same));
    }
    if (newWithoutHints) {
      console.log(formatSummaryLine('new (route hints off, all) ', newWithoutHints.all));
      console.log(formatSummaryLine('new (route hints off, same)', newWithoutHints.same));
    }
  }
  return 0;
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}
