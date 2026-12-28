import { assert, assertEquals } from '@std/assert';
import {
  checkCopy,
  compare,
  COPY_RULES,
  countByRule,
  DOCS_CONTENT_RULES,
  readableText,
  rulesForPath,
  tighten,
} from './copy-policy.ts';

const rulesOf = (source: string) => checkCopy(source).map((f) => f.rule);

/** Per rule: texts with exactly one finding, and the closest texts that are allowed. */
const CASES: Record<string, { hits: string[]; misses: string[] }> = {
  version: {
    hits: [
      'The stable release is 0.0.11.',
      '```sh\ndeno run -A jsr:@netscript/cli@0.1.0-alpha.3 init shop\n```',
      'Run `deno add jsr:@netscript/queue@^1.4`.',
      'Install Deno 2.9.8 first.',
      'Install Deno\n2.9.8 first.',
      'NetScript 1.2 adds a queue.',
      'NetScript 10.4 handles requests.',
      '{{ comp.apiTable({ rows: [{ type: "netscript add", desc: "Preview the 0.0.8 migration." }] }) }}',
      '---\ntitle: New in 0.0.11\n---\n',
    ],
    misses: [
      'Run `deno run -A jsr:@netscript/cli@{{version}} init shop`.',
      '<!-- Measured with 0.0.12. -->',
      'Bind the service to 0.0.0.0 or 127.0.0.1.',
      'The median is 0.1.',
      'NetScript 10.4 ms, Hono 11.2 ms.',
      'Deno 10.4/s',
      'NetScript 10.4 req/s and NetScript 10.4%.',
      'Aspire 12.5 seconds after the start.',
      'NetScript 1.2 MiB of JavaScript.',
      'Version 10.0.11 of another package.',
      'Fresh 3 renders the page.',
      'The layout uses elkjs 0.12.2.',
      '---\nsince: 0.0.11\n---\n',
    ],
  },
  dash: {
    hits: ['A queue — stored in PostgreSQL.', 'A queue – stored in PostgreSQL.'],
    misses: [
      '| Cron | — | Deno KV |',
      'Keep 1–3 replicas.',
      'Keep 1 – 3 replicas.',
      'A well-known port.',
    ],
  },
  middot: {
    hits: ['[Queues](/q/) · [Workers](/w/)', '• First item'],
    misses: ['[Queues](/q/), [Workers](/w/)', '- First item'],
  },
  praise: {
    hits: [
      'A robust queue.',
      'An enterprise-grade\nqueue.',
      'State of the art queues.',
      'A groundbreaking queue.',
      'A transformative release.',
      'A holistic view of the system.',
      'Queues are pivotal.',
      'Latency is paramount.',
    ],
    misses: [
      'The query is robustly typed.',
      'A queue for an enterprise.',
      'A transform for each row.',
      'A pivot table.',
    ],
  },
  advertising: {
    hits: [
      'Leverage the queue.',
      'This unlocks the full potential of queues.',
      'A queue unlocked new ways to work.',
      'Elevate your workflow.',
      'A queue that fosters reuse.',
      'Reimagine the backend.',
      'The synergy of queues and workers.',
      'A rich tapestry of plugins.',
      'A testament to the design.',
    ],
    misses: [
      'An operator unlocks the account.',
      'A high-leverage change.',
      'That gives some leverage.',
      'The test harness starts.',
      'Elevate the privileges of the process.',
      'Elevate permissions with `sudo`.',
      'Elevated latency starts an alert.',
      'Strict mode can elevate warnings to errors.',
    ],
  },
  minimiser: {
    hits: ['Simply add a queue.', 'Of\ncourse, the worker stops.'],
    misses: ['A simple queue.', 'In the course of a deployment.', 'An OTP is trivially guessed.'],
  },
  announcement: {
    hits: [
      "Let's add a queue.",
      'In this guide, you will add a queue.',
      'Let’s start.',
      'When it comes to queues, order matters.',
      "Here's the kicker: the queue is a table.",
      'Think of it as a queue.',
      'Imagine a world where queues never fail.',
      'The truth is simple: a queue is a table.',
      'At the end of the day, a queue is a table.',
      'In summary, a queue is a table.',
    ],
    misses: [
      'The option lets a worker stop.',
      "A certificate from Let's Encrypt.",
      "The result depends on whether you're offline.",
      'This guide adds a queue.',
      'A report runs at the end of the day.',
      'The totals are in summary rows.',
    ],
  },
  contrast: {
    hits: [
      'It is not just a queue.',
      'A platform, not merely a queue.',
      "It isn't a queue. It's a log.",
    ],
    misses: [
      'The rule applies to every directory, not only the top level.',
      'The store is not a cache keyed on the URL. It is rebuilt for every request.',
    ],
  },
  exclamation: {
    hits: ['The worker runs!'],
    misses: ['The operators `!` and != are supported.', 'The type is Order!.'],
  },
  emoji: { hits: ['🚀 Quickstart', 'Done ✅'], misses: ['Orders → workers', '© Acme'] },
  'heading-question': {
    hits: ['## What is a queue?', '<h2>Who confirms an order?</h2>'],
    misses: ['## Queues', 'Which provider stores the queue?'],
  },
  'heading-count': {
    hits: [
      '## Three ways to start a worker',
      '<h3>4 reasons for a queue</h3>',
      '## 5 steps to deploy',
      '## The three backends',
      '## Two layers',
      '## Four durable building blocks',
      '## Six doors to the same queue',
      '---\ntitle: Five tracks\n---\n',
      '{{ comp.featureGrid({ items: [{ title: "Three seams" }] }) }}',
    ],
    misses: [
      '## Three-phase commit',
      'There are two ways to start a worker.',
      '## One trace across processes',
      '## The six diagnosis states',
      '## Two-factor sign-in',
      '## 3 replicas',
      '## Step two: add a queue',
    ],
  },
  'heading-pair': {
    hits: [
      '## One contract, four moves',
      '## One page; 50 rows',
      '## One schema. Two clients',
      '{{ comp.callout({ title: "One binary, zero config, one command" }) }}',
      '{{ comp.hero({ eyebrow: "One schema, two clients" }) }}',
    ],
    misses: [
      '## One contract for the client and the server',
      'It has one contract, four routes and a test.',
      '## Steps 1, 2 and 3',
    ],
  },
  'heading-orphan': {
    hits: [
      '## Or keep the pages you have',
      '## And the worker stops',
      '## This window has no browser inside',
      '<h3>But not in production</h3>',
    ],
    misses: [
      '## OR conditions in a filter',
      '## IT administrators',
      '## Order of the middleware',
      '## Then-able values',
      'Or keep the pages you have.',
    ],
  },
  'heading-period': {
    hits: ['## Queues are tables.', '<h2>The model can answer with a view.</h2>'],
    misses: [
      '# One type for the whole backend.',
      '<h1>The typed backend for Fresh.</h1>',
      '## Queues, workers, etc.',
      '## Configure `deno.json`',
      '1. Queues are tables.',
    ],
  },
  'heading-riddle': {
    hits: ['## Without a second copy', '## No more glue code', '## Beyond the queue'],
    misses: ['## Run a worker without Redis', '## No-op middleware', 'Without a key, it fails.'],
  },
  'pitch-pair': {
    hits: [
      'You write one definition. We ship the runtime.',
      'You bring the contract. NetScript generates the client.',
    ],
    misses: [
      'You write one definition, and NetScript generates the client from it.',
      'You keep the file. The next command reads it.',
      'You define the contract.\n\nNetScript generates the client.',
    ],
  },
  'verb-triplet': {
    hits: ['We store it, run it and retry it.', 'Commands check them, format them, and sign them.'],
    misses: ['Store it and run it.', 'Store it, run the job and retry it.'],
  },
  staccato: {
    hits: ['Not a cache. Not a queue. Just a table.', 'No agents. No daemons. Only one process.'],
    misses: ['No cache is needed. The query reads the table.', 'Not a cache. The table is.'],
  },
  'punch-closer': {
    hits: [
      "Add the plugin. That's it.",
      'Add the plugin. That is all.',
      'It reads one file. Nothing else.',
      'Run the command. Done.',
    ],
    misses: [
      'The command prints "Done" and exits.',
      'Status: Done.',
      'Nothing else reads the file.',
      'That is all the output of the command.',
    ],
  },
  'page-meta-opener': {
    hits: [
      'This page explains how the queue works.',
      'This guide covers retries.',
      '{{ comp.callout({ body: "This section shows the queue." }) }}',
    ],
    misses: [
      'The queue stores a job. This page explains how.',
      'This page lists the commands.',
      'This guide adds a queue.',
      'This document type covers invoices.',
    ],
  },
  'opener-length': {
    hits: [
      `# Queues\n\n${'word '.repeat(60)}word.\n\nShort.`,
      `---\ntitle: Queues\n---\n\n${'word '.repeat(60)}word.`,
      `{{ comp.hero({ title: "Queues", lead: "${'word '.repeat(60)}word" }) }}`,
    ],
    misses: [
      `# Queues\n\n${'word '.repeat(59)}word.`,
      `# Queues\n\nShort.\n\n${'word '.repeat(80)}`,
      // Each card is a text of its own.
      `# Queues\n\n{{ comp.featureGrid({ items: [${
        `{ title: "Queue", body: "${'word '.repeat(25)}" }, `.repeat(4)
      }] }) }}`,
    ],
  },
  'not-yet': {
    hits: [
      'Hermes support is not yet verified.',
      "The adapter isn't yet supported on Windows.",
      'Native behavior is unverified.',
      '## Native behavior is unverified',
      '{{ comp callout { type: "important", title: "Native behavior is unverified" } }}\nA.\n{{ /comp }}',
      'Windows support is coming soon.',
      'This is a known limitation.',
    ],
    misses: [
      'Create the directory when the file is not yet present.',
      'If the snapshot is not yet available, the loader waits.',
      'When the sender email is unverified, reject sign-in.',
      'When the sender email\nis unverified, reject sign-in.',
      'The job has not yet started.',
      'Links are unverified.',
      'The request fails if the token is not verified.',
    ],
  },
  'issue-or-rfc': {
    hits: [
      'See #2191 for the design.',
      'The runtime of RFC 0017.',
      'RFC-0022 adds sign-in.',
      'See rfc 0017 for the wire format.',
    ],
    misses: [
      'Push messages follow RFC 8292.',
      'Names follow UAX #31.',
      'Use the color #101010 or #1f7a4d.',
      '[Migration](/identity-access/#008-cookie-migration)',
      'The entity `&#8217;` and &#8217; are apostrophes.',
      '`#2191`',
    ],
  },
  'heading-vague-object': {
    hits: ['## Look something up', '## Things to check before a deployment'],
    misses: ['## Commands and packages', 'Look something up.', '## Nothing-to-commit errors'],
  },
  multiplier: {
    hits: ['Reads are 3x faster.', 'Startup is 1.5× slower than before.'],
    misses: [
      'Reads are 3x faster than the 219 ms of the previous release.',
      'Reads are 3x faster than release 24.1, which serves 900 requests per second.',
      'Run 3 x 5 trials.',
    ],
  },
};

Deno.test('every rule has a hit and a near miss', () => {
  assertEquals(Object.keys(CASES).sort(), COPY_RULES.map((r) => r.id).sort());
});

for (const [rule, { hits, misses }] of Object.entries(CASES)) {
  Deno.test(`${rule}: finds its pattern and leaves the near misses`, () => {
    for (const text of hits) assertEquals(rulesOf(text), [rule], text);
    for (const text of misses) assertEquals(rulesOf(text), [], text);
  });
}

Deno.test('a finding has the line and the column of the source', () => {
  const [found] = checkCopy('---\ntitle: Queues\n---\n\nUse `a — b`, then simply stop.\n');
  assertEquals([found.rule, found.line, found.column, found.text], ['minimiser', 5, 19, 'simply']);
});

Deno.test('code, comments, addresses and template expressions are not read', () => {
  const bad = 'simply — robust!';
  for (
    const text of [
      '```ts\n' + bad + '\n```',
      '~~~\n```\n' + bad + '\n~~~',
      '- ```sh\n  ' + bad + '\n  ```',
      '> ```\n> ' + bad + '\n> ```',
      '`' + bad + '`',
      '``a ` ' + bad + '``',
      '<pre>' + bad + '</pre>',
      '<!-- ' + bad + ' -->',
      '{{ comp.note({ code: "' + bad + '", href: "/robust/simply" }) }}',
      '{{ set note = "' + bad + '" }}',
      '[link](/robust/simply)',
      '<a href="/robust/simply">link</a>',
      'https://acme.example/robust/simply',
      '---\nlayout: robust\n---',
    ]
  ) assertEquals(rulesOf(text), [], text);
});

Deno.test('code does not hide the text after it', () => {
  for (
    const text of [
      '```ts\na\n```\n\nSimply stop.',
      '```inline``` code.\n\nSimply stop.',
      'An unpaired ` character.\n\nSimply stop, then `run`.',
      'The `<pre>` element.\n\nSimply stop.\n\nEnd with `</pre>`.',
      'The `<!--` marker.\n\nSimply stop.',
      '<svg><title>Queue</title></svg> Simply stop.',
      '---\ntitle: Simply queues\nlayout: page\n---',
      '<img src="a.png" alt="Simply a queue">',
      "<button aria-label='Simply stop'></button>",
    ]
  ) assertEquals(rulesOf(text), ['minimiser'], text);
});

Deno.test('the readable text keeps every position', () => {
  const source =
    '---\ntitle: A\n---\n# A `b` <b title="c">d</b>\n```\ne\n```\n[f](g) {{ h }} <!-- i -->\n';
  const text = readableText(source);
  assertEquals(text.length, source.length);
  assertEquals(text.split('\n').map((l) => l.length), source.split('\n').map((l) => l.length));
});

Deno.test('an exception covers its line and the next, for the named rule, with a reason', () => {
  const reasoned = '<!-- copy-ok: minimiser quotes the upstream documentation -->';
  assertEquals(rulesOf(`${reasoned}\nSimply stop.`), []);
  assertEquals(rulesOf(`Simply stop. ${reasoned}`), []);
  assertEquals(rulesOf(`${reasoned}\n\nSimply stop.`), ['minimiser']);
  assertEquals(rulesOf(`${reasoned}\nA robust queue.`), ['praise']);
  assertEquals(rulesOf('<!-- copy-ok: minimiser -->\nSimply stop.'), ['minimiser']);
  assertEquals(rulesOf('Simply stop. <!-- copy-ok: minimiser --> <!-- note -->'), ['minimiser']);
});

Deno.test('the baseline is a ratchet', () => {
  const baseline = { 'a.md': { dash: 2 }, 'gone.md': { emoji: 1 } };
  const same = { 'a.md': { dash: 2 }, 'gone.md': { emoji: 1 } };
  assertEquals(compare(baseline, same), { over: [], slack: [] });

  const up = compare(baseline, { ...same, 'a.md': { dash: 3 } });
  assertEquals(up.over, [{ file: 'a.md', rule: 'dash', found: 3, allowed: 2 }]);

  const otherRule = compare(baseline, { ...same, 'a.md': { dash: 1, praise: 1 } });
  assertEquals(otherRule.over, [{ file: 'a.md', rule: 'praise', found: 1, allowed: 0 }]);

  const newFile = compare(baseline, { ...same, 'new.md': { dash: 1 } });
  assertEquals(newFile.over, [{ file: 'new.md', rule: 'dash', found: 1, allowed: 0 }]);

  const down = compare(baseline, { 'a.md': { dash: 1 } });
  assertEquals(down.over, []);
  assertEquals(down.slack, [
    { file: 'a.md', rule: 'dash', found: 1, allowed: 2 },
    { file: 'gone.md', rule: 'emoji', found: 0, allowed: 1 },
  ]);
});

Deno.test('tightening lowers the baseline and never raises it', () => {
  const baseline = { 'a.md': { dash: 2, emoji: 1 }, 'gone.md': { emoji: 1 } };
  assertEquals(
    tighten(baseline, { 'a.md': { dash: 5, praise: 1 }, 'new.md': { dash: 1 } }),
    { 'a.md': { dash: 2 } },
  );
  assertEquals(tighten(baseline, { 'a.md': { dash: 1 } }), { 'a.md': { dash: 1 } });
});

Deno.test('the issues and RFCs of this repository are private, published standards are not', () => {
  for (const file of ['README.md', 'docs/site/queues.md', 'packages/queue/README.md']) {
    const rules = rulesForPath(file);
    assertEquals(checkCopy('Signed with RFC 8292.', rules), [], file);
    assertEquals(checkCopy('See RFC 0026.', rules).map((f) => f.rule), ['issue-or-rfc'], file);
  }
});

Deno.test('docs/content rule refuses issue and RFC numbers while ignoring code and hex colours', () => {
  const contentRules = rulesForPath('docs/content/guides/ui/change-the-theme.md');
  // `issue-or-rfc` is stricter here, so it takes the place of the common rule.
  assertEquals(contentRules.length, COPY_RULES.length + DOCS_CONTENT_RULES.length - 1);
  assertEquals(contentRules.filter(({ id }) => id === 'issue-or-rfc').length, 1);
  assertEquals(rulesForPath('apps/docs/content/hub.ts').length, COPY_RULES.length);
  assertEquals(rulesForPath('docs/site/quickstart.vto').length, COPY_RULES.length);

  for (
    const hit of [
      'Tracked in #3067.',
      'See RFC 0026 for the page limits.',
      'RFC-13 changes the error shape.',
      '---\ntitle: Guide\ntask: Fix #3113 in docs\nwhen: Starting\n---\n\nBody.\n',
      '---\ntitle: Guide\ntask: Run jobs\nwhen: After RFC 0026 lands\n---\n\nBody.\n',
    ]
  ) {
    assertEquals(checkCopy(hit, contentRules).map((f) => f.rule), ['issue-or-rfc'], hit);
  }

  // `since` stays masked as typed version data while `task` and `when` are checked.
  assertEquals(
    checkCopy(
      '---\ntitle: Guide\ntask: Run jobs\nwhen: Starting\nsince: 0.0.11\n---\n\nBody.\n',
      contentRules,
    ),
    [],
  );

  for (
    const miss of [
      'Pass `#1f7a4d` to `--primary`.',
      'Use the colour #1f7a4d for links.',
      'Read [the guide](/guides/ui/change-the-theme/#errors).',
      '<!-- copy-ok: issue-or-rfc cites IETF web push standard -->\nSigned with RFC 8292.',
    ]
  ) {
    assertEquals(checkCopy(miss, contentRules).map((f) => f.rule), [], miss);
  }

  for (
    const hit of [
      'A call has no time limit unless you set one.',
      'The message is acked after the job completes.',
      'Equal reads at the same time share one request.',
    ]
  ) {
    assertEquals(checkCopy(hit, contentRules).map((f) => f.rule), ['term-paraphrase'], hit);
  }
  assertEquals(
    checkCopy('A call has no timeout unless you set one.', contentRules),
    [],
  );

  for (
    const hit of [
      '### [Look something up](/reference/)',
      '## Things to check before deploy',
    ]
  ) {
    assertEquals(checkCopy(hit, contentRules).map((f) => f.rule), ['heading-vague-object'], hit);
  }
  assertEquals(
    checkCopy('### [Commands and packages](/reference/)\n\nLook something up later.', contentRules),
    [],
  );
});

Deno.test('a large document takes linear time', () => {
  const spaces = ' '.repeat(400);
  const section = (i: number) =>
    `## Section ${i}\n\nThe worker — see \`run\` and [queues](/q/) — stops.${spaces}\n` +
    `<script>${'const a = `x`; '.repeat(40)}</script>\n\n` +
    '```ts\n' + `${spaces}const a = 1;\n`.repeat(8) + '```\n\n' +
    'An unpaired ` and {{ and <pre and <!-- here.\n\n';
  const build = (n: number) => Array.from({ length: n }, (_, i) => section(i)).join('');
  // The template marker has no end, so every section after it opens spans that never close.
  const source = build(800);
  assert(source.length > 3_000_000);
  const started = performance.now();
  const counts = countByRule(checkCopy(source));
  const elapsed = performance.now() - started;
  assertEquals(counts, { dash: 1600 });
  assert(elapsed < 3000, `${source.length} characters took ${elapsed.toFixed(0)} ms`);
});
