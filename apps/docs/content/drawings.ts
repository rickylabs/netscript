/**
 * The drawings of the pages with their data.
 *
 * A figure names its drawing in a note, such as `<!-- drawing: crash -->`. The times and answers
 * come from the receipt of a run in `docs/content/_data/runs/`, so a drawing shows what happened.
 */
import { join } from '@std/path';
import { type Choices, readThemes, STARTERS, type Theme, THEME_COUNT } from './choices.ts';
import { colourLines } from './code/lines.ts';
import type { CodeView } from './code/model.ts';
import { pageAddress } from './links.ts';
import type { Block, Page } from './page.ts';
import type { PassContext } from './site.ts';

/** One request of the run, as the form shows it and as the API answers it. */
export interface Answer {
  readonly label: string;
  readonly email: string;
  readonly status: number;
  readonly form:
    | { readonly result: 'not sent' }
    | { readonly result: 'error'; readonly message: string }
    | { readonly result: 'opened'; readonly page: string };
  readonly response: CodeView;
}

/** Seconds since the request, as the figure writes them. */
export interface CrashTimes {
  /** When the first worker began. */
  readonly started: string;
  readonly killed: string;
  /** How long nothing happened. */
  readonly gap: string;
  readonly claimed: string;
  readonly finished: string;
  readonly lease: string;
}

export interface OrderState {
  readonly status: string;
  readonly fulfilment: string;
  /** How many of the steps are done. */
  readonly done: number;
  readonly button: string;
}

export interface Order {
  readonly order: string;
  readonly total: string;
  readonly steps: readonly string[];
  readonly before: OrderState;
  readonly after: OrderState;
}

export interface Benchmark {
  readonly measure: string;
  readonly values: readonly {
    readonly name: string;
    readonly value: number;
    readonly own?: boolean;
  }[];
}

export const architectureFigures = {
  'service-placement': 'Service placement',
  operation: 'An operation in four files',
  'failure-windows': 'Two failure windows',
  'plugin-install': 'Installing a plugin',
  'polyglot-task': 'Running a polyglot task',
  'chat-resume': 'Resuming an AI conversation',
  'request-trace': 'Following a request',
  layers: 'Dependency layers',
  'identity-flow': 'Session lifecycle',
  'render-flow': 'Render layers',
} as const;

export type ArchitectureFigure = keyof typeof architectureFigures;

export interface RequestTrace {
  traceId: string;
  spans: { service: string; request: string; start: string; end: string }[];
}

export type ArchitectureDrawing =
  & { name: 'architecture' }
  & (
    | { figure: 'request-trace'; trace: RequestTrace }
    | { figure: Exclude<ArchitectureFigure, 'request-trace'> }
  );

export type Drawing =
  | ArchitectureDrawing
  | { readonly name: 'answers'; readonly answers: readonly Answer[] }
  | {
    readonly name: 'themes';
    readonly themes: readonly Theme[];
    readonly count: number;
    /** Folder of the pictures and address of the theme builder. */
    readonly pictures: string;
    readonly builder: string;
  }
  | { readonly name: 'placement'; readonly place: 'inside' | 'own' }
  | { readonly name: 'crash'; readonly times: CrashTimes; readonly receiver: string }
  | { readonly name: 'order'; readonly order: Order }
  | { readonly name: 'benchmark'; readonly benchmark: Benchmark };

type Reader = (
  read: <T>(path: string) => Promise<T>,
  context: PassContext,
  option: string | undefined,
) => Promise<Drawing>;

/** The answer that the page shows first. */
export const FIRST_ANSWER = 409;

const READERS: Readonly<Record<string, Reader>> = {
  answers: async (read) => {
    const { answers } = await read<{ answers: readonly RecordedAnswer[] }>('runs/invite.json');
    return {
      name: 'answers',
      answers: answers.map(({ body, ...answer }) => ({
        ...answer,
        response: response(answer.status, body),
      })),
    };
  },
  themes: async (read, context) => ({
    name: 'themes',
    themes: readThemes(await read('themes.json')),
    count: THEME_COUNT,
    pictures: new URL('themes/', context.baseUrl).pathname,
    builder: context.generatedKeys?.has('create') || context.planned.create === undefined
      ? pageAddress(context.baseUrl, 'create')
      : new URL(context.planned.create.slice(1), context.currentSiteUrl).href,
  }),
  placement: (_read, _context, option) =>
    Promise.resolve({ name: 'placement', place: option === 'inside' ? 'inside' : 'own' }),
  crash: async (read, _context, option = 'Email API') => ({
    name: 'crash',
    times: crashTimes(await read('runs/crash.json')),
    receiver: option,
  }),
  order: async (read) => ({ name: 'order', order: await read('runs/order.json') }),
  benchmark: async (read) => ({
    name: 'benchmark',
    benchmark: await read('runs/benchmark.json'),
  }),
};

type RecordedAnswer = Omit<Answer, 'response'> & { readonly body: Record<string, unknown> };

interface CrashRun {
  readonly invited: string;
  readonly started: string;
  readonly killed: string;
  readonly claimed: string;
  readonly finished: string;
  readonly leaseSeconds: number;
}

/** Read the data of every drawing, and the lists of the commands that offer a choice. */
export async function readDrawings(
  pages: readonly Page[],
  context: PassContext,
): Promise<readonly Page[]> {
  const folder = join(context.repoRoot, context.contentDir, '_data');
  const read = async <T>(path: string): Promise<T> =>
    JSON.parse(await Deno.readTextFile(join(folder, path)));

  const readBlock = async (page: Page, block: Block): Promise<Block> => {
    const { drawing, choices } = block.notes;
    if (choices) return { ...block, part: { choices: await readChoices(choices, read) } };
    if (!drawing) return block;
    // "crash, Mail server" passes an option to the drawing.
    const [name, option] = drawing.split(/,\s*/);
    if (Object.hasOwn(architectureFigures, name)) {
      const figure = name as ArchitectureFigure;
      const drawing: ArchitectureDrawing = figure === 'request-trace'
        ? { name: 'architecture', figure, trace: await read('runs/request-trace.json') }
        : { name: 'architecture', figure };
      return { ...block, part: { drawing } };
    }
    const reader = READERS[name];
    if (reader) return { ...block, part: { drawing: await reader(read, context, option) } };
    context.problems.add(
      page.file,
      block.line,
      `The site has no drawing "${name}". Use one of ${Object.keys(READERS).join(', ')}.`,
    );
    return block;
  };
  return await Promise.all(pages.map(async (page) => ({
    ...page,
    blocks: await Promise.all(page.blocks.map((block) => readBlock(page, block))),
  })));
}

async function readChoices(
  note: string,
  read: <T>(path: string) => Promise<T>,
): Promise<Choices> {
  const themes = readThemes(await read('themes.json'));
  return note.includes('starter') ? { starters: STARTERS, themes } : { themes };
}

/** Seconds between the times of one day, such as "14:40:03.909". */
export function crashTimes(run: CrashRun): CrashTimes {
  const at = (time: string) => {
    const [hours, minutes, seconds] = time.split(':').map(Number);
    return hours * 3600 + minutes * 60 + seconds;
  };
  const since = (time: string) => at(time) - at(run.invited);
  return {
    started: `${since(run.started).toFixed(2)} s`,
    killed: `${since(run.killed).toFixed(2)} s`,
    gap: `${(at(run.claimed) - at(run.killed)).toFixed(1)} s`,
    claimed: `${since(run.claimed).toFixed(2)} s`,
    finished: `${since(run.finished).toFixed(2)} s`,
    lease: `${run.leaseSeconds} s`,
  };
}

/** The answer as a code block. Its fields are on their own lines, and a nested value is on one. */
function response(status: number, body: Record<string, unknown>): CodeView {
  const fields = Object.entries(body).map(([name, value]) => `  "${name}": ${inline(value)}`);
  const lines = colourLines(`{\n${fields.join(',\n')}\n}`, 'json');
  return {
    type: 'files',
    id: `answer-${status}`,
    cards: [],
    files: [{
      kind: 'file',
      name: 'Response',
      language: 'json',
      lines: lines.map((tokens) => ({ tokens })),
    }],
  };
}

function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const fields = Object.entries(value).map(([name, field]) => `"${name}": ${inline(field)}`);
  return `{ ${fields.join(', ')} }`;
}
