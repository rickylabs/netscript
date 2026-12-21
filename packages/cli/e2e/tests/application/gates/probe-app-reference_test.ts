import { assertEquals, assertRejects, assertThrows } from '@std/assert';

import {
  assertReferenceDom,
  findBrowserExecutable,
  probeAppReference,
  REFERENCE_EXPECTATIONS,
  REFERENCE_VIEWPORTS,
} from '../../../src/application/gates/scaffold/runtime/probe-app-reference.ts';

const EXPECTED_VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

const EXPECTED_REFERENCES = [
  {
    path: '/',
    markers: ['href="/design"', 'href="/design/composition"'],
    seededRecord: 'Seed User',
  },
  {
    path: '/records',
    markers: ['Records'],
    seededRecord: 'Seed User',
    seededFields: ['Active', 'Archived'],
    seededDateColumn: 'Created',
  },
  { path: '/design/composition', markers: ['Composition', 'L0'] },
  {
    path: '/examples/users',
    markers: ['Users', 'Service records', 'Validate a note', 'Users summary'],
    seededRecord: 'Seed User',
  },
  {
    path: '/people',
    markers: ['People', 'Service records', 'People summary'],
  },
] as const;

function recordsTable(date = 'Dec 20, 2026', header = 'Created'): string {
  return `<table>
    <thead><tr><th>Name</th><th>Status</th><th><a>${header}<svg></svg></a></th></tr></thead>
    <tbody>
      <tr><td>Seed User</td><td><span>Active</span></td><td>${date}</td></tr>
      <tr><td>Workspace setup</td><td>Archived</td><td>Dec 19, 2026</td></tr>
    </tbody>
  </table>`;
}

Deno.test('reference probe renders init and generated resources at desktop and mobile viewports', async () => {
  assertEquals(REFERENCE_VIEWPORTS, EXPECTED_VIEWPORTS);
  assertEquals(REFERENCE_EXPECTATIONS, EXPECTED_REFERENCES);
  assertEquals(
    REFERENCE_EXPECTATIONS.some((candidate) => candidate.path.includes('?preview=')),
    false,
  );
  const observed: string[] = [];
  await probeAppReference('/workspace/project', 'inventory-web', '/workspace/apphost.mts', {
    resolveLiveUrls: () => Promise.resolve(['http://localhost:41234/']),
    render: (url, viewport) => {
      observed.push(`${viewport.name}:${new URL(url).pathname}${new URL(url).search}`);
      const expectation = REFERENCE_EXPECTATIONS.find((candidate) => url.endsWith(candidate.path));
      if (!expectation) throw new Error(`unexpected URL: ${url}`);
      return Promise.resolve(
        `<html>${expectation.markers.join(' ')}${
          expectation.path === '/records'
            ? recordsTable()
            : expectation.seededRecord
            ? '<table><tr><td>Seed User</td></tr></table>'
            : ''
        }</html>`,
      );
    },
    log: () => {},
  });

  assertEquals(observed.length, REFERENCE_EXPECTATIONS.length * REFERENCE_VIEWPORTS.length);
  assertEquals(observed.some((entry) => entry.startsWith('desktop:')), true);
  assertEquals(observed.some((entry) => entry.startsWith('mobile:')), true);
});

Deno.test('reference probe rejects a generated resource without its semantic markers', () => {
  const expectation = REFERENCE_EXPECTATIONS.find((candidate) => candidate.path === '/people');
  if (!expectation) throw new Error('generated people expectation missing');

  assertThrows(
    () =>
      assertReferenceDom(
        '<html><body>old service example</body></html>',
        expectation,
        REFERENCE_VIEWPORTS[0],
      ),
    Error,
    'did not render People',
  );
});

Deno.test('reference probe reports a missing semantic marker from the rendered browser DOM', async () => {
  await assertRejects(
    () =>
      probeAppReference('/workspace/project', 'inventory-web', '/workspace/apphost.mts', {
        resolveLiveUrls: () => Promise.resolve(['http://localhost:41234/']),
        render: () => Promise.resolve('<html><body>incomplete</body></html>'),
        log: () => {},
      }),
    Error,
    'did not render',
  );
});

Deno.test('reference browser lookup honors the shared explicit override without fallback', async () => {
  const previous = Deno.env.get('NETSCRIPT_E2E_BROWSER_EXECUTABLE');
  Deno.env.set('NETSCRIPT_E2E_BROWSER_EXECUTABLE', '');
  try {
    await assertRejects(findBrowserExecutable, Error, 'value is empty');
  } finally {
    if (previous === undefined) Deno.env.delete('NETSCRIPT_E2E_BROWSER_EXECUTABLE');
    else Deno.env.set('NETSCRIPT_E2E_BROWSER_EXECUTABLE', previous);
  }
});

Deno.test('seeded app proof rejects unavailable panels, empty successful shells and hydration-only data', () => {
  for (const expectation of REFERENCE_EXPECTATIONS.filter((entry) => entry.seededRecord)) {
    for (
      const panel of [
        '<p>Records unavailable</p>',
        '<table></table>',
        '<script>const rows = [{ name: "Seed User" }]</script>',
      ]
    ) {
      assertThrows(
        () =>
          assertReferenceDom(
            `<html>${expectation.markers.join(' ')}${panel}</html>`,
            expectation,
            REFERENCE_VIEWPORTS[0],
          ),
        Error,
        'did not render seeded record',
      );
    }
    assertReferenceDom(
      `<html>${expectation.markers.join(' ')}${
        expectation.path === '/records'
          ? recordsTable()
          : '<dl><dd><span>Seed User</span></dd></dl>'
      }</html>`,
      expectation,
      REFERENCE_VIEWPORTS[0],
    );
  }
});

Deno.test('records probe checks the localized date under Created on the seeded row', () => {
  const expectation = REFERENCE_EXPECTATIONS.find((entry) => entry.path === '/records')!;
  for (const date of ['Dec 20, 2026', '20.12.2026', '٢٠/١٢/٢٠٢٦']) {
    assertReferenceDom(
      '<h1>Records</h1>' + recordsTable(date),
      expectation,
      REFERENCE_VIEWPORTS[0],
    );
  }
  for (
    const invalid of [
      recordsTable('', 'Created'),
      recordsTable('—'),
      recordsTable('Created'),
      recordsTable('Dec 20, 2026', 'Updated'),
      recordsTable('<script>Dec 20, 2026</script>'),
    ]
  ) {
    assertThrows(
      () =>
        assertReferenceDom(
          '<h1>Records Created</h1>' + invalid,
          expectation,
          REFERENCE_VIEWPORTS[0],
        ),
      Error,
      'seeded date under Created',
    );
  }
});

Deno.test('rich records proof requires each field in cells and rejects script-only or missing values', () => {
  const expectation = REFERENCE_EXPECTATIONS.find((entry) => entry.path === '/records')!;
  const values = [expectation.seededRecord!, ...expectation.seededFields!];
  for (const missing of expectation.seededFields!) {
    const cells = values.filter((value) => value !== missing).map((value) => `<td>${value}</td>`)
      .join('');
    assertThrows(
      () =>
        assertReferenceDom(
          `<h1>Records ${missing}</h1><table><tr>${cells}</tr></table><script>${missing}</script>`,
          expectation,
          REFERENCE_VIEWPORTS[0],
        ),
      Error,
      missing,
    );
  }
});

Deno.test('service reference headings must render outside hydration scripts', () => {
  for (const path of ['/examples/users', '/people']) {
    const expectation = REFERENCE_EXPECTATIONS.find((entry) => entry.path === path)!;
    // The resource name also occurs in its summary title; test the distinct section headings.
    for (const missing of expectation.markers.slice(1)) {
      const headings = expectation.markers.filter((marker) => marker !== missing)
        .map((marker) => `<h2>${marker}</h2>`).join('');
      assertThrows(
        () =>
          assertReferenceDom(
            `<html>${headings}<td>Seed User</td><script>${missing}</script></html>`,
            expectation,
            REFERENCE_VIEWPORTS[0],
          ),
        Error,
        `did not render ${missing}`,
      );
    }
  }
});
