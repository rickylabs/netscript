import { assertEquals, assertThrows } from '@std/assert';
import {
  CONTRIBUTION_ORDER_MAX,
  CONTRIBUTION_ORDER_MIN,
  ContributionContractError,
  DEFAULT_LIMIT_PER_PLUGIN,
  orderContributions,
  planZoneContributions,
  type ResolvedContribution,
} from '../mod.ts';
import { contribution, distinctOrderings, permutations } from './fixtures.ts';

const ids = (items: readonly ResolvedContribution[]) => items.map((item) => item.fullyQualifiedId);

Deno.test('orderContributions: anchored contributions render first, in anchor sequence', () => {
  const ordered = orderContributions(
    { anchors: ['workers/queue/v1', 'sagas/timeline/v1'] },
    [
      contribution('alpha', 'low', { order: -100 }),
      contribution('sagas', 'timeline', { order: 100 }),
      contribution('workers', 'queue', { order: 50 }),
    ],
  );
  assertEquals(ids(ordered), ['workers/queue/v1', 'sagas/timeline/v1', 'alpha/low/v1']);
});

Deno.test('orderContributions: unanchored items sort by (order, mountId, id) with absent order as 0', () => {
  const ordered = orderContributions({}, [
    contribution('workers', 'b'),
    contribution('workers', 'a'),
    contribution('sagas', 'z', { order: 0 }),
    contribution('streams', 'first', { order: -1 }),
    contribution('alpha', 'last', { order: 1 }),
  ]);
  assertEquals(ids(ordered), [
    'streams/first/v1',
    'sagas/z/v1',
    'workers/a/v1',
    'workers/b/v1',
    'alpha/last/v1',
  ]);
});

Deno.test('orderContributions: ties break by code unit, never by locale collation', () => {
  // Locale collation puts "alpha" before "Zeta"; code-unit order puts "Z" (0x5A) first.
  const ordered = orderContributions({}, [contribution('alpha', 'x'), contribution('Zeta', 'x')]);
  assertEquals(ids(ordered), ['Zeta/x/v1', 'alpha/x/v1']);
  assertEquals(['alpha', 'Zeta'].sort((a, b) => a.localeCompare(b)), ['alpha', 'Zeta']);
});

Deno.test('orderContributions: the boundary hints -100 and 100 are accepted', () => {
  const ordered = orderContributions({}, [
    contribution('a', 'max', { order: CONTRIBUTION_ORDER_MAX }),
    contribution('a', 'min', { order: CONTRIBUTION_ORDER_MIN }),
  ]);
  assertEquals(ids(ordered), ['a/min/v1', 'a/max/v1']);
});

Deno.test('orderContributions: an out-of-range or fractional order is a generate-time error, never clamped', () => {
  for (const order of [101, -101, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const error = assertThrows(
      () => orderContributions({}, [contribution('workers', 'jobs', { order })]),
      ContributionContractError,
    );
    assertEquals(error.code, 'order-out-of-range');
    assertEquals(error.subject, 'workers/jobs/v1');
  }
});

Deno.test('orderContributions: a fully-qualified id appearing twice in one zone is rejected', () => {
  const error = assertThrows(
    () =>
      orderContributions({}, [contribution('workers', 'jobs'), contribution('workers', 'jobs')]),
    ContributionContractError,
  );
  assertEquals(error.code, 'duplicate-contribution-id');
});

const DETERMINISM_FIXTURE: readonly ResolvedContribution[] = [
  contribution('workers', 'jobs', { apiMajor: 1 }),
  contribution('workers', 'jobs', { apiMajor: 2 }),
  contribution('sagas', 'jobs'),
  contribution('streams', 'feed', { order: -5 }),
  contribution('triggers', 'pinned', { order: 90 }),
  contribution('alpha', 'tie', { order: 0 }),
];

Deno.test('orderContributions: output is identical for every permutation of the input', () => {
  const zone = { anchors: ['triggers/pinned/v1'] };
  const outputs = distinctOrderings(
    DETERMINISM_FIXTURE,
    (input) => orderContributions(zone, input),
  );
  assertEquals(outputs.size, 1);
  assertEquals([...outputs][0].split(',').map((entry) => entry.split('@')[0]), [
    'triggers/pinned/v1',
    'streams/feed/v1',
    'alpha/tie/v1',
    'sagas/jobs/v1',
    'workers/jobs/v1',
    'workers/jobs/v2',
  ]);
});

Deno.test('negative control: the permutation harness detects an input-order-dependent comparator', () => {
  // The three-key comparator leaves workers/jobs/v1 and workers/jobs/v2 tied, so the stable sort
  // keeps their input order. The harness must report more than one ordering.
  const threeKeyOrder = (input: readonly ResolvedContribution[]) =>
    [...input].sort((a, b) =>
      (a.order ?? 0) - (b.order ?? 0) ||
      (a.identity.mountId < b.identity.mountId
        ? -1
        : a.identity.mountId > b.identity.mountId
        ? 1
        : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  assertEquals(distinctOrderings(DETERMINISM_FIXTURE, threeKeyOrder).size > 1, true);
});

Deno.test('orderContributions: does not mutate its input', () => {
  const input = [contribution('b', 'x'), contribution('a', 'x')];
  orderContributions({}, input);
  assertEquals(ids(input), ['b/x/v1', 'a/x/v1']);
});

Deno.test('planZoneContributions: a pinned winner beats lower-order unanchored items under capacity', () => {
  const plan = planZoneContributions(
    { id: 'workers.console/v1', capacity: 2, anchors: ['workers/console/v1', 'gone/panel/v1'] },
    [
      contribution('sagas', 'a', { order: -100 }),
      contribution('streams', 'b', { order: -90 }),
      contribution('workers', 'console', { order: 100 }),
    ],
  );
  assertEquals(ids(plan.winners), ['workers/console/v1', 'sagas/a/v1']);
  assertEquals(plan.rejected, [{
    state: 'capacity-rejected',
    zone: 'workers.console/v1',
    fullyQualifiedId: 'streams/b/v1',
    limit: 'zone-capacity',
    capacity: 2,
    winners: ['workers/console/v1', 'sagas/a/v1'],
  }]);
  assertEquals(plan.unmatchedAnchors, ['gone/panel/v1']);
});

Deno.test('planZoneContributions: the per-plugin limit rejects a plugin overflow before zone capacity', () => {
  const plan = planZoneContributions(
    { id: 'plugin.detail/v1' },
    [
      contribution('workers', 'a', { order: 1 }),
      contribution('workers', 'b', { order: 2 }),
      contribution('workers', 'c', { order: 3 }),
      contribution('sagas', 'a', { order: 4 }),
    ],
    { limitPerPlugin: 2 },
  );
  assertEquals(ids(plan.winners), ['workers/a/v1', 'workers/b/v1', 'sagas/a/v1']);
  assertEquals(
    plan.rejected.map((entry) => [entry.fullyQualifiedId, entry.limit, entry.capacity]),
    [
      ['workers/c/v1', 'plugin-limit', 2],
    ],
  );
});

Deno.test('planZoneContributions: the default per-plugin limit is 16', () => {
  const items = Array.from({ length: 17 }, (_, index) => contribution('workers', `p${index}`));
  const plan = planZoneContributions({ id: 'plugin.detail/v1' }, items);
  assertEquals(DEFAULT_LIMIT_PER_PLUGIN, 16);
  assertEquals(plan.winners.length, 16);
  assertEquals(plan.rejected.length, 1);
});

Deno.test('planZoneContributions: capacity 0 renders nothing and names every loser', () => {
  const plan = planZoneContributions({ id: 'run.detail/v1', capacity: 0 }, [
    contribution('a', 'x'),
  ]);
  assertEquals(plan.winners, []);
  assertEquals(plan.rejected.map((entry) => entry.fullyQualifiedId), ['a/x/v1']);
});

Deno.test('planZoneContributions: a negative or fractional cap is rejected', () => {
  for (const capacity of [-1, 1.5]) {
    const error = assertThrows(
      () => planZoneContributions({ id: 'run.detail/v1', capacity }, []),
      ContributionContractError,
    );
    assertEquals(error.code, 'invalid-capacity');
  }
  assertThrows(
    () => planZoneContributions({ id: 'run.detail/v1' }, [], { limitPerPlugin: -1 }),
    ContributionContractError,
  );
});

Deno.test('planZoneContributions: winners and rejections are identical for every input permutation', () => {
  const zone = { id: 'workers.console/v1', capacity: 3, anchors: ['triggers/pinned/v1'] };
  const outputs = new Set<string>();
  for (const permutation of permutations(DETERMINISM_FIXTURE)) {
    const plan = planZoneContributions(zone, permutation, { limitPerPlugin: 1 });
    outputs.add(JSON.stringify([ids(plan.winners), plan.rejected]));
  }
  assertEquals(outputs.size, 1);
});
