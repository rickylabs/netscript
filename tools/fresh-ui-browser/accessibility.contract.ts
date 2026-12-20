import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertStableBaseline,
  type AxeBaseline,
  collectTargetDescriptors,
  confirmStableTarget,
  type FingerprintNode,
  fingerprints,
  isPositionalSelector,
  isPositionalTarget,
  splitChildSelectors,
  stabilizationPlan,
  stableCompound,
  stableTarget,
  verifyAccessibility,
} from './accessibility.ts';

const original = {
  id: 'color-contrast',
  impact: 'serious' as const,
  nodes: [{ target: ['.known'] }],
};
const baseline = fingerprints([original]);

Deno.test('axe baseline matches the exact known nodes', () => {
  verifyAccessibility([original], baseline);
  verifyAccessibility([], {});
});

Deno.test('axe rejects a new rule and a new target under a known rule', () => {
  assert.throws(() =>
    verifyAccessibility([
      original,
      { id: 'button-name', impact: 'critical', nodes: [{ target: ['#unnamed'] }] },
    ], baseline), /button-name/);
  assert.throws(() =>
    verifyAccessibility([
      original,
      { ...original, nodes: [{ target: ['.new-target'] }] },
    ], baseline), /new-target/);
});

Deno.test('axe rejects an extra copy of a baselined node', () => {
  assert.throws(() =>
    verifyAccessibility([
      { ...original, nodes: [...original.nodes, ...original.nodes] },
    ], baseline), /"actual": 2/);
});

Deno.test('axe rejects stale allowances until the baseline is lowered', () => {
  assert.throws(() => verifyAccessibility([], baseline), /"actual": 0/);
  const two = fingerprints([{ ...original, nodes: [...original.nodes, ...original.nodes] }]);
  assert.throws(() => verifyAccessibility([original], two), /"expected": 2/);
});

Deno.test('axe recorder reads relocated case attachments from a downloaded artifact', async () => {
  const root = await Deno.makeTempDir({ prefix: 'axe-relocated-artifact-' });
  try {
    const originalOutput = '/no-longer-present/browser-artifact/results';
    const projects: Array<{ name: string; outputDir: string }> = [];
    const specs = [];
    for (const route of ['/design/tokens', '/design/components']) {
      const tests = [];
      for (const theme of ['light', 'dark']) {
        for (const width of [390, 1280]) {
          const name = `${theme}-${width}`;
          if (route === '/design/tokens') projects.push({ name, outputDir: originalOutput });
          const caseName = `${route.split('/').at(-1)}-${name}`;
          await Deno.mkdir(`${root}/${caseName}/attachments`, { recursive: true });
          await Deno.writeTextFile(
            `${root}/${caseName}/attachments/axe-report.json`,
            JSON.stringify({
              testEngine: { name: 'axe-core', version: '4.11.4' },
              testEnvironment: { userAgent: 'relocated-artifact-fixture' },
              violations: [],
            }),
          );
          tests.push({
            projectName: name,
            results: [{
              attachments: [{
                name: 'axe',
                path: `${originalOutput}/${caseName}/attachments/axe-report.json`,
              }],
            }],
          });
        }
      }
      specs.push({ title: `${route}: screenshots, axe and keyboard`, tests });
    }
    const input = `${root}/results.json`;
    const output = `${root}/candidate.json`;
    await Deno.writeTextFile(input, JSON.stringify({ config: { projects }, suites: [{ specs }] }));
    const result = await new Deno.Command('node', {
      args: [fileURLToPath(new URL('./record-axe-baseline.ts', import.meta.url)), input, output],
      env: { FRESH_UI_ROUTES: '/design/tokens,/design/components' },
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assert.equal(result.code, 0, new TextDecoder().decode(result.stderr));
    const candidate = JSON.parse(await Deno.readTextFile(output));
    assert.equal(Object.keys(candidate.cases).length, 8);
    assert.deepEqual(candidate.cases['/design/tokens|light-390'], {});
    assert.match(candidate.review, /Pending review/);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

// --- #2462: stable part/slot fingerprints -------------------------------------------------------

const committed = JSON.parse(
  readFileSync(new URL('./axe-baseline.json', import.meta.url), 'utf8'),
) as AxeBaseline;

Deno.test('(a) the reviewed baseline has no positional fingerprint and passes its own contract', () => {
  assertStableBaseline(committed);
  for (const [name, allowances] of Object.entries(committed.cases)) {
    for (const key of Object.keys(allowances)) {
      assert.ok(!/:nth-|:(first|last|only)-(child|of-type)/.test(key), `${name}: ${key}`);
      // Identity comes from shipped attributes, never from descendant copy.
      assert.ok(!key.includes(':ns-item('), `${name}: ${key}`);
    }
  }
});

Deno.test('resolved NS One badge targets keep stable keys and have no light-mode allowance', () => {
  // These labels used to fail contrast. Check the same row, gallery id and card part
  // without depending on an accessibility failure to supply the examples.
  const badges = [
    ['div[data-value="web-frontend"]', 'success'],
    ['#item-anchor-nav > .ns-gallery-item__head', 'primary'],
    ['.ns-stats-grid__badge[data-part="badge"][data-scope="stats-grid"]', 'success'],
    ['.ns-stats-grid__badge[data-part="badge"][data-scope="stats-grid"]', 'warning'],
  ];
  for (const [parent, variant] of badges) {
    const selector = parent + ' > .ns-badge[data-variant="' + variant +
      '"][data-emphasis="subtle"] > span[data-part="label"][data-scope="badge"]';
    const finding = { ...original, nodes: [{ target: [selector] }] };
    const key = JSON.stringify(['color-contrast', 'serious', [selector]]);
    assert.deepEqual(Object.keys(fingerprints([finding])), [key]);
    for (const width of [390, 1280]) {
      const allowed = committed.cases['/design/components?preset=ns-one|light-' + width];
      assert.equal(allowed[key], undefined, selector);
    }
  }
});

Deno.test('(a) the baseline contract rejects positional, malformed, unowned and zero allowances', () => {
  const allowance = (key: unknown[], count = 1) => ({
    ...committed,
    cases: { '/x|light-390': { [JSON.stringify(key)]: count } },
  });
  const known = ['color-contrast', 'serious', ['.known']];
  assertStableBaseline(allowance(known));
  assert.throws(() => assertStableBaseline({ ...committed, schemaVersion: 1 }), /schemaVersion/);
  for (const positional of ['li:nth-child(2) > a', 'li:first-child']) {
    assert.throws(
      () => assertStableBaseline(allowance(['color-contrast', 'serious', [positional]])),
      /Positional axe fingerprint/,
    );
  }
  assert.throws(
    () => assertStableBaseline(allowance(['color-contrast', 'serious', ['#f', ['li:last-child']]])),
    /Positional axe fingerprint/,
  );
  assert.throws(
    () => assertStableBaseline(allowance(['color-contrast', 'minor', ['.x']])),
    /Malformed/,
  );
  for (const target of [[], [''], ['#frame', []], [['#host', 3]]]) {
    assert.throws(
      () => assertStableBaseline(allowance(['color-contrast', 'serious', target])),
      /Malformed/,
      JSON.stringify(target),
    );
  }
  assert.throws(() => assertStableBaseline(allowance(['button-name', 'critical', ['.x']])), /debt/);
  assert.throws(() => assertStableBaseline(allowance(known, 0)), /positive integer/);
});

Deno.test('frame and shadow-root targets are valid stable fingerprints', () => {
  // Real axe output for a low-contrast node inside a shadow root inside a frame.
  const target = ['#frame', ['#host', '#bad']];
  assertStableBaseline({
    ...committed,
    cases: { '/x|light-390': { [JSON.stringify(['color-contrast', 'serious', target])]: 1 } },
  });
  assert.deepEqual(fingerprints([{ ...original, nodes: [{ target: target as never }] }]), {
    '["color-contrast","serious",["#frame",["#host","#bad"]]]': 1,
  });
  assert.throws(
    () => stabilizationPlan(['#frame', 'li:nth-child(2)'] as never),
    /frame or shadow/,
  );
});

Deno.test('positional detection ignores quoted values and escaped characters', () => {
  assert.ok(isPositionalSelector('.a:nth-last-of-type(2)'));
  assert.ok(isPositionalSelector('li:first-child > a'));
  assert.ok(isPositionalSelector('.a:only-child'));
  assert.ok(isPositionalTarget(['#frame', ['#host', 'li:nth-child(3)']] as never));
  assert.ok(!isPositionalSelector('.ns-first-child-like[data-part="first-childish"]'));
  assert.ok(!isPositionalSelector('div[data-value="a:first-child"]'));
  assert.ok(!isPositionalSelector("a[title='step:nth-child(2)'] > span"));
  assert.ok(!isPositionalSelector('.sm\\:first-child'));
  assert.ok(!isPositionalTarget(['#frame', ['#host', '[data-value="x:last-child"]']] as never));
  assert.throws(
    () => fingerprints([{ ...original, nodes: [{ target: ['div:nth-child(3) > .x'] }] }]),
    /Positional axe fingerprint/,
  );
  fingerprints([{ ...original, nodes: [{ target: ['div[data-value="a:first-child"]'] }] }]);
});

Deno.test('axe target segments split on child combinators only, honoring escapes', () => {
  const escaped =
    '.ns-data-table__row.grid-cols-\\[minmax\\(0\\,1fr\\)_auto_auto\\].items-center:nth-child(1) > ' +
    '.ns-badge[data-variant="success"] > span[data-part="label"]';
  assert.deepEqual(splitChildSelectors(escaped), [
    '.ns-data-table__row.grid-cols-\\[minmax\\(0\\,1fr\\)_auto_auto\\].items-center:nth-child(1)',
    '.ns-badge[data-variant="success"]',
    'span[data-part="label"]',
  ]);
  assert.deepEqual(splitChildSelectors('a[title="x > y"] > b'), ['a[title="x > y"]', 'b']);
  // A descendant or sibling combinator cannot be mapped to one ancestor, so it fails closed.
  assert.throws(() => splitChildSelectors('main div:nth-child(2) > .x'), /Unsupported/);
  assert.throws(() => splitChildSelectors('li:nth-child(2) + li > a'), /Unsupported/);
});

Deno.test('stable compounds use S3 part attributes and item identity only, never text', () => {
  const row = { depth: 2, tag: 'div' };
  assert.equal(
    stableCompound({
      ...row,
      attributes: { 'data-scope': 'data-table', 'data-part': 'row', 'data-value': 'web' },
    }),
    'div[data-scope="data-table"][data-part="row"][data-value="web"]',
  );
  assert.equal(
    stableCompound({
      ...row,
      attributes: { 'data-scope': 'menu', 'data-part': 'item', 'data-slot': 'end', id: 'm-1' },
    }),
    'div[data-scope="menu"][data-part="item"][data-slot="end"][id="m-1"]',
  );
  // A part alone is a valid compound; the page must still prove it selects one node.
  assert.equal(
    stableCompound({ ...row, attributes: { 'data-scope': 'card', 'data-part': 'root' } }),
    'div[data-scope="card"][data-part="root"]',
  );
  assert.equal(
    stableCompound({ ...row, tag: 'a', attributes: { href: '/a"b\\c' } }),
    'a[href="/a\\"b\\\\c"]',
  );
  assert.throws(() => stableCompound({ ...row, attributes: {} }), /no stable identity/);
  assert.throws(
    () => stableCompound({ ...row, attributes: { class: 'row' } }),
    /no stable identity/,
  );
});

/** A DOM double with a small CSS engine: tags, classes, quoted attributes, `>` and nth-child. */
class FakeElement {
  readonly nodeType = 1;
  parentElement: FakeElement | null = null;
  constructor(
    readonly tagName: string,
    readonly attributes: Record<string, string>,
    readonly children: FakeElement[] = [],
  ) {
    for (const child of children) child.parentElement = this;
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
  matches(selector: string): boolean {
    return matchesCompound(this, selector);
  }
}

function unescapeCss(value: string): string {
  return value.replace(/\\([0-9a-f]{1,6}) ?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/\\([\s\S])/g, '$1');
}

function matchesCompound(element: FakeElement, compound: string): boolean {
  const attributes = [...compound.matchAll(/\[([\w-]+)="((?:\\[\s\S]|[^"\\])*)"\]/g)];
  const bare = compound.replace(/\[[\w-]+="(?:\\[\s\S]|[^"\\])*"\]/g, '');
  const tag = /^[a-z][\w-]*/i.exec(bare)?.[0];
  if (tag && tag.toLowerCase() !== element.tagName.toLowerCase()) return false;
  const classes = (element.attributes.class ?? '').split(/\s+/);
  for (const [, name] of bare.matchAll(/\.([\w-]+)/g)) if (!classes.includes(name)) return false;
  for (const [, name, value] of attributes) {
    if (element.attributes[name] !== unescapeCss(value)) return false;
  }
  const nth = /:nth-child\((\d+)\)/.exec(bare)?.[1];
  const siblings = element.parentElement?.children ?? [element];
  return !nth || siblings.indexOf(element) + 1 === Number(nth);
}

function withDocument<T>(root: FakeElement, run: () => T): T {
  const all: FakeElement[] = [];
  const walk = (element: FakeElement) => {
    all.push(element);
    element.children.forEach(walk);
  };
  walk(root);
  const matchesChain = (element: FakeElement | null, segments: readonly string[]): boolean => {
    if (!segments.length) return true;
    if (!element || !matchesCompound(element, segments.at(-1)!)) return false;
    return matchesChain(element.parentElement, segments.slice(0, -1));
  };
  const scope = globalThis as unknown as { document?: unknown };
  const previous = scope.document;
  scope.document = {
    querySelectorAll: (selector: string) => {
      const segments = splitChildSelectors(selector);
      return all.filter((element) => matchesChain(element, segments));
    },
  };
  try {
    return run();
  } finally {
    scope.document = previous;
  }
}

interface Row {
  readonly name: string;
  readonly value?: string;
  readonly when?: string;
  readonly failing?: boolean;
}

/**
 * Render data-table rows in order, scan the failing ones the way axe reports them (identical
 * siblings told apart only by `:nth-child`), then stabilize and confirm each target in the page.
 */
function scanRows(rows: readonly (string | Row)[]) {
  const nodes: FingerprintNode[] = [];
  const elements = rows.map((input) => {
    const row = typeof input === 'string' ? { name: input, value: input } : input;
    const attributes: Record<string, string> = { 'data-scope': 'data-table', 'data-part': 'row' };
    if (row.value) attributes['data-value'] = row.value;
    return new FakeElement('DIV', attributes, [
      new FakeElement('SPAN', { class: 'name', title: row.name }),
      new FakeElement('SPAN', { class: 'pill' }),
      new FakeElement('SPAN', { class: 'when', title: row.when ?? '2m ago' }),
    ]);
  });
  const root = new FakeElement('SECTION', { class: 'ns-gallery-items' }, elements);
  withDocument(root, () => {
    rows.forEach((input, index) => {
      if (typeof input !== 'string' && input.failing === false) return;
      const node: FingerprintNode = { target: [`div:nth-child(${index + 1}) > .pill`] };
      const plan = stabilizationPlan(node.target)!;
      node.stableTarget = stableTarget(node.target, collectTargetDescriptors(plan));
      confirmStableTarget({ selector: plan.selector, stable: node.stableTarget[0] as string });
      nodes.push(node);
    });
  });
  return { id: 'color-contrast', impact: 'serious' as const, nodes };
}

Deno.test('(b) reordering identical gallery items preserves exact fingerprint identity', () => {
  const before = scanRows(['web-frontend', 'billing-worker']);
  const after = scanRows(['billing-worker', 'web-frontend']);
  const rawFor = (scan: ReturnType<typeof scanRows>, name: string) =>
    scan.nodes.find((node) => JSON.stringify(node.stableTarget).includes(name))!.target;
  assert.deepEqual(rawFor(before, 'web-frontend'), ['div:nth-child(1) > .pill']);
  assert.deepEqual(rawFor(after, 'web-frontend'), ['div:nth-child(2) > .pill']);
  assert.deepEqual(fingerprints([after]), fingerprints([before]));
  verifyAccessibility([after], fingerprints([before]));
  assert.deepEqual(Object.keys(fingerprints([before])), [
    '["color-contrast","serious",["div[data-scope=\\"data-table\\"][data-part=\\"row\\"][data-value=\\"billing-worker\\"] > .pill"]]',
    '["color-contrast","serious",["div[data-scope=\\"data-table\\"][data-part=\\"row\\"][data-value=\\"web-frontend\\"] > .pill"]]',
  ]);
});

Deno.test('(b) unrelated content inside a part never renames its finding', () => {
  // Timestamps, labels and sibling order inside the row change; the row identity does not.
  const before = scanRows([{ name: 'web-frontend', value: 'web', when: '2m ago' }]);
  const after = scanRows([{ name: 'Web frontend (renamed)', value: 'web', when: '3h ago' }]);
  assert.deepEqual(fingerprints([after]), fingerprints([before]));
});

Deno.test('(e) a stable target shared with a passing sibling fails before it can move', () => {
  // Two identically labelled rows: the failing one cannot be told apart from the passing one.
  for (const value of ['web', undefined]) {
    assert.throws(
      () =>
        scanRows([
          { name: 'web', value, failing: true },
          { name: 'web', value, failing: false },
        ]),
      /select only the scanned node \(2 matches\)/,
      String(value),
    );
    assert.throws(
      () =>
        scanRows([
          { name: 'web', value, failing: false },
          { name: 'web', value, failing: true },
        ]),
      /select only the scanned node \(2 matches\)/,
      String(value),
    );
  }
  // A single part without an item identity is unique, so its part alone identifies it.
  const single = scanRows([{ name: 'web' }]);
  assert.deepEqual(single.nodes[0].stableTarget, [
    'div[data-scope="data-table"][data-part="row"] > .pill',
  ]);
});

Deno.test('(c) new and increased findings still fail against a stable baseline', () => {
  const expected = fingerprints([scanRows(['web-frontend', 'billing-worker'])]);
  assert.throws(
    () =>
      verifyAccessibility([scanRows(['billing-worker', 'web-frontend', 'api-gateway'])], expected),
    /api-gateway[\s\S]*"expected": 0,\s*"actual": 1/,
  );
  const twice = scanRows(['web-frontend', 'billing-worker']);
  assert.throws(
    () => verifyAccessibility([{ ...twice, nodes: [...twice.nodes, twice.nodes[0]] }], expected),
    /"expected": 1,\s*"actual": 2/,
  );
});

Deno.test('(d) stale and decreased stable allowances still fail', () => {
  const expected = fingerprints([scanRows(['web-frontend', 'billing-worker'])]);
  assert.throws(
    () => verifyAccessibility([scanRows(['billing-worker'])], expected),
    /web-frontend[\s\S]*"expected": 1,\s*"actual": 0/,
  );
  assert.throws(() => verifyAccessibility([], expected), /"actual": 0/);
});

Deno.test('(e) distinct nodes that resolve to one stable selector collide instead of merging', () => {
  const one = scanRows(['web-frontend']);
  assert.throws(
    () =>
      fingerprints([{
        ...one,
        nodes: [...one.nodes, {
          target: ['div:nth-child(9) > .pill'],
          stableTarget: one.nodes[0].stableTarget,
        }],
      }]),
    /Axe fingerprint collision/,
  );
  // An unchanged target that equals another node's stable target is a collision too.
  assert.throws(
    () =>
      fingerprints([{
        ...original,
        nodes: [{ target: ['.known'] }, { target: ['li:nth-child(2)'], stableTarget: ['.known'] }],
      }]),
    /Axe fingerprint collision/,
  );
  // The same scanned node reported twice is an increased count, not a collision.
  assert.deepEqual(fingerprints([{ ...original, nodes: [...original.nodes, ...original.nodes] }]), {
    '["color-contrast","serious",[".known"]]': 2,
  });
});

Deno.test('identity reads fail closed on ambiguous targets, wrong ancestors and lost nodes', () => {
  const pill = new FakeElement('SPAN', { class: 'pill' });
  const twin = new FakeElement('SPAN', { class: 'pill' });
  const root = new FakeElement('DIV', { 'data-part': 'row' }, [pill, twin]);
  withDocument(root, () => {
    assert.throws(
      () =>
        collectTargetDescriptors({ selector: '.pill', requests: [{ depth: 1, segment: 'div' }] }),
      /exactly one element \(2\)/,
    );
    assert.throws(
      () =>
        collectTargetDescriptors({
          selector: 'span:nth-child(1)',
          requests: [{ depth: 1, segment: 'section:nth-child(1)' }],
        }),
      /is not ancestor 1/,
    );
    assert.throws(
      () => confirmStableTarget({ selector: '.pill', stable: '.pill' }),
      /exactly one element \(2\)/,
    );
    assert.throws(
      () => confirmStableTarget({ selector: 'span:nth-child(1)', stable: '.missing' }),
      /\(0 matches\)/,
    );
    assert.equal(
      confirmStableTarget({ selector: 'span:nth-child(2)', stable: 'div > span:nth-child(2)' }),
      1,
    );
  });
});
