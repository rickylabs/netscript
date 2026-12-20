import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import type { ChatClientEvent, ChatModelProviderPort } from '@netscript/ai/ports';
import { NetScriptChatProducerError } from '@netscript/fresh/ai';
import type { JobHandlerDefinition } from '@netscript/plugin-workers-core';
import { renderAssistant } from './rendered-assistant.ts';

interface RpcOptions {
  context: { signal: AbortSignal };
}

interface AnswerTurnPorts {
  turns: {
    claim(input: { turnId: string }, options: RpcOptions): Promise<unknown>;
    renew(
      input: { turnId: string; attempt: number },
      options: RpcOptions,
    ): Promise<{ active: boolean; stopped: boolean }>;
    finish(input: Record<string, unknown>, options: RpcOptions): Promise<{ finished: boolean }>;
  };
  notes: {
    search(
      input: { turnId: string; query: string; limit: number },
      options: RpcOptions,
    ): Promise<{ data: unknown[] }>;
    read(input: { turnId: string; noteId: string }, options: RpcOptions): Promise<unknown>;
  };
  tasks: {
    listForTurn(input: { turnId: string }, options: RpcOptions): Promise<{ data: unknown[] }>;
  };
  actions: {
    propose(input: Record<string, unknown>, options: RpcOptions): Promise<{ id: string }>;
  };
  stream: {
    write(
      input: { turnId: string; attempt: number; source: AsyncIterable<unknown> },
    ): Promise<void>;
  };
  resolveProvider: (modelId: string) => Promise<{ provider: ChatModelProviderPort; model: string }>;
}

interface RunAnswerOptions {
  signal: AbortSignal;
  renewIntervalMs?: number;
  renewTimeoutMs?: number;
  claimTtlMs?: number;
  streamDrainTimeoutMs?: number;
  finishRetryDelayMs?: number;
  finishRetryWindowMs?: number;
  cancelledFinishWindowMs?: number;
  now?: () => Date;
}

interface AnswerModule {
  runAnswerTurn(
    turnId: string,
    ports: AnswerTurnPorts,
    options: RunAnswerOptions,
  ): Promise<
    | { status: 'skipped'; turnStatus: string | null }
    | { status: 'lost-claim' }
    | { status: 'done' | 'stopped' | 'failed'; finished: boolean }
  >;
}

interface AnswerJobModule {
  createAnswerJob(
    ports: AnswerTurnPorts,
    options?: Omit<RunAnswerOptions, 'signal'>,
  ): JobHandlerDefinition<{ turnId: string }>;
}

interface ExpireJobModule {
  createExpireTurnsJob(ports: {
    turns: { expire(input: undefined, options: RpcOptions): Promise<{ expired: number }> };
  }): JobHandlerDefinition<Record<string, never>>;
}

interface StartTasksJobModule {
  createStartTasksJob(ports: {
    tasks: {
      startDue(
        input: undefined,
        options: RpcOptions,
      ): Promise<{ started: number; skippedBusy: number }>;
    };
  }): JobHandlerDefinition<Record<string, never>>;
}

interface ModelsModule {
  availableModels(
    env: Record<string, string | undefined>,
  ): readonly { id: string; provider: string }[];
}

interface TestModelModule {
  createTestModelProvider(
    options?: { wordDelayMs?: number; now?: () => Date },
  ): ChatModelProviderPort;
}

interface ContractModule {
  ProposeActionInputSchema: {
    safeParse(input: unknown): { success: boolean };
  };
}

const TURN_ID = '00000000-0000-4000-8000-000000000101';
const THREAD_ID = '00000000-0000-4000-8000-000000000102';
const ACTION_ID = '00000000-0000-4000-8000-000000000103';
const NOTE_ID = '00000000-0000-4000-8000-000000000201';

function memoryStream() {
  const writes: { turnId: string; attempt: number; events: unknown[] }[] = [];
  return {
    writes,
    stream: {
      async write(input: { turnId: string; attempt: number; source: AsyncIterable<unknown> }) {
        const events: unknown[] = [];
        for await (const event of input.source) events.push(event);
        writes.push({ turnId: input.turnId, attempt: input.attempt, events });
      },
    },
  };
}

function baseClaim(overrides: Record<string, unknown> = {}) {
  return {
    claimed: true,
    turnId: TURN_ID,
    threadId: THREAD_ID,
    model: 'local:test',
    attempt: 1,
    message: 'Hi',
    history: [],
    recentDecisions: [],
    ...overrides,
  };
}

Deno.test('models.ts returns only providers with keys, or the local test model when none are set', async () => {
  await using assistant = await renderAssistant();
  const { availableModels } = await assistant.load<ModelsModule>('ai/models.ts');
  assertEquals(availableModels({}).map((m) => m.id), ['local:test']);
  const withAnthropic = availableModels({ ANTHROPIC_API_KEY: 'sk-test' });
  assert(withAnthropic.length > 0);
  assert(withAnthropic.every((m) => m.provider === 'anthropic'));
  assertEquals(withAnthropic.some((m) => m.id === 'local:test'), false);
});

Deno.test('answer job handles test model rules, read tools, and changing tools without mutating state', async () => {
  await using assistant = await renderAssistant();
  const { createAnswerJob } = await assistant.load<AnswerJobModule>('workers/jobs/answer.ts');
  const { createTestModelProvider } = await assistant.load<TestModelModule>('ai/test-model.ts');

  const notes = [{
    id: NOTE_ID,
    title: 'Launch checklist',
    version: 1,
    createdAt: '2026-03-10T10:00:00.000Z',
    updatedAt: '2026-03-10T10:00:00.000Z',
  }];
  const proposed: Record<string, unknown>[] = [];
  const finished: Record<string, unknown>[] = [];
  const memStream = memoryStream();

  const runMessage = async (message: string) => {
    finished.length = 0;
    proposed.length = 0;
    memStream.writes.length = 0;
    const job = createAnswerJob({
      turns: {
        claim: () => Promise.resolve(baseClaim({ message })),
        renew: () => Promise.resolve({ active: true, stopped: false }),
        finish: (input) => {
          finished.push(input);
          return Promise.resolve({ finished: true });
        },
      },
      notes: {
        search: () => Promise.resolve({ data: notes }),
        read: () => Promise.reject(new Error('unused')),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
      actions: {
        propose: (input) => {
          proposed.push(input);
          return Promise.resolve({ id: ACTION_ID });
        },
      },
      stream: memStream.stream,
      resolveProvider: () =>
        Promise.resolve({
          provider: createTestModelProvider({
            wordDelayMs: 0,
            now: () => new Date('2026-03-10T10:00:00.000Z'),
          }),
          model: 'test',
        }),
    }, { renewIntervalMs: 0 });
    return await job({
      id: 'job-1',
      payload: { turnId: TURN_ID },
      signal: new AbortController().signal,
    });
  };

  // 1. Search rule calls search_notes and returns text + tool-call parts.
  const searchRes = await runMessage('Find notes about launch');
  assertEquals(searchRes.success, true);
  assertEquals(finished.length, 1);
  assertEquals(finished[0]?.status, 'done');
  const searchParts = finished[0]?.parts as { type: string; name?: string; state?: string }[];
  assertEquals(searchParts[0]?.type, 'tool-call');
  assertEquals(searchParts[0]?.name, 'search_notes');
  assertEquals(searchParts[0]?.state, 'done');
  assertEquals(searchParts[1]?.type, 'text');
  assertEquals(memStream.writes[0]?.turnId, TURN_ID);
  assertEquals(memStream.writes[0]?.attempt, 1);

  // 2. Note rule proposes save_note action; notes array stays untouched before decision.
  await runMessage('Save a note about the launch runbook');
  assertEquals(proposed.length, 1);
  assertEquals(proposed[0]?.toolName, 'save_note');
  assertEquals(notes.length, 1);
  const noteParts = finished[0]?.parts as { type: string; actionId?: string; state?: string }[];
  assertEquals(noteParts[0]?.actionId, ACTION_ID);
  assertEquals(noteParts[0]?.state, 'pending');

  // 3. Every day / tomorrow / task rule proposes plan_task action.
  await runMessage('Check launch blockers every day');
  assertEquals(proposed.length, 1);
  assertEquals(proposed[0]?.toolName, 'plan_task');

  // 4. Fallback returns Markdown explaining the local test model.
  await runMessage('Hello there');
  assertEquals(proposed.length, 0);
  const fallbackParts = finished[0]?.parts as { type: string; text?: string }[];
  assertEquals(fallbackParts.length, 1);
  assertStringIncludes(fallbackParts[0]?.text ?? '', 'local test model');
});

Deno.test('local test model does not claim a proposal succeeded or leak raw error text when a tool fails', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');
  const { createTestModelProvider } = await assistant.load<TestModelModule>('ai/test-model.ts');

  // A. Failing propose tool must NOT say it proposed a change and must NOT leak raw error text.
  {
    const finished: Record<string, unknown>[] = [];
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ message: 'Save a note about secrets' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: {
          propose: () => Promise.reject(new Error('INTERNAL_SQL_SECRET_TOKEN_991')),
        },
        stream: memoryStream().stream,
        resolveProvider: () =>
          Promise.resolve({
            provider: createTestModelProvider({ wordDelayMs: 0 }),
            model: 'test',
          }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );

    assertEquals(outcome, { status: 'done', finished: true });
    const parts = finished[0]?.parts as { type: string; text?: string }[];
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('');
    assertEquals(text.includes('I have proposed'), false);
    assertEquals(text.includes('INTERNAL_SQL_SECRET_TOKEN_991'), false);
    assertStringIncludes(text, 'could not be proposed');
  }

  // B. Failing read tool gets a plain sentence without raw error text.
  {
    const finished: Record<string, unknown>[] = [];
    await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ message: 'Search notes about launch' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.reject(new Error('INDEX_CORRUPT_SECRET_442')),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () =>
          Promise.resolve({
            provider: createTestModelProvider({ wordDelayMs: 0 }),
            model: 'test',
          }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );

    const parts = finished[0]?.parts as { type: string; text?: string }[];
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('');
    assertEquals(text.includes('INDEX_CORRUPT_SECRET_442'), false);
    assertStringIncludes(text, 'could not search');
  }
});

Deno.test('stream that never answers or fails with a non-stale error never loses the answer', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  const okProvider: ChatModelProviderPort = {
    id: 'ok',
    createChatClient: () => ({
      kind: 'text',
      name: 'ok',
      async *stream(): AsyncIterable<ChatClientEvent> {
        yield { type: 'text', delta: 'Saved despite stream.' };
        yield {
          type: 'finish',
          finishReason: 'stop',
          usage: { promptTokens: 10, completionTokens: 4, totalTokens: 14 },
        };
      },
    }),
  };

  // A. Stream that never resolves: model finishes, drain timeout elapses, answer is still saved.
  {
    const finished: Record<string, unknown>[] = [];
    const startedAt = Date.now();
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'ok:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: {
          write: () => new Promise<void>(() => {}),
        },
        resolveProvider: () => Promise.resolve({ provider: okProvider, model: 'm' }),
      },
      {
        signal: new AbortController().signal,
        renewIntervalMs: 0,
        streamDrainTimeoutMs: 40,
      },
    );

    assert(Date.now() - startedAt < 2_000);
    assertEquals(outcome, { status: 'done', finished: true });
    assertEquals(finished.length, 1);
    assertEquals(finished[0]?.status, 'done');
    assertEquals(finished[0]?.parts, [{ type: 'text', text: 'Saved despite stream.' }]);
  }

  // B. Stream that rejects with a non-stale error logs and still saves the completed answer.
  {
    const finished: Record<string, unknown>[] = [];
    const originalError = console.error;
    const logged: unknown[][] = [];
    console.error = (...args: unknown[]) => logged.push(args);
    try {
      const outcome = await runAnswerTurn(
        TURN_ID,
        {
          turns: {
            claim: () => Promise.resolve(baseClaim({ model: 'ok:m' })),
            renew: () => Promise.resolve({ active: true, stopped: false }),
            finish: (input) => {
              finished.push(input);
              return Promise.resolve({ finished: true });
            },
          },
          notes: {
            search: () => Promise.resolve({ data: [] }),
            read: () => Promise.reject(new Error('unused')),
          },
          tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
          actions: { propose: () => Promise.reject(new Error('unused')) },
          stream: {
            write: () => Promise.reject(new Error('stream host temporarily unreachable')),
          },
          resolveProvider: () => Promise.resolve({ provider: okProvider, model: 'm' }),
        },
        { signal: new AbortController().signal, renewIntervalMs: 0 },
      );

      assertEquals(outcome, { status: 'done', finished: true });
      assertEquals(finished.length, 1);
      assertEquals(finished[0]?.status, 'done');
      assertEquals(finished[0]?.parts, [{ type: 'text', text: 'Saved despite stream.' }]);
      assert(logged.length >= 1);
    } finally {
      console.error = originalError;
    }
  }
});

Deno.test('renewals failing until claim deadline stops model and stream with no text after', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  let modelAborted = false;
  let finishCalls = 0;
  let renewCalls = 0;
  let deadlineAt = 0;
  const textWriteTimes: number[] = [];

  const slowProvider: ChatModelProviderPort = {
    id: 'slow',
    createChatClient: () => ({
      kind: 'text',
      name: 'slow',
      async *stream(_req, opts): AsyncIterable<ChatClientEvent> {
        for (let i = 0; i < 30; i++) {
          if (opts?.signal?.aborted) {
            modelAborted = true;
            return;
          }
          yield { type: 'text', delta: `chunk-${i} ` };
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 15);
            opts?.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              modelAborted = true;
              resolve();
            }, { once: true });
          });
        }
        yield { type: 'finish', finishReason: 'stop' };
      },
    }),
  };

  const startedAt = Date.now();
  const claimTtlMs = 90;
  deadlineAt = startedAt + claimTtlMs;

  const outcome = await runAnswerTurn(
    TURN_ID,
    {
      turns: {
        claim: () => Promise.resolve(baseClaim({ model: 'slow:m' })),
        renew: () => {
          renewCalls += 1;
          return Promise.reject(new Error('renew transport down'));
        },
        finish: () => {
          finishCalls += 1;
          return Promise.resolve({ finished: false });
        },
      },
      notes: {
        search: () => Promise.resolve({ data: [] }),
        read: () => Promise.reject(new Error('unused')),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
      actions: { propose: () => Promise.reject(new Error('unused')) },
      stream: {
        async write({ source }) {
          for await (const event of source) {
            const typed = event as { type?: string };
            if (typed.type === 'TEXT_MESSAGE_CONTENT') {
              textWriteTimes.push(Date.now());
            }
          }
        },
      },
      resolveProvider: () => Promise.resolve({ provider: slowProvider, model: 'm' }),
    },
    {
      signal: new AbortController().signal,
      renewIntervalMs: 20,
      renewTimeoutMs: 15,
      claimTtlMs,
    },
  );

  assertEquals(outcome, { status: 'lost-claim' });
  assertEquals(modelAborted, true);
  assertEquals(finishCalls, 0);
  assert(renewCalls >= 1);
  // No text event reached the stream after the claim deadline passed.
  assert(textWriteTimes.every((ts) => ts <= deadlineAt + 20));
});

Deno.test('finish retries after a failure while renewing without re-calling the model, and respects finished: false', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  // A. finish fails once then succeeds; renewals stay active and model runs exactly once.
  {
    let modelCalls = 0;
    let finishCalls = 0;
    let renewsDuringFinish = 0;
    let modelDone = false;

    const provider: ChatModelProviderPort = {
      id: 'once',
      createChatClient: () => {
        modelCalls += 1;
        return {
          kind: 'text',
          name: 'once',
          async *stream(): AsyncIterable<ChatClientEvent> {
            yield { type: 'text', delta: 'Computed once.' };
            yield {
              type: 'finish',
              finishReason: 'stop',
              usage: { promptTokens: 5, completionTokens: 3, totalTokens: 8 },
            };
            modelDone = true;
          },
        };
      },
    };

    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'once:m' })),
          renew: () => {
            if (modelDone) renewsDuringFinish += 1;
            return Promise.resolve({ active: true, stopped: false });
          },
          finish: () => {
            finishCalls += 1;
            if (finishCalls === 1) return Promise.reject(new Error('transient finish error'));
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
      },
      {
        signal: new AbortController().signal,
        renewIntervalMs: 15,
        finishRetryDelayMs: 50,
      },
    );

    assertEquals(outcome, { status: 'done', finished: true });
    assertEquals(modelCalls, 1);
    assertEquals(finishCalls, 2);
    assert(renewsDuringFinish >= 1);
  }

  // B. finish returning finished: false reports lost-claim.
  {
    const provider: ChatModelProviderPort = {
      id: 'ok',
      createChatClient: () => ({
        kind: 'text',
        name: 'ok',
        async *stream(): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'Late' };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'ok:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: () => Promise.resolve({ finished: false }),
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );
    assertEquals(outcome, { status: 'lost-claim' });
  }
});

Deno.test('the output-token budget applies across all steps and finishReason length marks too-long keeping text', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  // A. Single call reporting finishReason: 'length' with plenty of budget left fails too-long
  // (distinguishes "provider said length" from "nothing was left").
  {
    const finished: Record<string, unknown>[] = [];
    const seenMaxTokens: (number | undefined)[] = [];
    const memStream = memoryStream();
    const lengthProvider: ChatModelProviderPort = {
      id: 'len',
      createChatClient: () => ({
        kind: 'text',
        name: 'len',
        async *stream(req): AsyncIterable<ChatClientEvent> {
          seenMaxTokens.push(req.options?.maxOutputTokens);
          yield { type: 'text', delta: 'Partial answer before cutoff' };
          yield {
            type: 'finish',
            finishReason: 'length',
            usage: { promptTokens: 40, completionTokens: 500, totalTokens: 540 },
          };
        },
      }),
    };

    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'len:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memStream.stream,
        resolveProvider: () => Promise.resolve({ provider: lengthProvider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );

    assertEquals(outcome, { status: 'failed', finished: true });
    assertEquals(seenMaxTokens, [16_000]);
    assertEquals(finished[0]?.status, 'failed');
    assertEquals(finished[0]?.errorReason, 'too-long');
    assertEquals(finished[0]?.parts, [{ type: 'text', text: 'Partial answer before cutoff' }]);
    assertEquals(finished[0]?.tokensOut, 500);
    const runError = memStream.writes[0]?.events.find(
      (e) => (e as { type?: string }).type === 'RUN_ERROR',
    ) as { message?: string } | undefined;
    assertEquals(
      runError?.message,
      'The answer reached its length or step limit. Try a shorter request.',
    );
  }

  // B. Multi-step call tracks remaining budget across steps and fails too-long when exhausted.
  {
    const finished: Record<string, unknown>[] = [];
    const seenMaxTokens: (number | undefined)[] = [];
    let step = 0;
    const multiStepProvider: ChatModelProviderPort = {
      id: 'multi',
      createChatClient: () => ({
        kind: 'text',
        name: 'multi',
        async *stream(req): AsyncIterable<ChatClientEvent> {
          seenMaxTokens.push(req.options?.maxOutputTokens);
          step += 1;
          if (step === 1) {
            yield {
              type: 'tool-call',
              toolCall: { id: 'tc-1', name: 'current_time', arguments: '{}' },
            };
            yield {
              type: 'finish',
              finishReason: 'tool-calls',
              usage: { promptTokens: 50, completionTokens: 12_000, totalTokens: 12_050 },
            };
            return;
          }
          yield { type: 'text', delta: 'Step two text' };
          yield {
            type: 'finish',
            finishReason: 'stop',
            usage: { promptTokens: 60, completionTokens: 4_000, totalTokens: 4_060 },
          };
        },
      }),
    };

    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'multi:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () => Promise.resolve({ provider: multiStepProvider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );

    assertEquals(outcome, { status: 'failed', finished: true });
    assertEquals(seenMaxTokens, [16_000, 4_000]);
    assertEquals(finished[0]?.status, 'failed');
    assertEquals(finished[0]?.errorReason, 'too-long');
    assertEquals(finished[0]?.tokensOut, 16_000);
    const parts = finished[0]?.parts as { type: string; text?: string }[];
    assertEquals(parts.some((p) => p.type === 'text' && p.text === 'Step two text'), true);
  }
});

Deno.test('agent loop enforces 60,000-char history budget across tool steps and caps tool results', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');
  const { ProposeActionInputSchema } = await assistant.load<ContractModule>(
    'contracts/versions/v1/assistant.contract.ts',
  );

  // 200-char note title fits inside the action title schema (point 16).
  const longNoteTitle = 'N'.repeat(200);
  assertEquals(
    ProposeActionInputSchema.safeParse({
      turnId: TURN_ID,
      attempt: 1,
      toolCallId: 'long-title',
      toolName: 'save_note',
      title: `Save note: ${longNoteTitle}`,
      input: { title: longNoteTitle, body: 'Body' },
    }).success,
    true,
  );

  // Two earlier exchanges (~28k chars each = ~56k total) fit initially, then a large read_note
  // tool result (truncated to 8,000 chars) + list_tasks (capped at 50 entries, 200-char messages)
  // forces step 2 to drop the oldest complete exchange (question + answer together).
  const stepMessages: { role: string; content: unknown }[][] = [];
  let step = 0;
  let capturedNoteJson = '';
  let capturedTasksJson = '';

  const toolCheckingProvider: ChatModelProviderPort = {
    id: 'budget',
    createChatClient: () => ({
      kind: 'text',
      name: 'budget',
      async *stream(req): AsyncIterable<ChatClientEvent> {
        stepMessages.push(req.messages.map((m) => ({ role: m.role, content: m.content })));
        step += 1;
        if (step === 1) {
          yield {
            type: 'tool-call',
            toolCall: {
              id: 'tc-read',
              name: 'read_note',
              arguments: JSON.stringify({ noteId: NOTE_ID }),
            },
          };
          yield {
            type: 'tool-call',
            toolCall: { id: 'tc-tasks', name: 'list_tasks', arguments: '{}' },
          };
          yield { type: 'finish', finishReason: 'tool-calls' };
          return;
        }
        const toolMsgs = req.messages.filter((m) => m.role === 'tool');
        capturedNoteJson = String(toolMsgs[0]?.content ?? '');
        capturedTasksJson = String(toolMsgs[1]?.content ?? '');
        yield { type: 'text', delta: 'Checked tools.' };
        yield { type: 'finish', finishReason: 'stop' };
      },
    }),
  };

  const hugeTasks = Array.from({ length: 60 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    threadId: THREAD_ID,
    title: `Task ${i + 1}`,
    message: `M${i}-` + 'x'.repeat(300),
    model: 'local:test',
    schedule: { kind: 'daily', timeOfDay: '09:00', timezone: 'UTC' },
    paused: false,
    nextRunAt: '2026-03-11T09:00:00.000Z',
    lastRunAt: null,
    createdAt: '2026-03-10T10:00:00.000Z',
    updatedAt: '2026-03-10T10:00:00.000Z',
  }));

  const outcome = await runAnswerTurn(
    TURN_ID,
    {
      turns: {
        claim: () =>
          Promise.resolve(baseClaim({
            model: 'budget:m',
            message: 'Inspect my big note and tasks',
            history: [
              {
                userMessage: 'OLDEST_Q ' + 'a'.repeat(13_000),
                parts: [{ type: 'text', text: 'OLDEST_A ' + 'b'.repeat(13_000) }],
                status: 'done',
                actions: [],
              },
              {
                userMessage: 'RECENT_Q ' + 'c'.repeat(13_000),
                parts: [{ type: 'text', text: 'RECENT_A ' + 'd'.repeat(13_000) }],
                status: 'done',
                actions: [],
              },
            ],
          })),
        renew: () => Promise.resolve({ active: true, stopped: false }),
        finish: () => Promise.resolve({ finished: true }),
      },
      notes: {
        search: () => Promise.resolve({ data: [] }),
        read: () =>
          Promise.resolve({
            id: NOTE_ID,
            title: 'Long note',
            body: 'Z'.repeat(12_000),
            version: 3,
            createdAt: '2026-03-10T10:00:00.000Z',
            updatedAt: '2026-03-10T10:00:00.000Z',
          }),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: hugeTasks }) },
      actions: { propose: () => Promise.reject(new Error('unused')) },
      stream: memoryStream().stream,
      resolveProvider: () => Promise.resolve({ provider: toolCheckingProvider, model: 'm' }),
    },
    { signal: new AbortController().signal, renewIntervalMs: 0 },
  );

  assertEquals(outcome, { status: 'done', finished: true });
  assertEquals(stepMessages.length, 2);

  // Step 1 kept both earlier exchanges (~52k chars).
  assert(stepMessages[0]!.some((m) => String(m.content).includes('OLDEST_Q')));
  assert(stepMessages[0]!.some((m) => String(m.content).includes('RECENT_Q')));

  // Step 2 dropped the ENTIRE oldest exchange (both OLDEST_Q and OLDEST_A) to stay within 60k,
  // while keeping RECENT_Q + RECENT_A and the entire current exchange with both tool results.
  const step2Texts = stepMessages[1]!.map((m) => String(m.content));
  assertEquals(step2Texts.some((t) => t.includes('OLDEST_Q')), false);
  assertEquals(step2Texts.some((t) => t.includes('OLDEST_A')), false);
  assertEquals(step2Texts.some((t) => t.includes('RECENT_Q')), true);
  assertEquals(step2Texts.some((t) => t.includes('RECENT_A')), true);
  assertEquals(stepMessages[1]!.filter((m) => m.role === 'tool').length, 2);

  // Point 6: read_note body truncated at 8,000 chars and marked truncated.
  const parsedNote = JSON.parse(capturedNoteJson) as {
    body: string;
    truncated?: boolean;
    totalCharacters?: number;
  };
  assertEquals(parsedNote.body.length, 8_000);
  assertEquals(parsedNote.truncated, true);
  assertEquals(parsedNote.totalCharacters, 12_000);

  // Point 6: list_tasks capped at 50 entries and 200-char messages.
  const parsedTasks = JSON.parse(capturedTasksJson) as {
    tasks: { message: string }[];
    total: number;
    truncated: boolean;
  };
  assertEquals(parsedTasks.tasks.length, 50);
  assertEquals(parsedTasks.total, 60);
  assertEquals(parsedTasks.truncated, true);
  assert(parsedTasks.tasks.every((t) => t.message.length <= 200));
});

Deno.test('answer job stops mid-stream keeping partial text, handles provider errors, lost claim and duplicates', async () => {
  await using assistant = await renderAssistant();
  const { createAnswerJob } = await assistant.load<AnswerJobModule>('workers/jobs/answer.ts');

  // A. Stop in the middle via renewal keeps text so far and finishes as stopped.
  {
    const finished: Record<string, unknown>[] = [];
    const memStream = memoryStream();
    let renewCount = 0;
    const slowProvider: ChatModelProviderPort = {
      id: 'slow',
      createChatClient: () => ({
        kind: 'text',
        name: 'slow',
        async *stream(_req, opts): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'First part ' };
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 250);
            opts?.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              resolve();
            }, { once: true });
          });
          if (opts?.signal?.aborted) return;
          yield { type: 'text', delta: 'Never reached' };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    const job = createAnswerJob({
      turns: {
        claim: () => Promise.resolve(baseClaim({ model: 'slow:model', message: 'Write a lot' })),
        renew: () => Promise.resolve({ active: true, stopped: ++renewCount >= 1 }),
        finish: (input) => {
          finished.push(input);
          return Promise.resolve({ finished: true });
        },
      },
      notes: {
        search: () => Promise.resolve({ data: [] }),
        read: () => Promise.reject(new Error('unused')),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
      actions: { propose: () => Promise.reject(new Error('unused')) },
      stream: memStream.stream,
      resolveProvider: () => Promise.resolve({ provider: slowProvider, model: 'model' }),
    }, { renewIntervalMs: 15 });

    await job({ id: 'stop-1', payload: { turnId: TURN_ID }, signal: new AbortController().signal });
    assertEquals(finished.length, 1);
    assertEquals(finished[0]?.status, 'stopped');
    assertEquals(finished[0]?.errorReason, null);
    assertEquals(finished[0]?.parts, [{ type: 'text', text: 'First part ' }]);
  }

  // B. Provider failure before first word and after first word redacts error text.
  for (const emitFirstWord of [false, true]) {
    const finished: Record<string, unknown>[] = [];
    const memStream = memoryStream();
    const failingProvider: ChatModelProviderPort = {
      id: 'broken',
      createChatClient: () => ({
        kind: 'text',
        name: 'broken',
        async *stream(): AsyncIterable<ChatClientEvent> {
          if (emitFirstWord) yield { type: 'text', delta: 'Started ' };
          throw new Error('Upstream secret key sk-do-not-leak failed');
        },
      }),
    };
    const job = createAnswerJob({
      turns: {
        claim: () => Promise.resolve(baseClaim({ model: 'broken:m' })),
        renew: () => Promise.resolve({ active: true, stopped: false }),
        finish: (input) => {
          finished.push(input);
          return Promise.resolve({ finished: true });
        },
      },
      notes: {
        search: () => Promise.resolve({ data: [] }),
        read: () => Promise.reject(new Error('unused')),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
      actions: { propose: () => Promise.reject(new Error('unused')) },
      stream: memStream.stream,
      resolveProvider: () => Promise.resolve({ provider: failingProvider, model: 'm' }),
    }, { renewIntervalMs: 0 });

    await job({ id: 'fail-1', payload: { turnId: TURN_ID }, signal: new AbortController().signal });
    assertEquals(finished.length, 1);
    assertEquals(finished[0]?.status, 'failed');
    assertEquals(finished[0]?.errorReason, 'provider');
    assertEquals(
      finished[0]?.parts,
      emitFirstWord ? [{ type: 'text', text: 'Started ' }] : [],
    );
    assertEquals(JSON.stringify(memStream.writes).includes('sk-do-not-leak'), false);
    assertEquals(JSON.stringify(finished).includes('sk-do-not-leak'), false);
  }

  // C. Lost claim (stale-epoch producer rejection) exits without calling finish.
  {
    let finishCalls = 0;
    const provider: ChatModelProviderPort = {
      id: 'ok',
      createChatClient: () => ({
        kind: 'text',
        name: 'ok',
        async *stream(): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'Hi' };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    const job = createAnswerJob({
      turns: {
        claim: () => Promise.resolve(baseClaim({ model: 'ok:m' })),
        renew: () => Promise.resolve({ active: true, stopped: false }),
        finish: () => {
          finishCalls += 1;
          return Promise.resolve({ finished: false });
        },
      },
      notes: {
        search: () => Promise.resolve({ data: [] }),
        read: () => Promise.reject(new Error('unused')),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
      actions: { propose: () => Promise.reject(new Error('unused')) },
      stream: {
        write: () =>
          Promise.reject(
            new NetScriptChatProducerError({
              kind: 'stale-epoch',
              producer: { id: `turn:${TURN_ID}`, epoch: 1 },
              message: 'Stale epoch',
              currentEpoch: 2,
            }),
          ),
      },
      resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
    }, { renewIntervalMs: 0 });

    const res = await job({
      id: 'stale-1',
      payload: { turnId: TURN_ID },
      signal: new AbortController().signal,
    });
    assertEquals(res.success, true);
    assertEquals(finishCalls, 0);
  }

  // D. Duplicate job arrival: second delivery sees claimed: false and never invokes the model.
  {
    let modelCalls = 0;
    let claimedOnce = false;
    const provider: ChatModelProviderPort = {
      id: 'once',
      createChatClient: () => {
        modelCalls += 1;
        return {
          kind: 'text',
          name: 'once',
          async *stream(): AsyncIterable<ChatClientEvent> {
            yield { type: 'text', delta: 'Done' };
            yield { type: 'finish', finishReason: 'stop' };
          },
        };
      },
    };
    const job = createAnswerJob({
      turns: {
        claim: () => {
          if (claimedOnce) return Promise.resolve({ claimed: false, status: 'running' });
          claimedOnce = true;
          return Promise.resolve(baseClaim({ model: 'once:m' }));
        },
        renew: () => Promise.resolve({ active: true, stopped: false }),
        finish: () => Promise.resolve({ finished: true }),
      },
      notes: {
        search: () => Promise.resolve({ data: [] }),
        read: () => Promise.reject(new Error('unused')),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
      actions: { propose: () => Promise.reject(new Error('unused')) },
      stream: memoryStream().stream,
      resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
    }, { renewIntervalMs: 0 });

    await job({ id: 'dup-1', payload: { turnId: TURN_ID }, signal: new AbortController().signal });
    await job({ id: 'dup-2', payload: { turnId: TURN_ID }, signal: new AbortController().signal });
    assertEquals(modelCalls, 1);
  }

  // E. Claim network failure propagates so the worker retries the job.
  {
    const job = createAnswerJob({
      turns: {
        claim: () => Promise.reject(new Error('service unreachable')),
        renew: () => Promise.resolve({ active: false, stopped: true }),
        finish: () => Promise.resolve({ finished: false }),
      },
      notes: {
        search: () => Promise.resolve({ data: [] }),
        read: () => Promise.reject(new Error('unused')),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
      actions: { propose: () => Promise.reject(new Error('unused')) },
      stream: memoryStream().stream,
      resolveProvider: () => Promise.reject(new Error('should not run')),
    }, { renewIntervalMs: 0 });

    await assertRejects(
      async () =>
        await job({
          id: 'net-1',
          payload: { turnId: TURN_ID },
          signal: new AbortController().signal,
        }),
      Error,
      'service unreachable',
    );
  }
});

Deno.test('end phase caps finish retries (60s normal, 10s cancelled) and stops renewals (point 1)', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  const okProvider: ChatModelProviderPort = {
    id: 'ok',
    createChatClient: () => ({
      kind: 'text',
      name: 'ok',
      async *stream(): AsyncIterable<ChatClientEvent> {
        yield { type: 'text', delta: 'Done.' };
        yield { type: 'finish', finishReason: 'stop' };
      },
    }),
  };

  // A. Normal end phase gives up after finishRetryWindowMs, stops renewals, emits no terminal event.
  {
    let renewCalls = 0;
    let finishCalls = 0;
    const memStream = memoryStream();
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'ok:m' })),
          renew: () => {
            renewCalls += 1;
            return Promise.resolve({ active: true, stopped: false });
          },
          finish: () => {
            finishCalls += 1;
            return Promise.reject(new Error('service down'));
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memStream.stream,
        resolveProvider: () => Promise.resolve({ provider: okProvider, model: 'm' }),
      },
      {
        signal: new AbortController().signal,
        renewIntervalMs: 20,
        finishRetryDelayMs: 25,
        finishRetryWindowMs: 110,
      },
    );

    assertEquals(outcome, { status: 'done', finished: false });
    assert(finishCalls >= 2);
    const renewsAtExit = renewCalls;
    await new Promise((r) => setTimeout(r, 60));
    assertEquals(renewCalls, renewsAtExit);
    const terminal = (memStream.writes[0]?.events ?? []).filter((e) => {
      const t = (e as { type?: string }).type;
      return t === 'RUN_FINISHED' || t === 'RUN_ERROR';
    });
    assertEquals(terminal, []);
  }

  // B. Job cancellation stops the model and caps finish retries to cancelledFinishWindowMs.
  {
    const controller = new AbortController();
    let modelAborted = false;
    let finishCalls = 0;
    const slowProvider: ChatModelProviderPort = {
      id: 'slow',
      createChatClient: () => ({
        kind: 'text',
        name: 'slow',
        async *stream(_req, opts): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'Partial ' };
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 2_000);
            opts?.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              modelAborted = true;
              resolve();
            }, { once: true });
          });
        },
      }),
    };

    const cancelTimer = setTimeout(() => controller.abort(new Error('worker shutdown')), 25);
    const startedAt = Date.now();
    try {
      const outcome = await runAnswerTurn(
        TURN_ID,
        {
          turns: {
            claim: () => Promise.resolve(baseClaim({ model: 'slow:m' })),
            renew: () => Promise.resolve({ active: true, stopped: false }),
            finish: () => {
              finishCalls += 1;
              return Promise.reject(new Error('still failing'));
            },
          },
          notes: {
            search: () => Promise.resolve({ data: [] }),
            read: () => Promise.reject(new Error('unused')),
          },
          tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
          actions: { propose: () => Promise.reject(new Error('unused')) },
          stream: memoryStream().stream,
          resolveProvider: () => Promise.resolve({ provider: slowProvider, model: 'm' }),
        },
        {
          signal: controller.signal,
          renewIntervalMs: 20,
          finishRetryDelayMs: 20,
          finishRetryWindowMs: 60_000,
          cancelledFinishWindowMs: 90,
        },
      );

      assertEquals(modelAborted, true);
      assertEquals(outcome, { status: 'failed', finished: false });
      assert(finishCalls >= 1);
      assert(Date.now() - startedAt < 2_000);
    } finally {
      clearTimeout(cancelTimer);
    }
  }
});

Deno.test('in the end phase renew returning active: false does not stop finish retries (point 2)', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  let finishCalls = 0;
  let sawInactiveRenew = false;
  const provider: ChatModelProviderPort = {
    id: 'ok',
    createChatClient: () => ({
      kind: 'text',
      name: 'ok',
      async *stream(): AsyncIterable<ChatClientEvent> {
        yield { type: 'text', delta: 'Already saved on server.' };
        yield { type: 'finish', finishReason: 'stop' };
      },
    }),
  };

  const outcome = await runAnswerTurn(
    TURN_ID,
    {
      turns: {
        claim: () => Promise.resolve(baseClaim({ model: 'ok:m' })),
        renew: () => {
          sawInactiveRenew = true;
          return Promise.resolve({ active: false, stopped: true });
        },
        finish: () => {
          finishCalls += 1;
          if (finishCalls === 1) return Promise.reject(new Error('response lost after commit'));
          return Promise.resolve({ finished: true });
        },
      },
      notes: {
        search: () => Promise.resolve({ data: [] }),
        read: () => Promise.reject(new Error('unused')),
      },
      tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
      actions: { propose: () => Promise.reject(new Error('unused')) },
      stream: memoryStream().stream,
      resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
    },
    {
      signal: new AbortController().signal,
      renewIntervalMs: 10,
      finishRetryDelayMs: 45,
    },
  );

  assertEquals(sawInactiveRenew, true);
  assertEquals(finishCalls, 2);
  assertEquals(outcome, { status: 'done', finished: true });
});

Deno.test('terminal stream event goes after finish answers, and lost claim sends no terminal event (point 3)', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  // A. Normal completion: RUN_FINISHED arrives strictly after finish resolves.
  {
    const timeline: string[] = [];
    const provider: ChatModelProviderPort = {
      id: 'ok',
      createChatClient: () => ({
        kind: 'text',
        name: 'ok',
        async *stream(): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'Hello' };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };

    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'ok:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: async () => {
            await new Promise((r) => setTimeout(r, 30));
            timeline.push('finish-resolved');
            return { finished: true };
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: {
          async write({ source }) {
            for await (const event of source) {
              const t = (event as { type?: string }).type;
              if (t === 'TEXT_MESSAGE_CONTENT' || t === 'RUN_FINISHED' || t === 'RUN_ERROR') {
                timeline.push(`stream:${t}`);
              }
            }
          },
        },
        resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );

    assertEquals(outcome, { status: 'done', finished: true });
    assert(timeline.indexOf('stream:TEXT_MESSAGE_CONTENT') < timeline.indexOf('finish-resolved'));
    assert(timeline.indexOf('finish-resolved') < timeline.indexOf('stream:RUN_FINISHED'));
  }

  // B. Provider error: RUN_ERROR arrives strictly after finish resolves.
  {
    const timeline: string[] = [];
    const broken: ChatModelProviderPort = {
      id: 'broken',
      createChatClient: () => ({
        kind: 'text',
        name: 'broken',
        async *stream(): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'Before boom' };
          throw new Error('provider boom');
        },
      }),
    };

    await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'broken:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: async () => {
            await new Promise((r) => setTimeout(r, 25));
            timeline.push('finish-resolved');
            return { finished: true };
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: {
          async write({ source }) {
            for await (const event of source) {
              const t = (event as { type?: string }).type;
              if (t === 'RUN_ERROR' || t === 'RUN_FINISHED') timeline.push(`stream:${t}`);
            }
          },
        },
        resolveProvider: () => Promise.resolve({ provider: broken, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );

    assertEquals(timeline, ['finish-resolved', 'stream:RUN_ERROR']);
  }

  // C. Lost claim (finish returns finished: false) sends NO terminal event.
  {
    const memStream = memoryStream();
    const provider: ChatModelProviderPort = {
      id: 'ok',
      createChatClient: () => ({
        kind: 'text',
        name: 'ok',
        async *stream(): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'Late' };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'ok:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: () => Promise.resolve({ finished: false }),
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memStream.stream,
        resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );
    assertEquals(outcome, { status: 'lost-claim' });
    const terminals = (memStream.writes[0]?.events ?? []).filter((e) => {
      const t = (e as { type?: string }).type;
      return t === 'RUN_FINISHED' || t === 'RUN_ERROR';
    });
    assertEquals(terminals, []);
  }
});

Deno.test('deadline is checked synchronously before starting writer/model and before each chunk (point 4)', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  // A. Claim returns after claimTtlMs has already passed: model and stream never start.
  {
    let currentMs = 1_000_000;
    let streamWrites = 0;
    let modelResolves = 0;
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => {
            currentMs += 31_000;
            return Promise.resolve(baseClaim({ model: 'ok:m' }));
          },
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: () => Promise.resolve({ finished: false }),
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: {
          write: () => {
            streamWrites += 1;
            return Promise.resolve();
          },
        },
        resolveProvider: () => {
          modelResolves += 1;
          return Promise.reject(new Error('must not resolve'));
        },
      },
      {
        signal: new AbortController().signal,
        renewIntervalMs: 0,
        claimTtlMs: 30_000,
        now: () => new Date(currentMs),
      },
    );
    assertEquals(outcome, { status: 'lost-claim' });
    assertEquals(streamWrites, 0);
    assertEquals(modelResolves, 0);
  }

  // B. Clock advances past deadline synchronously between chunks before any timer can fire.
  {
    let currentMs = 2_000_000;
    let finishCalls = 0;
    const streamedTexts: string[] = [];
    const provider: ChatModelProviderPort = {
      id: 'sync',
      createChatClient: () => ({
        kind: 'text',
        name: 'sync',
        async *stream(): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'before-deadline' };
          currentMs += 31_000;
          yield { type: 'text', delta: 'after-deadline' };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'sync:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: () => {
            finishCalls += 1;
            return Promise.resolve({ finished: false });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: {
          async write({ source }) {
            for await (const event of source) {
              const e = event as { type?: string; delta?: string };
              if (e.type === 'TEXT_MESSAGE_CONTENT' && e.delta) streamedTexts.push(e.delta);
            }
          },
        },
        resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
      },
      {
        signal: new AbortController().signal,
        renewIntervalMs: 0,
        claimTtlMs: 30_000,
        now: () => new Date(currentMs),
      },
    );
    assertEquals(outcome, { status: 'lost-claim' });
    assertEquals(finishCalls, 0);
    assertEquals(streamedTexts.includes('after-deadline'), false);
  }
});

Deno.test('provider without usage counts 1 token per 4 chars for both the saved usage and the budget (point 5)', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  // A. Normal reply without usage saves non-zero estimated tokensIn and tokensOut.
  {
    const finished: Record<string, unknown>[] = [];
    const noUsageProvider: ChatModelProviderPort = {
      id: 'nousage',
      createChatClient: () => ({
        kind: 'text',
        name: 'nousage',
        async *stream(): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'x'.repeat(400) };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'nousage:m', message: 'y'.repeat(200) })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () => Promise.resolve({ provider: noUsageProvider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );
    assertEquals(outcome, { status: 'done', finished: true });
    assert((finished[0]?.tokensIn as number) >= 50);
    assertEquals(finished[0]?.tokensOut, 100);
  }

  // B. Long output without usage (64,400 characters are 16,100 tokens) fails too-long.
  {
    const finished: Record<string, unknown>[] = [];
    const longNoUsageProvider: ChatModelProviderPort = {
      id: 'longnousage',
      createChatClient: () => ({
        kind: 'text',
        name: 'longnousage',
        async *stream(): AsyncIterable<ChatClientEvent> {
          yield { type: 'text', delta: 'w'.repeat(64_400) };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'longnousage:m' })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () => Promise.resolve({ provider: longNoUsageProvider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );
    assertEquals(outcome, { status: 'failed', finished: true });
    assertEquals(finished[0]?.errorReason, 'too-long');
    assertEquals(finished[0]?.tokensOut, 16_100);
    assertEquals(finished[0]?.parts, [{ type: 'text', text: 'w'.repeat(64_400) }]);
  }
});

Deno.test('oversized current exchange (> 60,000 chars) skips model call and fails too-long keeping text (point 6)', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');

  // A. Step 0 oversized user message + system prompt -> 0 model calls.
  {
    let streamCalls = 0;
    const finished: Record<string, unknown>[] = [];
    const provider: ChatModelProviderPort = {
      id: 'never',
      createChatClient: () => ({
        kind: 'text',
        name: 'never',
        async *stream(): AsyncIterable<ChatClientEvent> {
          streamCalls += 1;
          yield { type: 'text', delta: 'should never run' };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () =>
            Promise.resolve(baseClaim({ model: 'never:m', message: 'q'.repeat(60_000) })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );
    assertEquals(streamCalls, 0);
    assertEquals(outcome, { status: 'failed', finished: true });
    assertEquals(finished[0]?.errorReason, 'too-long');
    assertEquals(finished[0]?.parts, []);
  }

  // B. Step 0 text + tool calls push current exchange > 60,000 -> step 1 never calls model, keeps text.
  {
    let streamCalls = 0;
    const finished: Record<string, unknown>[] = [];
    const provider: ChatModelProviderPort = {
      id: 'grow',
      createChatClient: () => ({
        kind: 'text',
        name: 'grow',
        async *stream(): AsyncIterable<ChatClientEvent> {
          streamCalls += 1;
          yield { type: 'text', delta: 'Checking note first.' };
          yield {
            type: 'tool-call',
            toolCall: {
              id: 'tc-big',
              name: 'read_note',
              arguments: JSON.stringify({ noteId: NOTE_ID }),
            },
          };
          yield {
            type: 'finish',
            finishReason: 'tool-calls',
            usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
          };
        },
      }),
    };
    const outcome = await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ model: 'grow:m', message: 'm'.repeat(55_000) })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () =>
            Promise.resolve({
              id: NOTE_ID,
              title: 'Big',
              body: 'b'.repeat(8_000),
              version: 1,
              createdAt: '2026-03-10T10:00:00.000Z',
              updatedAt: '2026-03-10T10:00:00.000Z',
            }),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () => Promise.resolve({ provider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );
    assertEquals(streamCalls, 1);
    assertEquals(outcome, { status: 'failed', finished: true });
    assertEquals(finished[0]?.errorReason, 'too-long');
    const parts = finished[0]?.parts as { type: string; text?: string }[];
    assertEquals(parts[0], { type: 'text', text: 'Checking note first.' });
  }
});

Deno.test('recentDecisions go into the system prompt, never into the user message or test model rules (point 7)', async () => {
  await using assistant = await renderAssistant();
  const { runAnswerTurn } = await assistant.load<AnswerModule>('ai/answer.ts');
  const { createTestModelProvider } = await assistant.load<TestModelModule>('ai/test-model.ts');

  const recentDecisions = [{
    id: ACTION_ID,
    toolName: 'save_note',
    title: 'Save note: find every day task',
    status: 'done',
    resultText: 'Created note.',
  }];

  // A. Inspect provider request: decisions are in request.system, user message is verbatim.
  {
    let seenSystem = '';
    let seenUserMessage = '';
    const spyProvider: ChatModelProviderPort = {
      id: 'spy',
      createChatClient: () => ({
        kind: 'text',
        name: 'spy',
        async *stream(req): AsyncIterable<ChatClientEvent> {
          seenSystem = req.system ?? '';
          seenUserMessage = String(req.messages.at(-1)?.content ?? '');
          yield { type: 'text', delta: 'Noted.' };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    };
    await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () =>
            Promise.resolve(baseClaim({ model: 'spy:m', message: 'Hello there', recentDecisions })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: () => Promise.resolve({ finished: true }),
        },
        notes: {
          search: () => Promise.resolve({ data: [] }),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: { propose: () => Promise.reject(new Error('unused')) },
        stream: memoryStream().stream,
        resolveProvider: () => Promise.resolve({ provider: spyProvider, model: 'm' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );
    assertStringIncludes(seenSystem, 'Recent decisions:');
    assertStringIncludes(seenSystem, 'Save note: find every day task');
    assertEquals(seenUserMessage, 'Hello there');
  }

  // B. Local test model reads only the user message ("Hello there"), ignoring decision keywords.
  {
    let proposeCalls = 0;
    const finished: Record<string, unknown>[] = [];
    await runAnswerTurn(
      TURN_ID,
      {
        turns: {
          claim: () => Promise.resolve(baseClaim({ message: 'Hello there', recentDecisions })),
          renew: () => Promise.resolve({ active: true, stopped: false }),
          finish: (input) => {
            finished.push(input);
            return Promise.resolve({ finished: true });
          },
        },
        notes: {
          search: () => Promise.reject(new Error('must not search')),
          read: () => Promise.reject(new Error('unused')),
        },
        tasks: { listForTurn: () => Promise.resolve({ data: [] }) },
        actions: {
          propose: () => {
            proposeCalls += 1;
            return Promise.reject(new Error('must not propose'));
          },
        },
        stream: memoryStream().stream,
        resolveProvider: () =>
          Promise.resolve({ provider: createTestModelProvider({ wordDelayMs: 0 }), model: 'test' }),
      },
      { signal: new AbortController().signal, renewIntervalMs: 0 },
    );
    assertEquals(proposeCalls, 0);
    const parts = finished[0]?.parts as { type: string; text?: string }[];
    assertStringIncludes(parts[0]?.text ?? '', 'local test model');
  }
});

Deno.test('expire-turns and start-tasks jobs forward cancellation cleanly', async () => {
  await using assistant = await renderAssistant();
  const { createExpireTurnsJob } = await assistant.load<ExpireJobModule>(
    'workers/jobs/expire-turns.ts',
  );
  const { createStartTasksJob } = await assistant.load<StartTasksJobModule>(
    'workers/jobs/start-tasks.ts',
  );

  const expire = createExpireTurnsJob({
    turns: { expire: () => Promise.resolve({ expired: 2 }) },
  });
  const startTasks = createStartTasksJob({
    tasks: { startDue: () => Promise.resolve({ started: 1, skippedBusy: 1 }) },
  });

  const expRes = await expire({ id: 'e1', payload: {}, signal: new AbortController().signal });
  const taskRes = await startTasks({ id: 't1', payload: {}, signal: new AbortController().signal });
  assertEquals(expRes.success, true);
  assertEquals(taskRes.success, true);

  const cancelled = new Error('cancelled');
  await assertRejects(
    async () => await expire({ id: 'e2', payload: {}, signal: AbortSignal.abort(cancelled) }),
    Error,
    'cancelled',
  );
  await assertRejects(
    async () => await startTasks({ id: 't2', payload: {}, signal: AbortSignal.abort(cancelled) }),
    Error,
    'cancelled',
  );
});
