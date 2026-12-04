import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertStableBaseline,
  type AxeBaseline,
  collectTargetDescriptors,
  type FingerprintNode,
  fingerprints,
  isPositionalSelector,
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
    }
  }
  // The migrated row and nav-group findings key on shipped S3 attributes plus item identity.
  const keys = Object.keys(committed.cases['/design/components?preset=ns-one|light-1280']);
  assert.ok(keys.some((key) => key.includes('[data-scope=\\"data-table\\"][data-part=\\"row\\"]')));
  assert.ok(keys.some((key) => key.includes(':ns-item(\\"App Home\\")')));
});

Deno.test('(a) the baseline contract rejects positional, malformed, unowned and zero allowances', () => {
  const allowance = (key: unknown[], count = 1) => ({
    ...committed,
    cases: { '/x|light-390': { [JSON.stringify(key)]: count } },
  });
  const known = ['color-contrast', 'serious', ['.known']];
  assertStableBaseline(allowance(known));
  assert.throws(() => assertStableBaseline({ ...committed, schemaVersion: 1 }), /schemaVersion/);
  assert.throws(
    () => assertStableBaseline(allowance(['color-contrast', 'serious', ['li:nth-child(2) > a']])),
    /Positional axe fingerprint/,
  );
  assert.throws(
    () => assertStableBaseline(allowance(['color-contrast', 'serious', ['li:first-child']])),
    /Positional axe fingerprint/,
  );
  assert.throws(
    () => assertStableBaseline(allowance(['color-contrast', 'minor', ['.x']])),
    /Malformed/,
  );
  assert.throws(() => assertStableBaseline(allowance(['button-name', 'critical', ['.x']])), /debt/);
  assert.throws(() => assertStableBaseline(allowance(known, 0)), /positive integer/);
});

Deno.test('fingerprints refuse a positional target that was never stabilized', () => {
  assert.throws(
    () => fingerprints([{ ...original, nodes: [{ target: ['div:nth-child(3) > .x'] }] }]),
    /Positional axe fingerprint/,
  );
  assert.ok(isPositionalSelector('.a:nth-last-of-type(2)'));
  assert.ok(isPositionalSelector('.a:only-child'));
  assert.ok(!isPositionalSelector('.ns-first-child-like[data-part="first-childish"]'));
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
  assert.throws(
    () => stabilizationPlan([['iframe', 'li:nth-child(2)']] as never),
    /frame or shadow/,
  );
});

Deno.test('stable compounds use S3 part attributes and item identity, never position', () => {
  const row = { depth: 2, tag: 'div', text: 'web-frontend live 2m ago' };
  assert.equal(
    stableCompound({ ...row, attributes: { 'data-scope': 'data-table', 'data-part': 'row' } }),
    'div[data-scope="data-table"][data-part="row"]:ns-item("web-frontend live 2m ago")',
  );
  assert.equal(
    stableCompound({
      ...row,
      attributes: {
        'data-scope': 'menu',
        'data-part': 'item',
        'data-slot': 'end',
        'data-value': 'a',
      },
    }),
    'div[data-scope="menu"][data-part="item"][data-slot="end"][data-value="a"]',
  );
  assert.equal(
    stableCompound({ ...row, tag: 'article', attributes: { id: 'item-data-table' } }),
    'article#item-data-table',
  );
  const long = stableCompound({ ...row, attributes: {}, text: 'x'.repeat(120) });
  assert.match(long, /^div:ns-item\("x{80}…#[0-9a-f]{8}"\)$/);
  assert.notEqual(long, stableCompound({ ...row, attributes: {}, text: `${'x'.repeat(119)}y` }));
  assert.throws(() => stableCompound({ ...row, attributes: {}, text: '' }), /no stable identity/);
});

/** Minimal DOM double: real `matches` and text walking are exercised by the browser spec. */
class FakeText {
  readonly nodeType = 3;
  readonly childNodes: readonly never[] = [];
  constructor(readonly nodeValue: string) {}
}
class FakeElement {
  readonly nodeType = 1;
  parentElement: FakeElement | null = null;
  readonly matching = new Set<string>();
  constructor(
    readonly tagName: string,
    readonly attributes: Record<string, string>,
    readonly childNodes: Array<FakeElement | FakeText>,
  ) {
    for (const child of childNodes) if (child instanceof FakeElement) child.parentElement = this;
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
  matches(selector: string): boolean {
    return this.matching.has(selector);
  }
}

/** Render rows in order and return the scanned violation, with real-shaped positional targets. */
function scanRows(rows: readonly string[]) {
  const selectors = new Map<string, FakeElement[]>();
  const nodes: FingerprintNode[] = [];
  const rowElements = rows.map((name, index) => {
    const pill = new FakeElement('SPAN', { class: 'pill' }, [new FakeText('live')]);
    const icon = new FakeElement('SPAN', { 'aria-hidden': 'true' }, [new FakeText('◫')]);
    const row = new FakeElement(
      'DIV',
      { 'data-scope': 'data-table', 'data-part': 'row' },
      [icon, new FakeElement('SPAN', {}, [new FakeText(name)]), pill],
    );
    // What axe emits: identical siblings are told apart only by sibling position.
    const target = `div:nth-child(${index + 1}) > .pill`;
    row.matching.add(`div:nth-child(${index + 1})`);
    selectors.set(target, [pill]);
    nodes.push({ target: [target] });
    return row;
  });
  new FakeElement('SECTION', { class: 'ns-gallery-items' }, rowElements);
  const scope = globalThis as unknown as { document?: unknown };
  const previous = scope.document;
  scope.document = { querySelectorAll: (selector: string) => selectors.get(selector) ?? [] };
  try {
    for (const node of nodes) {
      const plan = stabilizationPlan(node.target)!;
      node.stableTarget = stableTarget(node.target, collectTargetDescriptors(plan));
    }
  } finally {
    scope.document = previous;
  }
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
    '["color-contrast","serious",["div[data-scope=\\"data-table\\"][data-part=\\"row\\"]:ns-item(\\"billing-worker live\\") > .pill"]]',
    '["color-contrast","serious",["div[data-scope=\\"data-table\\"][data-part=\\"row\\"]:ns-item(\\"web-frontend live\\") > .pill"]]',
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
  assert.throws(
    () => fingerprints([scanRows(['web-frontend', 'web-frontend'])]),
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

Deno.test('descriptor reads fail closed on ambiguous targets and wrong ancestors', () => {
  const scope = globalThis as unknown as { document?: unknown };
  const previous = scope.document;
  const pill = new FakeElement('SPAN', {}, [new FakeText('live')]);
  new FakeElement('DIV', { 'data-part': 'row' }, [pill]);
  try {
    scope.document = { querySelectorAll: () => [pill, pill] };
    assert.throws(
      () => collectTargetDescriptors({ selector: 'x', requests: [{ depth: 1, segment: 'div' }] }),
      /exactly one element \(2\)/,
    );
    scope.document = { querySelectorAll: () => [pill] };
    assert.throws(
      () =>
        collectTargetDescriptors({
          selector: 'div:nth-child(1) > span',
          requests: [{ depth: 1, segment: 'div:nth-child(1)' }],
        }),
      /is not ancestor 1/,
    );
  } finally {
    scope.document = previous;
  }
});
