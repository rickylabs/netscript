/**
 * Model-routing resolution over a validated policy from `config/routing-document.ts`.
 *
 * Pure functions: the caller supplies live discovery (the catalogue of wire ids, availability and
 * subscription pace). Which subscription serves a model is discovered live; only the subscription
 * order lives in the policy. There are no model literals here.
 */
import {
  resolveModelId,
  type RoleStep,
  type RoutingPolicy,
  type RoutingTask,
} from '../config/routing-document.ts';

export { resolveModelId };

/** Live discovery the resolver consults for each candidate model. */
export interface RoutingAvailability {
  /** Whether some subscription can serve this model now. Defaults to available. */
  readonly isAvailable?: (model: string) => boolean;
  /** Whether the subscription serving this model is ahead of pace. Defaults to on pace. */
  readonly isAheadOfPace?: (model: string) => boolean;
}

/** A selected model, or a refusal that names why no model may be dispatched. */
export type RoutingSelection =
  | { readonly ok: true; readonly role: string; readonly model: string; readonly family: string }
  | { readonly ok: false; readonly role: string; readonly reason: string };

function stepModel(step: RoleStep): string {
  return typeof step === 'string' ? step : step.model;
}

/**
 * Walks a role's chain in order and returns the models that may be dispatched now: unavailable
 * models are skipped, and an `on-pace` step is skipped while its subscription is ahead of pace.
 */
export function eligibleModels(
  policy: RoutingPolicy,
  role: string,
  availability: RoutingAvailability = {},
): readonly string[] {
  const chain = policy.roles[role];
  if (!chain) throw new RangeError(`unknown routing role "${role}"`);
  const available = availability.isAvailable ?? (() => true);
  const aheadOfPace = availability.isAheadOfPace ?? (() => false);
  return chain.filter((step) => {
    const model = stepModel(step);
    if (!available(model)) return false;
    return typeof step === 'string' || step.when !== 'on-pace' || !aheadOfPace(model);
  }).map(stepModel);
}

function task(policy: RoutingPolicy, name: string): RoutingTask {
  const selected = policy.tasks[name];
  if (!selected) throw new RangeError(`unknown routing task "${name}"`);
  return selected;
}

function first(
  policy: RoutingPolicy,
  role: string,
  models: readonly string[],
  reason: string,
): RoutingSelection {
  const model = models[0];
  return model === undefined
    ? { ok: false, role, reason }
    : { ok: true, role, model, family: policy.models[model].family };
}

/** Selects the builder for a task: the first eligible model in its `build` role. */
export function selectBuilder(
  policy: RoutingPolicy,
  taskName: string,
  availability: RoutingAvailability = {},
): RoutingSelection {
  const role = task(policy, taskName).build;
  if (role === undefined) {
    return { ok: false, role: '', reason: `task "${taskName}" builds nothing` };
  }
  return first(policy, role, eligibleModels(policy, role, availability), 'no eligible builder');
}

/**
 * Selects the first reviewer: the first eligible model in the task's `review` role whose family
 * differs from the builder that actually ran. With no such model the dispatch is refused, never
 * downgraded to a same-family review.
 */
export function selectFirstReviewer(
  policy: RoutingPolicy,
  taskName: string,
  builderModel: string,
  availability: RoutingAvailability = {},
): RoutingSelection {
  const role = task(policy, taskName).review;
  if (role === undefined) {
    return { ok: false, role: '', reason: `task "${taskName}" has no review` };
  }
  const builder = policy.models[builderModel];
  if (!builder) throw new RangeError(`unknown routing model "${builderModel}"`);
  const candidates = eligibleModels(policy, role, availability).filter((model) =>
    policy.models[model].family !== builder.family
  );
  return first(
    policy,
    role,
    candidates,
    `no eligible ${role} outside the ${builder.family} family`,
  );
}

/** Selects the final reviewer, for tasks that declare one. */
export function selectFinalReviewer(
  policy: RoutingPolicy,
  taskName: string,
  availability: RoutingAvailability = {},
): RoutingSelection {
  const role = task(policy, taskName).finalReview;
  if (role === undefined) {
    return { ok: false, role: '', reason: `task "${taskName}" has no final review` };
  }
  return first(
    policy,
    role,
    eligibleModels(policy, role, availability),
    'no eligible final reviewer',
  );
}

/** Review history for one task, counted in rounds. */
export interface ReviewHistory {
  /** Whether a non-iterative review round has completed. */
  readonly reviewed: boolean;
  /** Iterative rounds already run. */
  readonly iterativeRounds: number;
  /** All review rounds already run, iterative or not. */
  readonly totalRounds: number;
}

/** What the next review round may be. */
export interface ReviewRoundDecision {
  /** An iterative round may run: a non-iterative review came first and the cap is not reached. */
  readonly mayIterate: boolean;
  /** The total rounds reached the escalation point: notify the owner with a wrap-up proposal. */
  readonly notifyOwner: boolean;
}

/** Applies the iteration cap and the owner-escalation point to a task's review history. */
export function reviewRoundDecision(
  policy: RoutingPolicy,
  history: ReviewHistory,
): ReviewRoundDecision {
  return {
    mayIterate: history.reviewed && history.iterativeRounds < policy.review.maxIterativeRounds,
    notifyOwner: history.totalRounds >= policy.review.escalateAtRounds,
  };
}

/** Whether a finding from this model alone may block a PR. */
export function mayBlockSolelyOn(policy: RoutingPolicy, model: string): boolean {
  return !policy.review.neverBlockSolelyOn.includes(model);
}
