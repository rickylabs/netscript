import { assertEquals } from '@std/assert';
import { findsWord, highlightErrorParts, type Hit, normalizeError, rank } from '../client/rank.ts';

Deno.test('exact identifiers outrank commands and files, errors, titles and headings', () => {
  const kinds: Hit['kind'][] = ['Heading', 'Title', 'Error', 'Command', 'File', 'Symbol'];
  const index = kinds.map((kind) => ({
    kind,
    name: 'Example',
    page: 'Example',
    url: '/' + kind,
    summary: '',
    scope: 'Reference',
  }));
  assertEquals(rank(index, 'example').map((hit) => hit.kind), [
    'Symbol',
    'Command',
    'File',
    'Error',
    'Title',
    'Heading',
  ]);
  assertEquals(rank(index, 'examples'), []);
});

Deno.test('pasted error variants match documented errors and mark fixed words only', () => {
  const errors: Hit[] = [
    {
      kind: 'Error',
      name:
        'Error: Unknown token preset: material; theme must name a registered built-in token preset',
      page: 'Change the theme',
      url: '/guides/change-the-theme/#errors',
      summary: 'Use a built-in preset name.',
      scope: 'Errors',
    },
    {
      kind: 'Error',
      name:
        'Service URL not found for "members" (http). Expected environment variable: services__members__http__0',
      page: 'Service client',
      url: '/reference/sdk/client/#errors',
      summary: 'Add a service reference.',
      scope: 'Errors',
    },
    {
      kind: 'Error',
      name: 'TypeError: fetch failed',
      page: 'Handle a missing record',
      url: '/guides/missing/#errors',
      summary: 'Start the backing service.',
      scope: 'Errors',
    },
    {
      kind: 'Error',
      name:
        'Error: Invalid service name "Team Service". Names must match /^[a-z][a-z0-9-]*$/ (kebab-case, starting with a letter).',
      page: 'netscript service add',
      url: '/reference/cli/service-add/#errors',
      summary: 'Use kebab-case.',
      scope: 'Errors',
    },
    {
      kind: 'Error',
      name:
        'Error: Invalid --primary color "#1f7a4d80": the color must be opaque (alpha = 1) so button labels and focus rings remain legible.',
      page: 'Change the theme',
      url: '/guides/change-the-theme/#opaque',
      summary: 'Drop the alpha channel.',
      scope: 'Errors',
    },
  ];
  const pasted = [
    [
      'Error: Unknown token preset: ocean; theme must name a registered built-in token preset',
      '/guides/change-the-theme/#errors',
    ],
    [
      'Service URL not found for "billing" (https). Expected environment variable: services__billing__https__0',
      '/reference/sdk/client/#errors',
    ],
    [
      'TypeError: fetch failed\n    at foo (/home/me/app/main.ts:12:5)',
      '/guides/missing/#errors',
    ],
    [
      'Error: Invalid service name "Orders" (at /tmp/foo/bar.ts:42)',
      '/reference/cli/service-add/#errors',
    ],
    [
      'Error: Invalid --primary color "#ff000080": the color must be opaque',
      '/guides/change-the-theme/#opaque',
    ],
  ] as const;
  for (const [query, expectedUrl] of pasted) {
    assertEquals(rank(errors, query)[0]?.url, expectedUrl, `failed for query: ${query}`);
  }
  assertEquals(
    normalizeError('TypeError: fetch failed\n    at foo (/home/me/app/main.ts:12:5)'),
    'typeerror: fetch failed',
  );
  const parts = highlightErrorParts(
    errors[1].name,
    'Service URL not found for "orders" (http). Expected environment variable: services__orders__http__0',
  )!;
  const marked = parts.filter(([, m]) => m).map(([t]) => t).join(' ');
  assertEquals(marked.includes('Service'), true);
  assertEquals(marked.includes('Expected'), true);
  assertEquals(marked.includes('members'), false);
  assertEquals(marked.includes('services__members__http__0'), false);
});

Deno.test('a shortened word of the text search is not a result', () => {
  assertEquals(findsWord('import { <mark>z</mark> } from', 'zzzzzz'), false);
  assertEquals(findsWord('three <mark>retries,</mark> then', 'retry'), true);
  assertEquals(findsWord('the <mark>KV</mark> store', 'kv'), true);
  assertEquals(findsWord('<mark>W3C</mark> <mark>traceparent</mark>', 'W3C traceparent'), true);
});

Deno.test('a missing letter in a task can recover a title without displacing an exact name', () => {
  const page: Hit = {
    kind: 'Title',
    name: 'Run a database migration',
    page: 'Database',
    url: '/migration/',
    summary: '',
    scope: 'Build',
  };
  const match: Hit = { ...page, kind: 'Symbol', name: 'migraton', url: '/reference/' };
  assertEquals(rank([page, match], 'migraton'), [match, page]);
  assertEquals(rank([page], 'migrton'), []);
});
