import { assert, assertEquals, assertRejects } from '@std/assert';
import {
  AGENT_TASKS,
  type DocQuestion,
  evaluateCorpus,
  factMatches,
  loadQuestions,
  median,
  normalizeExpectedPage,
  runPrivateCountsEval,
  singleFactMatches,
} from '../benchmarks/agent-eval.ts';
import { tokens } from '../benchmarks/doc-retrieval.ts';
import { EmbeddedDocsCorpus } from '../src/infrastructure/embedded-docs-corpus.ts';
import { FilesystemDocsCorpus } from '../src/infrastructure/filesystem-docs-corpus.ts';

Deno.test('normalizeExpectedPage strips anchors, slashes and index suffixes', () => {
  assertEquals(normalizeExpectedPage('/guides/jobs/run-a-job/#retry'), 'guides/jobs/run-a-job');
  assertEquals(normalizeExpectedPage('/'), 'index');
  assertEquals(normalizeExpectedPage('guides/jobs/index.md'), 'guides/jobs');
});

Deno.test('median handles empty, odd and even arrays', () => {
  assertEquals(median([]), 0);
  assertEquals(median([30, 10, 20]), 20);
  assertEquals(median([40, 10, 30, 20]), 25);
});

Deno.test('factMatches enforces token boundaries and supports prose alternatives', () => {
  const noise = '# Animals\n\nAnimals monkey router cat123.\n';
  assertEquals(singleFactMatches(noise, 'key'), false);
  assertEquals(singleFactMatches(noise, 'route'), false);
  assertEquals(singleFactMatches(noise, 't1'), false);
  assertEquals(singleFactMatches('Use key and route with tier t1.', 'key'), true);
  assertEquals(singleFactMatches('Use key and route with tier t1.', 'route'), true);
  assertEquals(singleFactMatches('Use key and route with tier t1.', 't1'), true);

  // Retain literal punctuation in method calls, flags, and paths.
  assertEquals(singleFactMatches('defineTask("x").runtime("python")', '.runtime('), true);
  assertEquals(singleFactMatches('netscript ui:apply --preset cupertino', '--preset'), true);
  assertEquals(singleFactMatches('Visit /api/docs to inspect.', '/api/docs'), true);
  assertEquals(singleFactMatches('Visit /api/docs-v2 to inspect.', '/api/docs'), false);

  // Prose alternative arrays accept any matching equivalent, case-insensitively across line wraps.
  assertEquals(factMatches('Start with a Static\nsite first.', ['static site', 'prototype']), true);
  assertEquals(
    factMatches('Use a full distributed mesh.', ['static site', 'short-lived prototype']),
    false,
  );
});

Deno.test('evaluateCorpus scores measure 1, absent facts, unavailable old pages, and A/A/A/B twoPages', async () => {
  const root = await Deno.makeTempDir();
  try {
    // Page A has three sections matching "alpha widget" so positions 1, 2, 3 are all A.
    await Deno.writeTextFile(
      `${root}/page-a.md`,
      '# Alpha widget overview\n\n' +
        '## Alpha widget setup\n\nAlpha widget setup alpha widget setup alpha widget.\n\n' +
        '## Alpha widget config\n\nAlpha widget config alpha widget config alpha widget.\n\n' +
        '## Alpha widget notes\n\nAlpha widget notes alpha widget notes alpha widget.\n',
    );
    // Page B has the unique fact token and ranks behind Page A's three sections (position 4).
    await Deno.writeTextFile(
      `${root}/page-b.md`,
      '# Widget details\n\n## Alpha widget secret\n\nAlpha widget requires token `SECRET_ALPHA_TOKEN`.\n',
    );
    // Four single-section pages to test exact rank-3 hit vs rank-4 miss.
    await Deno.writeTextFile(
      `${root}/rank-1.md`,
      '# Zeta one\n\nZeta zeta zeta zeta zeta.\n',
    );
    await Deno.writeTextFile(
      `${root}/rank-2.md`,
      '# Zeta two\n\nZeta zeta zeta zeta.\n',
    );
    await Deno.writeTextFile(
      `${root}/rank-3.md`,
      '# Zeta three\n\nZeta zeta zeta.\n',
    );
    await Deno.writeTextFile(
      `${root}/rank-4.md`,
      '# Zeta four\n\nZeta.\n',
    );

    const questions: DocQuestion[] = [
      {
        id: 'q-aaab',
        group: 0,
        question: 'alpha widget',
        api: 'same',
        pages: { old: ['page-b'], new: ['page-b'] },
        facts: ['SECRET_ALPHA_TOKEN'],
        removed: [],
        compile: false,
      },
      {
        id: 'q-absent-fact',
        group: 0,
        question: 'alpha widget setup',
        api: 'same',
        pages: { old: ['page-a'], new: ['page-a'] },
        facts: ['NONEXISTENT_FACT_XYZ'],
        removed: [],
        compile: false,
      },
      {
        id: 'q-rank3-hit',
        group: 1,
        question: 'zeta',
        api: 'same',
        pages: { old: ['rank-3'], new: ['rank-3'] },
        facts: ['Zeta'],
        removed: [],
        compile: false,
      },
      {
        id: 'q-rank4-miss',
        group: 1,
        question: 'zeta',
        api: 'same',
        pages: { old: ['rank-4'], new: ['rank-4'] },
        facts: ['Zeta'],
        removed: [],
        compile: false,
      },
      {
        id: 'q-unavailable',
        group: 13,
        question: 'upgrade to next release',
        api: 'changed',
        pages: { old: [], new: ['upgrade'] },
        facts: [],
        removed: [],
        compile: false,
      },
    ];

    const res = await evaluateCorpus({
      root,
      side: 'old',
      useRouteHints: false,
      questions,
    });

    // A/A/A/B: top 3 are all page-a; main fetches only page-a once (misses fact); twoPages reaches page-b (hits fact).
    const aaab = res.rows.find((r) => r.id === 'q-aaab')!;
    assertEquals(aaab.topThreePages, ['page-a', 'page-a', 'page-a']);
    assertEquals(aaab.rightPage, false);
    assertEquals(aaab.fetchedPages, ['page-a']);
    assertEquals(aaab.answerInReach, false);
    assertEquals(aaab.twoPagesFetchedPages, ['page-a', 'page-b']);
    assertEquals(aaab.twoPagesAnswerInReach, true);
    assert(aaab.twoPagesTokens > aaab.tokens);

    // Absent fact must fail answerInReach even when rightPage is true.
    const absent = res.rows.find((r) => r.id === 'q-absent-fact')!;
    assertEquals(absent.rightPage, true);
    assertEquals(absent.answerInReach, false);
    assertEquals(absent.missingFacts, ['NONEXISTENT_FACT_XYZ']);

    // Rank 3 is a rightPage hit; rank 4 is a rightPage miss.
    const rank3 = res.rows.find((r) => r.id === 'q-rank3-hit')!;
    const rank4 = res.rows.find((r) => r.id === 'q-rank4-miss')!;
    assertEquals(rank3.rightPage, true);
    assertEquals(rank4.rightPage, false);

    // Unavailable old page is null, excluded from comparableQuestions.
    const unavail = res.rows.find((r) => r.id === 'q-unavailable')!;
    assertEquals(unavail.rightPage, null);
    assertEquals(res.all.unavailableQuestions, 1);
    assertEquals(res.all.comparableQuestions, 4);

    // Measure 1 only skips get_doc calls.
    const m1Only = await evaluateCorpus({
      root,
      side: 'old',
      useRouteHints: false,
      questions: [questions[0]!],
      measures: [1],
    });
    assertEquals(m1Only.rows[0]?.fetchedPages, []);
    assertEquals(m1Only.rows[0]?.answerInReach, null);
    assertEquals(m1Only.all.reachEvaluated, 0);
    assert(tokens('SECRET_ALPHA_TOKEN') >= 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('loadQuestions validates strict schema and rejects non-strings, blank facts, and empty same-API facts', async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      `${dir}/bad-coerce.json`,
      JSON.stringify([
        {
          id: 'g00-bad',
          group: 0,
          question: 'Valid question',
          api: 'same',
          pages: { old: ['guide'], new: ['guides/x'] },
          facts: [123],
          removed: [],
          compile: false,
        },
      ]),
    );
    await assertRejects(() => loadQuestions(`${dir}/bad-coerce.json`), Error, 'non-empty string');

    await Deno.writeTextFile(
      `${dir}/empty-same.json`,
      JSON.stringify([
        {
          id: 'g00-empty',
          group: 0,
          question: 'Valid question',
          api: 'same',
          pages: { old: ['guide'], new: ['guides/x'] },
          facts: [],
          removed: [],
          compile: false,
        },
      ]),
    );
    await assertRejects(() => loadQuestions(`${dir}/empty-same.json`), Error, 'no facts');
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('counts-only private mode suppresses paths, IDs, facts, and parser errors with canary checks', async () => {
  const root = await Deno.makeTempDir();
  const privateDir = `${root}/CANARY_DIR_991`;
  const docsDir = `${root}/docs`;
  try {
    await Deno.mkdir(privateDir, { recursive: true });
    await Deno.mkdir(docsDir, { recursive: true });
    await Deno.writeTextFile(`${docsDir}/one.md`, '# Guide\n\n## Topic\n\nPlain text only.\n');
    await Deno.writeTextFile(
      `${privateDir}/g00.json`,
      JSON.stringify([
        {
          id: 'CANARY_ID_992',
          group: 0,
          question: 'CANARY_QUESTION_993',
          api: 'same',
          pages: { old: ['one'], new: ['guides/one'] },
          facts: ['CANARY_FACT_994'],
          removed: [],
          compile: false,
        },
      ]),
    );

    const report = await runPrivateCountsEval({
      oldDir: docsDir,
      questionsPath: privateDir,
    });
    const serialized = JSON.stringify(report);
    for (
      const canary of [
        'CANARY_DIR_991',
        'CANARY_ID_992',
        'CANARY_QUESTION_993',
        'CANARY_FACT_994',
        '"rows"',
      ]
    ) {
      assert(!serialized.includes(canary), `private report leaked ${canary}`);
    }
    assertEquals(report.questionCount, 1);

    // CLI subprocess check: duplicate ID and malformed JSON must not leak canaries in stdout or stderr.
    const dupFile = `${privateDir}/dup.json`;
    await Deno.writeTextFile(
      dupFile,
      JSON.stringify([
        {
          id: 'CANARY_DUP_995',
          group: 0,
          question: 'First',
          api: 'same',
          pages: { old: ['one'], new: ['guides/one'] },
          facts: ['CANARY_FACT_994'],
          removed: [],
          compile: false,
        },
        {
          id: 'CANARY_DUP_995',
          group: 0,
          question: 'Second',
          api: 'same',
          pages: { old: ['one'], new: ['guides/one'] },
          facts: ['CANARY_FACT_994'],
          removed: [],
          compile: false,
        },
      ]),
    );
    const script = new URL('../benchmarks/agent-eval.ts', import.meta.url).pathname;
    const dupProc = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--counts-only',
        '--old',
        docsDir,
        '--questions',
        dupFile,
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(dupProc.code, 1);
    const dupCombined = new TextDecoder().decode(dupProc.stdout) +
      new TextDecoder().decode(dupProc.stderr);
    for (const canary of ['CANARY_DIR_991', 'CANARY_DUP_995', 'CANARY_FACT_994']) {
      assert(!dupCombined.includes(canary), `duplicate error leaked ${canary}: ${dupCombined}`);
    }

    const badJsonFile = `${privateDir}/bad.json`;
    await Deno.writeTextFile(badJsonFile, '{ "CANARY_BAD_JSON_996": ');
    const badProc = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--counts-only',
        '--old',
        docsDir,
        '--questions',
        badJsonFile,
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(badProc.code, 1);
    const badCombined = new TextDecoder().decode(badProc.stdout) +
      new TextDecoder().decode(badProc.stderr);
    for (const canary of ['CANARY_DIR_991', 'CANARY_BAD_JSON_996']) {
      assert(!badCombined.includes(canary), `parse error leaked ${canary}: ${badCombined}`);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('benchmark:docs rejects conflicting --root and --embedded options', async () => {
  const script = new URL('../benchmarks/doc-retrieval.ts', import.meta.url).pathname;
  const proc = await new Deno.Command(Deno.execPath(), {
    args: ['run', '--no-lock', '--allow-read', script, '--root', '.', '--embedded'],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertEquals(proc.code, 2);
  assert(new TextDecoder().decode(proc.stderr).includes('not both'));
});

Deno.test('measure 4 has six tasks with the same limits', () => {
  assertEquals(AGENT_TASKS.map((t) => t.id), ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']);
  assert(AGENT_TASKS.every((t) => t.maxToolCalls === 40 && t.timeoutMinutes === 30));
});

Deno.test('open benchmark questions have 8 valid entries per group across g00 to g13', async () => {
  const dir = new URL('../benchmarks/questions', import.meta.url).pathname;
  const questions = await loadQuestions(dir);
  assertEquals(questions.length, 112);
  for (let group = 0; group <= 13; group++) {
    const groupQuestions = questions.filter((q) => q.group === group);
    assertEquals(groupQuestions.length, 8, `group ${group} must have 8 open questions`);
  }
  for (const question of questions) {
    // Same-API questions require facts; changed-API questions may be pending (empty) or completed.
    if (question.api === 'same') {
      assert(question.facts.length > 0, `${question.id}: same question must list facts`);
    }
    assert(question.pages.new.length > 0, `${question.id}: must list expected new pages`);
  }
});

Deno.test('same-API open questions reject five unrelated technical pages', async () => {
  const dir = new URL('../benchmarks/questions', import.meta.url).pathname;
  const questions = await loadQuestions(dir);
  const unrelatedPages: ReadonlyArray<{ name: string; content: string }> = [
    {
      name: 'http-router-notes',
      content:
        '# HTTP routing notes\n\nConfigure a small router with path parameters, status codes like 200 and 404, ' +
        'headers, middleware, cookies, and JSON responses. Keep handlers stateless and test routes locally.\n',
    },
    {
      name: 'sql-indexing-guide',
      content:
        '# SQL indexing guide\n\nUse B-tree and GIN indexes on tables with foreign keys, composite keys, ' +
        'transactions, and query plans. Run EXPLAIN ANALYZE before changing a schema migration.\n',
    },
    {
      name: 'css-layout-primer',
      content:
        '# CSS layout primer\n\nCombine flexbox, grid tracks, custom properties, responsive breakpoints, ' +
        'and focus rings. Keep color contrast readable across light and dark palettes.\n',
    },
    {
      name: 'container-networking',
      content:
        '# Container networking\n\nAttach services to a user-defined bridge network, expose ports explicitly, ' +
        'configure DNS aliases, and run health checks with timeouts and restart limits.\n',
    },
    {
      name: 'typescript-style-guide',
      content:
        '# TypeScript style guide\n\nPrefer readonly interfaces, discriminated unions, explicit return types ' +
        'on exported functions, and strict compiler checks across workspace modules.\n',
    },
  ];

  const falsePasses: string[] = [];
  for (const question of questions) {
    if (question.api !== 'same') continue;
    for (const page of unrelatedPages) {
      if (question.facts.every((fact) => factMatches(page.content, fact))) {
        falsePasses.push(`${question.id} matched ${page.name}`);
      }
    }
  }
  assertEquals(falsePasses, [], `Unrelated pages matched answer keys: ${falsePasses.join(', ')}`);
});

Deno.test('g02-q02 rejects cron and queue pages while matching workflow schedule(message, delay)', async () => {
  const dir = new URL('../benchmarks/questions', import.meta.url).pathname;
  const questions = await loadQuestions(dir);
  const g02q02 = questions.find((q) => q.id === 'g02-q02');
  assert(g02q02, 'g02-q02 must exist');

  // Excerpt representative of data-persistence/kv-queues-cron and data-persistence/how-to/queue-kv-cron.
  const cronPage = '# KV, queues, and cron\n\n' +
    'Use createCronScheduler to schedule(job, cron) recurring tasks. Each scheduled run executes ' +
    'through the scheduler without durable workflow state.\n';
  assertEquals(
    g02q02.facts.every((fact) => factMatches(cronPage, fact)),
    false,
    'g02-q02 must not pass on a cron/queues page',
  );

  const workflowPage =
    '# Sagas\n\nBuild workflows with defineSaga("invite") and emit a delayed timeout with ' +
    "schedule(message, delay) returning a CascadedMessage<'scheduled'>.\n";
  assertEquals(
    g02q02.facts.every((fact) => factMatches(workflowPage, fact)),
    true,
    'g02-q02 must pass on a workflow page documenting schedule(message, delay)',
  );

  // g12-q07 has no dedicated baseline page and is marked changed with empty pages.old.
  const g12q07 = questions.find((q) => q.id === 'g12-q07');
  assert(g12q07, 'g12-q07 must exist');
  assertEquals(g12q07.api, 'changed');
  assertEquals(g12q07.pages.old, []);

  // Old pages about another topic that shares words with the question.
  const negativeCases: ReadonlyArray<{ id: string; pageName: string; content: string }> = [
    {
      id: 'g10-q07',
      pageName: 'reference/plugin',
      content:
        '# @netscript/plugin\n\nManifest builder definePlugin and host contracts for an API service ' +
        'and background processor.\n',
    },
    {
      id: 'g10-q05',
      pageName: 'glossary',
      content:
        '# Glossary\n\nAuthSession domain record, AuthBackendPort ports, manifest plugins/name/mod.ts.\n',
    },
    {
      id: 'g06-q07',
      pageName: 'web-layer/how-to/theme-your-app',
      content:
        '# Theme your app\n\nThe command writes routes/status/index.tsx, registers a typed route in ' +
        'router.ts, and binds .withRoute(appRoutes["status"]).\n',
    },
    {
      id: 'g13-q04',
      pageName: 'tutorials/live-dashboard/05-live-stream',
      content:
        '# Live stream\n\nPublish stream updates for tenant t1 to the default durable store over Postgres ' +
        'and kv while linking to sagas.\n',
    },
  ];
  for (const tc of negativeCases) {
    const q = questions.find((item) => item.id === tc.id);
    assert(q, `${tc.id} must exist`);
    assertEquals(
      q.facts.every((fact) => factMatches(tc.content, fact)),
      false,
      `${tc.id} must reject unrelated page ${tc.pageName}`,
    );
  }
});

Deno.test('string facts are always case-sensitive while array alternatives match case-insensitively', () => {
  // Multi-word string facts stay exact with case (not folded as prose).
  assertEquals(factMatches('Use Static Site output.', 'static site'), false);
  assertEquals(factMatches('Use static site output.', 'static site'), true);
  assertEquals(factMatches('Set port=8080 in config.', 'PORT'), false);
  assertEquals(factMatches('Set PORT=8080 in config.', 'PORT'), true);
  // Array alternatives match prose equivalents without case sensitivity.
  assertEquals(factMatches('Use Static Site output.', ['static site']), true);
  assertEquals(
    factMatches('Check HMAC Signature header.', ['hmac signature', 'signed body']),
    true,
  );
  // Quotes (', ", `) are equivalent in code facts.
  assertEquals(factMatches('authentication: "required"', "authentication: 'required'"), true);
  assertEquals(factMatches('authentication: `required`', "authentication: 'required'"), true);
  assertEquals(factMatches('.runtime("python")', ".runtime('python')"), true);
});

Deno.test('normal report shows failed question IDs, pages read, and missing facts without host paths or 0/0 unrequested measures', async () => {
  const root = await Deno.makeTempDir();
  const docsDir = `${root}/docs/site/_site`;
  try {
    await Deno.mkdir(docsDir, { recursive: true });
    await Deno.writeTextFile(
      `${docsDir}/jobs.md`,
      '# Background jobs\n\n## Retry\n\nCall defineJob to queue work.\n',
    );
    await Deno.writeTextFile(
      `${docsDir}/other.md`,
      '# Unrelated page\n\nMentions defineJob and idempotencyKey in passing.\n',
    );
    const qFile = `${root}/q.json`;
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([
        {
          id: 'g01-q99',
          group: 1,
          question: 'How do I retry a background job safely?',
          api: 'same',
          pages: { old: ['jobs'], new: ['guides/jobs'] },
          facts: ['defineJob', 'idempotencyKey'],
          removed: [],
          compile: false,
        },
      ]),
    );
    const script = new URL('../benchmarks/agent-eval.ts', import.meta.url).pathname;

    // Normal report (measures 1,2): no absolute path, lists failed ID, read pages, missing fact.
    const normal = await new Deno.Command(Deno.execPath(), {
      args: ['run', '--no-lock', '--allow-read', script, '--old', docsDir, '--questions', qFile],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(normal.code, 0, new TextDecoder().decode(normal.stderr));
    const normalOut = new TextDecoder().decode(normal.stdout);
    assert(!normalOut.includes(root), `normal report leaked host path: ${normalOut}`);
    assert(normalOut.includes('g01-q99'), `missing failed question id: ${normalOut}`);
    assert(normalOut.includes('jobs'), `missing read page slug: ${normalOut}`);
    assert(normalOut.includes('idempotencyKey'), `missing fact name: ${normalOut}`);

    // Measure 1 only: omits answer-in-reach / 0/0.
    const m1 = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--old',
        docsDir,
        '--questions',
        qFile,
        '--measure',
        '1',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(m1.code, 0, new TextDecoder().decode(m1.stderr));
    const m1Out = new TextDecoder().decode(m1.stdout);
    assert(m1Out.includes('right-page'));
    assert(!m1Out.includes('answer-in-reach'), `m1 should omit measure 2: ${m1Out}`);
    assert(!m1Out.includes('0/0'), `m1 should not print 0/0: ${m1Out}`);

    // Measure 2 only: omits right-page / 0/0.
    const m2 = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--old',
        docsDir,
        '--questions',
        qFile,
        '--measure',
        '2',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(m2.code, 0, new TextDecoder().decode(m2.stderr));
    const m2Out = new TextDecoder().decode(m2.stdout);
    assert(m2Out.includes('answer-in-reach'));
    assert(!m2Out.includes('right-page'), `m2 should omit measure 1: ${m2Out}`);
    assert(!m2Out.includes('0/0'), `m2 should not print 0/0: ${m2Out}`);

    // Private --counts-only mode never prints IDs, pages, or missing facts.
    const priv = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--counts-only',
        '--old',
        docsDir,
        '--questions',
        qFile,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(priv.code, 0, new TextDecoder().decode(priv.stderr));
    const privOut = new TextDecoder().decode(priv.stdout);
    assert(!privOut.includes('g01-q99'), `counts-only leaked id: ${privOut}`);
    assert(!privOut.includes('idempotencyKey'), `counts-only leaked fact: ${privOut}`);

    // --audit-facts finds unexpected pages in public mode and prints counts only in private mode.
    const audit = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--audit-facts',
        '--old',
        docsDir,
        '--questions',
        qFile,
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(audit.code, 0, new TextDecoder().decode(audit.stderr));
    const auditData = JSON.parse(new TextDecoder().decode(audit.stdout));
    assertEquals(auditData.questionsWithHits, 1);
    assertEquals(auditData.hits[0].id, 'g01-q99');
    assertEquals(auditData.hits[0].unexpectedPages, ['other']);

    const privAudit = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--audit-facts',
        '--counts-only',
        '--old',
        docsDir,
        '--questions',
        qFile,
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(privAudit.code, 0, new TextDecoder().decode(privAudit.stderr));
    const privAuditText = new TextDecoder().decode(privAudit.stdout);
    assert(!privAuditText.includes('g01-q99'), `private audit leaked id: ${privAuditText}`);
    assert(!privAuditText.includes('other'), `private audit leaked page: ${privAuditText}`);
    assert(
      !privAuditText.includes('idempotencyKey'),
      `private audit leaked fact: ${privAuditText}`,
    );
    const privAuditData = JSON.parse(privAuditText);
    assertEquals(privAuditData.questionsWithHits, 1);
    assertEquals(privAuditData.totalUnexpectedHits, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('docs corpus and guidance identity sort by code point rather than host locale', async () => {
  // Code point order: '-' (45) < '_' (95), and 'B' (66) < 'a' (97).
  const embedded = new EmbeddedDocsCorpus({
    documents: [
      { slug: 'a_b', source: '# Underscore\n\nBody.\n' },
      { slug: 'a-b', source: '# Hyphen\n\nBody.\n' },
      { slug: 'a', source: '# Lower\n\nBody.\n' },
      { slug: 'B', source: '# Upper\n\nBody.\n' },
    ],
  });
  assertEquals((await embedded.list()).map((doc) => doc.slug), ['B', 'a', 'a-b', 'a_b']);

  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(`${root}/a_b.md`, '# Underscore\n\nBody.\n');
    await Deno.writeTextFile(`${root}/a-b.md`, '# Hyphen\n\nBody.\n');
    await Deno.writeTextFile(`${root}/a.md`, '# Lower\n\nBody.\n');
    await Deno.writeTextFile(`${root}/B.md`, '# Upper\n\nBody.\n');
    const fsCorpus = new FilesystemDocsCorpus({ root });
    assertEquals((await fsCorpus.list()).map((doc) => doc.slug), ['B', 'a', 'a-b', 'a_b']);
  } finally {
    await Deno.remove(root, { recursive: true });
  }

  // Identical guidance scores tie-break by code point ('a-b' before 'a_b').
  const tieCorpus = new EmbeddedDocsCorpus({
    documents: [
      { slug: 'a_b', source: '# Shared Topic\n\n## Details\n\nIdentical zebra topic body.\n' },
      { slug: 'a-b', source: '# Shared Topic\n\n## Details\n\nIdentical zebra topic body.\n' },
    ],
  });
  const tieGuidance = await tieCorpus.findGuidance('zebra topic');
  assertEquals([...new Set(tieGuidance.recommendations.map((rec) => rec.slug))], ['a-b', 'a_b']);
});

Deno.test('--measure 1 and --measure 2 run only the requested measure and emit no absolute server paths', async () => {
  const root = await Deno.makeTempDir();
  const docsDir = `${root}/docs/site/_site`;
  try {
    await Deno.mkdir(docsDir, { recursive: true });
    await Deno.writeTextFile(
      `${docsDir}/jobs.md`,
      '# Background jobs\n\n## Retry a job\n\nCall defineJob with idempotencyKey.\n',
    );
    const qFile = `${root}/q.json`;
    await Deno.writeTextFile(
      qFile,
      JSON.stringify([
        {
          id: 'g01-q01',
          group: 1,
          question: 'How do I retry a background job safely?',
          api: 'same',
          pages: { old: ['jobs'], new: ['guides/jobs'] },
          facts: ['defineJob', 'idempotencyKey'],
          removed: [],
          compile: false,
        },
      ]),
    );

    const script = new URL('../benchmarks/agent-eval.ts', import.meta.url).pathname;

    // Measure 1 only: rightPage computed, measure 2 skipped.
    const m1Proc = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--old',
        docsDir,
        '--questions',
        qFile,
        '--measure',
        '1',
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(m1Proc.code, 0, new TextDecoder().decode(m1Proc.stderr));
    const m1Text = new TextDecoder().decode(m1Proc.stdout);
    assert(!m1Text.includes(root), `report leaked absolute server path: ${m1Text}`);
    const m1 = JSON.parse(m1Text);
    assertEquals(m1.oldWithoutHints.root, '<dir>/docs/site/_site');
    assertEquals(m1.oldWithoutHints.measures, [1]);
    assertEquals(m1.oldWithoutHints.all.comparableQuestions, 1);
    assertEquals(m1.oldWithoutHints.all.rightPageHits, 1);
    assertEquals(m1.oldWithoutHints.all.reachEvaluated, 0);
    assertEquals(m1.oldWithoutHints.rows[0].fetchedPages, []);
    assertEquals(m1.oldWithoutHints.rows[0].answerInReach, null);

    // Measure 2 only: answerInReach computed, measure 1 skipped.
    const m2Proc = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        script,
        '--old',
        docsDir,
        '--questions',
        qFile,
        '--measure',
        '2',
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(m2Proc.code, 0, new TextDecoder().decode(m2Proc.stderr));
    const m2Text = new TextDecoder().decode(m2Proc.stdout);
    assert(!m2Text.includes(root), `report leaked absolute server path: ${m2Text}`);
    const m2 = JSON.parse(m2Text);
    assertEquals(m2.oldWithoutHints.root, '<dir>/docs/site/_site');
    assertEquals(m2.oldWithoutHints.measures, [2]);
    assertEquals(m2.oldWithoutHints.all.comparableQuestions, 0);
    assertEquals(m2.oldWithoutHints.all.rightPageHits, 0);
    assertEquals(m2.oldWithoutHints.rows[0].rightPage, null);
    assertEquals(m2.oldWithoutHints.all.reachEvaluated, 1);
    assertEquals(m2.oldWithoutHints.all.answerInReachHits, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('each group adds two alternate questions and two link sets with planned targets', async () => {
  const dir = new URL('../benchmarks/questions', import.meta.url);
  const qs = await loadQuestions(dir.pathname);
  const { routes, aliases = {} } = JSON.parse(
    await Deno.readTextFile(
      new URL('../../../docs/content/_data/planned-routes.json', import.meta.url),
    ),
  ) as { routes: string[]; aliases?: Record<string, string> };
  for (const [legacy, canonical] of Object.entries(aliases)) {
    assert(!routes.includes(legacy), `alias key should not remain a canonical route: ${legacy}`);
    assert(routes.includes(canonical), `alias target missing from planned routes: ${canonical}`);
  }
  const kinds = new Map<string, number>();
  for (let i = 0; i < 14; i++) {
    const extra = qs.filter((q) => q.group === i && q.extra);
    assertEquals(extra.length, 2);
    for (const q of extra) {
      const { links, wordings } = q.extra!;
      assertEquals(wordings?.length, 1);
      const w = wordings![0]!;
      assert(w.question !== q.question);
      kinds.set(w.kind, (kinds.get(w.kind) ?? 0) + 1);
      for (const k of ['prerequisite', 'next'] as const) {
        assert(links!.old[k].length > 0);
        assert(
          links!.new[k].length > 0 &&
            links!.new[k].every((p) => routes.includes(aliases[p] ?? p)),
          q.id,
        );
      }
    }
  }
  for (const k of ['typo', 'other-framework', 'error', 'vague']) assertEquals(kinds.get(k), 7);
});

Deno.test('alternate search, token share, first response and source-specific links', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      root + '/jobs.md',
      '# Jobs\n\n## Next\n\nRetry jobs with retryJob. [More](./more.md)\n',
    );
    await Deno.writeTextFile(
      root + '/other.md',
      '# Other jobs\n\n## Next\n\nRetry jobs later. [Wrong](./wrong.md)\n',
    );
    for (const slug of ['more', 'wrong']) {
      await Deno.writeTextFile(root + '/' + slug + '.md', '# Details\n');
    }
    const links = { prerequisite: ['more'], next: ['more'] };
    const q: DocQuestion = {
      id: 'a',
      group: 1,
      api: 'same',
      question: 'Retry jobs secretFact',
      facts: ['retryJob'],
      compile: false,
      removed: [],
      pages: { old: ['jobs'], new: ['jobs'] },
      extra: {
        question: 'a',
        wordings: [{ kind: 'vague', question: 'retryJob' }],
        links: { old: links, new: { ...links, next: ['wrong'] } },
      },
    };
    const old = await evaluateCorpus({ root, side: 'old', questions: [q], useRouteHints: false });
    assertEquals(old.all.otherWordsHits, 1);
    assert(old.all.usefulResults > 0 && old.all.usefulResults < 1);
    assertEquals(old.all.firstResponseHits, 1);
    assertEquals(old.all.linksHits, 1);
    const newer = await evaluateCorpus({
      root,
      side: 'new',
      questions: [{ ...q, facts: ['secretFact'] }],
      useRouteHints: false,
    });
    assertEquals(newer.all.linksHits, 0);
    assertEquals(newer.all.firstResponseHits, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
