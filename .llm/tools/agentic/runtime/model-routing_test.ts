import { assert, assertEquals } from '@std/assert';
import { loadRoutingPolicy, parseRoutingPolicy } from '../config/routing-document.ts';
import {
  eligibleModels,
  mayBlockSolelyOn,
  resolveModelId,
  reviewRoundDecision,
  selectBuilder,
  selectFinalReviewer,
  selectFirstReviewer,
} from './model-routing.ts';

const { policy } = loadRoutingPolicy();

Deno.test('a latest glob resolves to the newest matching unprefixed catalogue id', () => {
  // A synthetic policy, so the fixture names no real model.
  const synthetic = structuredClone(policy) as unknown as Record<string, Record<string, unknown>>;
  synthetic.models.opus = { family: 'anthropic', latest: 'vendor-model-*' };
  const parsed = parseRoutingPolicy(synthetic, 1);
  const catalogue = [
    'vendor-model-3',
    'vendor-model-3-1',
    'vendor-model-2.9',
    'prefix/vendor-model-9',
    'vendor-model-preview',
  ];
  assertEquals(resolveModelId(parsed, 'opus', catalogue), 'vendor-model-3-1');
  assertEquals(resolveModelId(parsed, 'opus', ['other-model-4']), undefined);
  assertEquals(resolveModelId(parsed, 'neon', []), parsed.models.neon.id);
});

Deno.test('a role chain skips unavailable models and on-pace steps that are ahead of pace', () => {
  assertEquals(eligibleModels(policy, 'builder'), ['neon', 'opus', 'sol']);
  assertEquals(
    eligibleModels(policy, 'builder', { isAheadOfPace: (model) => model === 'neon' }),
    ['opus', 'sol'],
  );
  // Pace only gates steps marked on-pace.
  assertEquals(eligibleModels(policy, 'complex_builder', { isAheadOfPace: () => true }), [
    'opus',
    'neon',
    'sol',
  ]);
  assertEquals(
    eligibleModels(policy, 'builder', { isAvailable: (model) => model !== 'opus' }),
    ['neon', 'sol'],
  );
  const builder = selectBuilder(policy, 'default', { isAheadOfPace: () => true });
  assertEquals(builder.ok && builder.model, 'opus');
});

Deno.test('the first review comes from a different family than the builder that ran', () => {
  for (const [task, entry] of Object.entries(policy.tasks)) {
    if (entry.review === undefined) continue;
    for (const [builder, model] of Object.entries(policy.models)) {
      const reviewer = selectFirstReviewer(policy, task, builder);
      if (reviewer.ok) assert(reviewer.family !== model.family, `${task}/${builder}`);
    }
  }
  const afterOpus = selectFirstReviewer(policy, 'default', 'opus');
  assertEquals(afterOpus.ok && afterOpus.model, 'neon');
  const rfc = selectFirstReviewer(policy, 'rfc', 'fable');
  assertEquals(rfc.ok && rfc.model, 'carbon');
});

Deno.test('with no opposite-family reviewer available the dispatch is refused, not downgraded', () => {
  const onlySameFamily = { isAvailable: (model: string) => model === 'sol' };
  const refused = selectFirstReviewer(policy, 'default', 'sol', onlySameFamily);
  assertEquals(refused.ok, false);
  assertEquals(refused.role, 'complex_reviewer');
});

Deno.test('complex work adds an architecture final review', () => {
  const final = selectFinalReviewer(policy, 'complex');
  assertEquals(final.ok && final.role, 'architecture_reviewer');
  assertEquals(selectFinalReviewer(policy, 'default').ok, false);
});

Deno.test('iteration follows a review, stops at the cap, and escalates at the round limit', () => {
  const max = policy.review.maxIterativeRounds;
  assertEquals(
    reviewRoundDecision(policy, { reviewed: false, iterativeRounds: 0, totalRounds: 0 }),
    {
      mayIterate: false,
      notifyOwner: false,
    },
  );
  assertEquals(
    reviewRoundDecision(policy, { reviewed: true, iterativeRounds: max - 1, totalRounds: max })
      .mayIterate,
    true,
  );
  assertEquals(
    reviewRoundDecision(policy, { reviewed: true, iterativeRounds: max, totalRounds: max + 1 })
      .mayIterate,
    false,
  );
  assertEquals(
    reviewRoundDecision(policy, {
      reviewed: true,
      iterativeRounds: max,
      totalRounds: policy.review.escalateAtRounds,
    }).notifyOwner,
    true,
  );
  assertEquals(mayBlockSolelyOn(policy, 'hydrogen'), false);
  assertEquals(mayBlockSolelyOn(policy, 'sonnet'), true);
});
