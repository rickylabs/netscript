import { join } from '@std/path';
import type {
  corpusFromSnapshot,
  DocQuestion,
  factMatches,
  FrozenDocsSnapshot,
} from '../../../packages/mcp/benchmarks/agent-eval.ts';
import { createDocsFlows } from '../../../packages/mcp/src/application/docs/docs-flows.ts';
import { createMcpServer } from '../../../packages/mcp/src/application/runner/mcp-server.ts';
import { commandReader, type Reader } from './reader.ts';
import { gradeAnswer } from './grade-answer.ts';

export interface Options {
  corpusFromSnapshot: typeof corpusFromSnapshot;
  factMatches: typeof factMatches;
  old?: FrozenDocsSnapshot;
  new?: FrozenDocsSnapshot;
  questions: readonly DocQuestion[];
  dir: string;
  dryRun?: boolean;
  yes?: boolean;
  countsOnly?: boolean;
  sample?: boolean;
  /** With `sample`: show one stored answer in this many. The default is 5. */
  every?: number;
}
interface Run {
  model: string;
  date: string;
  tokens: number;
  minutes: number;
  toolCalls: number;
  turns: number;
  history: unknown[];
  answer?: string;
}
const names = ['list_docs', 'search_docs', 'get_doc', 'find_guidance'];
export type Side = 'old' | 'new';

/** One stored answer of the reader. */
export interface StoredAnswer {
  side: Side;
  id: string;
  question: string;
  run: number;
  answer: string;
}

export async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return new Uint8Array(bytes).toHex();
}

/** The four documentation tools, served from one set of pages. */
export interface DocsTools {
  tools: { name: string; inputSchema: unknown; description: string }[];
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
}

export async function docsTools(
  snapshot: FrozenDocsSnapshot,
  build: typeof corpusFromSnapshot,
): Promise<DocsTools> {
  const server = createMcpServer({
    probe: { probe: () => Promise.resolve({ reachable: true, message: 'offline' }) },
    flows: createDocsFlows(build(snapshot, false)),
  });
  const list = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const tools =
    (list?.result?.tools as { name: string; inputSchema: unknown; description: string }[]).filter(
      (t) => names.includes(t.name),
    ).map(({ name, inputSchema, description }) => ({ name, inputSchema, description }));
  if (tools.length !== 4) {
    throw new Error(
      'tools/list must include all four documentation tools. Check the MCP registry.',
    );
  }
  return {
    tools,
    async call(name: string, args: Record<string, unknown>) {
      if (!names.includes(name)) return 'Unknown tool. Use a listed documentation tool.';
      const result = await server.handle({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      return result?.result?.structuredContent ?? result?.result?.content ??
        'Invalid input. Check the tool schema.';
    },
  };
}

async function complete(
  reader: Reader,
  docs: DocsTools,
  question: string,
  path: string,
  state: Run,
) {
  while (state.answer === undefined) {
    const start = performance.now();
    const prompt = JSON.stringify({
      question,
      tools: docs.tools,
      remaining: 6 - state.toolCalls,
      history: state.history,
      instructions:
        'Return only JSON. Request one tool with {"name":"find_guidance","arguments":{"intent":"..."}} or finish with {"answer":"Markdown with fenced TypeScript examples and exact commands"}. When remaining is zero, finish.',
    });
    const reply = await reader.turn(prompt);
    state.tokens += reply.tokens;
    state.turns++;
    let message;
    try {
      message = JSON.parse(reply.text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ''));
    } catch {
      message = { answer: reply.text };
    }
    if (typeof message?.name === 'string' && state.toolCalls < 6) {
      state.toolCalls++;
      const result = await docs.call(message.name, message.arguments ?? {});
      state.history.push({ name: message.name, arguments: message.arguments, result });
    } else if (typeof message?.answer === 'string' && message.answer.trim().length > 0) {
      state.answer = message.answer;
    } else {
      throw new Error(
        'docs_reader did not return a non-empty string answer after ' + state.toolCalls +
          ' tool calls. Re-run to retry this turn.',
      );
    }
    state.minutes += (performance.now() - start) / 60000;
    const temp = path + '.tmp';
    await Deno.writeTextFile(temp, JSON.stringify(state), { mode: 0o600 });
    await Deno.rename(temp, path);
  }
  return state.answer;
}

interface Mark {
  side: Side;
  id: string;
  group: number;
  api: DocQuestion['api'];
  run: number;
  tokens: number;
  minutes: number;
  toolCalls: number;
  turns: number;
  grade: Awaited<ReturnType<typeof gradeAnswer>>;
}
function totals(rows: Mark[]) {
  const hits = new Map<string, number>();
  let tokens = 0, minutes = 0, toolCalls = 0, turns = 0, correct = 0;
  for (const r of rows) {
    hits.set(r.id, (hits.get(r.id) ?? 0) + Number(r.grade.passed));
    tokens += r.tokens;
    minutes += r.minutes;
    toolCalls += r.toolCalls;
    turns += r.turns;
    if (r.grade.passed) correct++;
  }
  return {
    questions: hits.size,
    passed: [...hits.values()].filter((n) => n >= 2).length,
    runs: rows.length,
    correct,
    removed: rows.filter((r) => r.grade.removedNamesFound.length).length,
    tokens,
    minutes,
    toolCalls,
    turns,
    perCorrect: correct
      ? { tokens: tokens / correct, minutes: minutes / correct, toolCalls: toolCalls / correct }
      : null,
  };
}

export async function modelEval(
  o: Options,
  reader: Reader = commandReader(),
): Promise<Record<string, unknown>> {
  const jobs = [];
  let pending = 0;
  for (const side of ['old', 'new'] as const) {
    const snapshot = o[side];
    if (!snapshot) continue;
    const revision = side === 'old'
      ? 'baseline'
      : await digest(snapshot.documents.map((d) => [d.slug, d.content]));
    for (const q of o.questions) {
      if (side === 'old' && q.api === 'changed') continue;
      const key = await digest([reader.model, side, revision, q.id, q.question]);
      for (let run = 1; run <= 3; run++) {
        const path = join(o.dir, key + '-' + run + '.json');
        let state: Run | undefined;
        try {
          state = JSON.parse(await Deno.readTextFile(path));
        } catch (e) {
          if (!(e instanceof Deno.errors.NotFound)) throw e;
        }
        if (state?.answer === undefined) pending++;
        jobs.push({ path, side, q, state, run });
      }
    }
  }
  const plan = { model: reader.model, pending, stored: jobs.length - pending };
  if (o.sample && o.countsOnly) {
    throw new Error('--sample cannot be combined with --counts-only.');
  }
  if (o.dryRun) return plan;
  if (o.sample) {
    const samples: StoredAnswer[] = [];
    let storedCount = 0;
    for (const { side, q, state, run } of jobs) {
      if (state?.answer === undefined) continue;
      storedCount++;
      if ((storedCount - 1) % (o.every ?? 5) === 0) {
        samples.push({ side, id: q.id, question: q.question, run, answer: state.answer });
      }
    }
    return { samples };
  }
  if (pending > 50 && !o.yes) {
    throw new Error(pending + ' model runs remain. Pass --yes to start them.');
  }
  await Deno.mkdir(o.dir, { recursive: true, mode: 0o700 });
  const servers: Partial<Record<Side, DocsTools>> = {};
  const marks: Mark[] = [];
  for (const { path, side, q, state, run } of jobs) {
    const record = state ??
      {
        model: reader.model,
        date: new Date().toISOString(),
        tokens: 0,
        minutes: 0,
        toolCalls: 0,
        turns: 0,
        history: [],
      };
    const answer = state?.answer ??
      await complete(
        reader,
        servers[side] ??= await docsTools(o[side]!, o.corpusFromSnapshot),
        q.question,
        path,
        record,
      );
    const { tokens, minutes, toolCalls, turns } = record;
    marks.push({
      side,
      id: q.id,
      group: q.group,
      api: q.api,
      run,
      tokens,
      minutes,
      toolCalls,
      turns,
      grade: await gradeAnswer(q, answer, o.factMatches),
    });
  }
  const results = [...new Set(marks.map((m) => m.side + ':' + m.id))].map((key) => {
    const runs = marks.filter((m) => m.side + ':' + m.id === key);
    const { side, id, group, api } = runs[0]!;
    return { side, id, group, api, passed: totals(runs).passed === 1, runs };
  });
  const summaries = ['old', 'new'].filter((side) => o[side as Side]).map((side) => {
    const rows = marks.filter((m) => m.side === side);
    const byGroup = [...new Set(rows.map((r) => r.group))].map((group) => {
      const selected = rows.filter((r) => r.group === group);
      return {
        group,
        all: totals(selected),
        same: totals(selected.filter((r) => r.api === 'same')),
        changed: totals(selected.filter((r) => r.api === 'changed')),
      };
    });
    return {
      side,
      byGroup,
      all: totals(rows),
      same: totals(rows.filter((r) => r.api === 'same')),
      changed: totals(rows.filter((r) => r.api === 'changed')),
    };
  });
  return { ...plan, summaries, ...(o.countsOnly ? {} : { results }) };
}
