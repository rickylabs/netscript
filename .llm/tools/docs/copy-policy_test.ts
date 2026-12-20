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
      '---\ntitle: New in 0.0.11\n---\n',
    ],
    misses: [
      'Run `deno run -A jsr:@netscript/cli@{{version}} init shop`.',
      '<!-- Measured with 0.0.12. -->',
      'Bind the service to 0.0.0.0 or 127.0.0.1.',
      'The median is 0.1.',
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
    hits: ['A robust queue.', 'An enterprise-grade\nqueue.', 'State of the art queues.'],
    misses: ['The query is robustly typed.', 'A queue for an enterprise.'],
  },
  advertising: {
    hits: [
      'Leverage the queue.',
      'This unlocks the full potential of queues.',
      'A queue unlocked new ways to work.',
    ],
    misses: [
      'An operator unlocks the account.',
      'A high-leverage change.',
      'That gives some leverage.',
      'The test harness starts.',
    ],
  },
  minimiser: {
    hits: ['Simply add a queue.', 'Of\ncourse, the worker stops.'],
    misses: ['A simple queue.', 'In the course of a deployment.', 'An OTP is trivially guessed.'],
  },
  announcement: {
    hits: ["Let's add a queue.", 'In this guide, you will add a queue.', 'Let’s start.'],
    misses: [
      'The option lets a worker stop.',
      "A certificate from Let's Encrypt.",
      "The result depends on whether you're offline.",
      'This guide adds a queue.',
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
    ],
    misses: ['## Three-phase commit', 'There are two ways to start a worker.'],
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
      '{{ comp.note({ text: "' + bad + '" }) }}',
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

Deno.test('docs/content rule refuses issue and RFC numbers while ignoring code and hex colours', () => {
  const contentRules = rulesForPath('docs/content/guides/ui/change-the-theme.md');
  assertEquals(contentRules.length, COPY_RULES.length + DOCS_CONTENT_RULES.length);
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
