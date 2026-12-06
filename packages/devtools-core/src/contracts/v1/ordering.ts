/**
 * Deterministic, host-anchored ordering of the contributions in one zone, and the capacity cut.
 *
 * @module
 */

import type { CapacityRejectedDiagnosis } from './diagnosis.ts';
import { ContributionContractError } from './errors.ts';
import { describeValue } from './untrusted-input.ts';
import {
  compareCodeUnits,
  type ContributionIdentity,
  fullyQualifiedContributionId,
} from './identity.ts';
import type { ZoneDescriptor } from './zones.ts';

/**
 * Lowest allowed `order` hint.
 *
 * @example The order hint range
 * ```ts
 * import { CONTRIBUTION_ORDER_MAX, CONTRIBUTION_ORDER_MIN } from '@netscript/devtools-core';
 *
 * console.log(CONTRIBUTION_ORDER_MIN, CONTRIBUTION_ORDER_MAX); // -100 100
 * ```
 */
export const CONTRIBUTION_ORDER_MIN: -100 = -100;
/**
 * Highest allowed `order` hint.
 *
 * @example Validate a hint against the range
 * ```ts
 * import { CONTRIBUTION_ORDER_MAX, CONTRIBUTION_ORDER_MIN } from '@netscript/devtools-core';
 *
 * const order = 40;
 * console.log(order >= CONTRIBUTION_ORDER_MIN && order <= CONTRIBUTION_ORDER_MAX); // true
 * ```
 */
export const CONTRIBUTION_ORDER_MAX = 100 as const;
/**
 * Default per-zone, per-plugin volume cap when the host sets no `limitPerPlugin`.
 *
 * @example The default per-plugin cap
 * ```ts
 * import { DEFAULT_LIMIT_PER_PLUGIN } from '@netscript/devtools-core';
 *
 * console.log(DEFAULT_LIMIT_PER_PLUGIN); // 16
 * ```
 */
export const DEFAULT_LIMIT_PER_PLUGIN = 16 as const;

/**
 * A contribution after the host has assigned its identity, as ordering consumes it.
 *
 * @example A contribution ready for ordering
 * ```ts
 * import type { ResolvedContribution } from '@netscript/devtools-core';
 *
 * const item: ResolvedContribution = {
 *   identity: { mountId: 'workers' },
 *   id: 'queue',
 *   apiMajor: 1,
 *   fullyQualifiedId: 'workers/queue/v1',
 *   order: -10,
 * };
 * console.log(item.fullyQualifiedId);
 * ```
 */
export interface ResolvedContribution {
  /** The host-assigned identity of the contributing installation. */
  readonly identity: Pick<ContributionIdentity, 'mountId'>;
  /** Contribution slug. */
  readonly id: string;
  /** Major version of the contribution's payload contract. */
  readonly apiMajor: number;
  /** `<mountId>/<id>/v<apiMajor>`, the key anchors match. */
  readonly fullyQualifiedId: string;
  /** Order hint: an integer in `[-100, 100]`; absent means `0`. */
  readonly order?: number;
}

/**
 * Assert that an order hint is an integer in `[-100, 100]`. Out-of-range values are errors,
 * never clamped.
 *
 * @param order The order hint; `undefined` is allowed and means `0`.
 * @param subject The contribution the hint belongs to, named in the error.
 * @throws {ContributionContractError} With code `order-out-of-range`.
 *
 * @example Reject an out-of-range hint
 * ```ts
 * import { assertContributionOrder, ContributionContractError } from '@netscript/devtools-core';
 *
 * assertContributionOrder(25, 'workers/jobs/v1');
 * try {
 *   assertContributionOrder(101, 'workers/jobs/v1');
 * } catch (error) {
 *   if (error instanceof ContributionContractError) console.log(error.code); // order-out-of-range
 * }
 * ```
 */
export function assertContributionOrder(order: number | undefined, subject: string): void {
  if (order === undefined) return;
  if (
    !Number.isInteger(order) || order < CONTRIBUTION_ORDER_MIN || order > CONTRIBUTION_ORDER_MAX
  ) {
    throw new ContributionContractError(
      'order-out-of-range',
      `${subject} declares order ${
        describeValue(order)
      }; order must be an integer in [${CONTRIBUTION_ORDER_MIN}, ${CONTRIBUTION_ORDER_MAX}]`,
      subject,
    );
  }
}

/**
 * Order the contributions of one zone. The result depends only on the items and the zone
 * descriptor, never on input order:
 *
 * 1. anchored contributions (whose fully-qualified id appears in `zone.anchors`) come first, in
 *    anchor sequence;
 * 2. the rest sort by `(order ?? 0, mountId, id, apiMajor)`, comparing strings by code unit.
 *
 * `apiMajor` is the last key, so the comparator is a total order over fully-qualified ids. It
 * never lets one `id` be reused at two majors: an `id` is unique within one installation and
 * payload family, so a legacy variant emitted next to its successor carries its own `id`.
 *
 * @param zone The zone descriptor; only `anchors` is read.
 * @param items The contributions targeting the zone.
 * @returns A new array in final order.
 * @throws {ContributionContractError} With code `invalid-contribution-id` when a supplied
 *   `fullyQualifiedId` differs from its derivation `<mountId>/<id>/v<apiMajor>` (checked before
 *   any anchor matching or sorting), `order-out-of-range` for an order hint outside `[-100, 100]`
 *   or not an integer, or `duplicate-contribution-id` when two items share a fully-qualified id.
 *
 * @example An anchor beats a lower order hint
 * ```ts
 * import {
 *   orderContributions,
 *   type ResolvedContribution,
 *   type ZoneDescriptor,
 * } from '@netscript/devtools-core';
 *
 * const item = (mountId: string, id: string, order: number): ResolvedContribution => ({
 *   identity: { mountId },
 *   id,
 *   apiMajor: 1,
 *   fullyQualifiedId: `${mountId}/${id}/v1`,
 *   order,
 * });
 * const zone: ZoneDescriptor = { id: 'workers.console/v1', anchors: ['workers/queue/v1'] };
 * const ordered = orderContributions(zone, [
 *   item('sagas', 'timeline', -50),
 *   item('workers', 'queue', 90),
 * ]);
 * console.log(ordered.map((entry) => entry.fullyQualifiedId)); // workers/queue/v1, sagas/timeline/v1
 * ```
 */
export function orderContributions<T extends ResolvedContribution>(
  zone: Pick<ZoneDescriptor, 'anchors'>,
  items: readonly T[],
): readonly T[] {
  for (const item of items) {
    const derived = fullyQualifiedContributionId(item.identity, item);
    if (item.fullyQualifiedId !== derived) {
      throw new ContributionContractError(
        'invalid-contribution-id',
        `supplied fully-qualified id ${
          describeValue(item.fullyQualifiedId)
        } does not match its derivation "${derived}"`,
        derived,
      );
    }
  }
  const seen = new Set<string>();
  for (const item of items) {
    assertContributionOrder(item.order, item.fullyQualifiedId);
    if (seen.has(item.fullyQualifiedId)) {
      throw new ContributionContractError(
        'duplicate-contribution-id',
        `${item.fullyQualifiedId} appears more than once in one zone`,
        item.fullyQualifiedId,
      );
    }
    seen.add(item.fullyQualifiedId);
  }

  const rank = new Map<string, number>();
  for (const [index, anchor] of (zone.anchors ?? []).entries()) {
    if (!rank.has(anchor)) rank.set(anchor, index);
  }

  const anchored: T[] = [];
  const rest: T[] = [];
  for (const item of items) (rank.has(item.fullyQualifiedId) ? anchored : rest).push(item);

  anchored.sort((a, b) => rank.get(a.fullyQualifiedId)! - rank.get(b.fullyQualifiedId)!);
  rest.sort((a, b) =>
    (a.order ?? 0) - (b.order ?? 0) ||
    compareCodeUnits(a.identity.mountId, b.identity.mountId) ||
    compareCodeUnits(a.id, b.id) ||
    a.apiMajor - b.apiMajor
  );
  return [...anchored, ...rest];
}

/**
 * The deterministic outcome of ordering and capping one zone.
 *
 * @example Read a zone plan
 * ```ts
 * import { planZoneContributions, type ResolvedContribution, type ZonePlan } from '@netscript/devtools-core';
 *
 * const plan: ZonePlan<ResolvedContribution> = planZoneContributions({ id: 'workers.console/v1' }, []);
 * console.log(plan.winners.length, plan.rejected.length); // 0 0
 * ```
 */
export interface ZonePlan<T extends ResolvedContribution> {
  /** Every contribution, in final order, before any cap. */
  readonly ordered: readonly T[];
  /** The contributions the zone renders, in final order. */
  readonly winners: readonly T[];
  /** One `capacity-rejected` diagnosis per loser, in final order. */
  readonly rejected: readonly CapacityRejectedDiagnosis[];
  /** Anchors that matched no contribution. Each is a generate-time warning, never a silent no-op. */
  readonly unmatchedAnchors: readonly string[];
}

/**
 * Order one zone, then apply the per-plugin limit and the zone capacity. Within each plugin the
 * first `limitPerPlugin` items in final order survive; of the survivors, the first
 * `zone.capacity` win. Every loser is named in a `capacity-rejected` diagnosis.
 *
 * @param zone The zone descriptor.
 * @param items The contributions targeting the zone.
 * @param options `limitPerPlugin`, the per-zone, per-plugin volume cap; defaults to
 *   {@linkcode DEFAULT_LIMIT_PER_PLUGIN}.
 * @returns The ordered contributions, the winners, the rejections, and unmatched anchors.
 * @throws {ContributionContractError} With code `invalid-capacity` when a cap is not a
 *   non-negative integer, or any error {@linkcode orderContributions} raises.
 *
 * @example A pinned contribution survives a capacity of one
 * ```ts
 * import { planZoneContributions, type ResolvedContribution } from '@netscript/devtools-core';
 *
 * const item = (mountId: string, order: number): ResolvedContribution => ({
 *   identity: { mountId },
 *   id: 'panel',
 *   apiMajor: 1,
 *   fullyQualifiedId: `${mountId}/panel/v1`,
 *   order,
 * });
 * const plan = planZoneContributions(
 *   { id: 'workers.console/v1', capacity: 1, anchors: ['workers/panel/v1', 'gone/panel/v1'] },
 *   [item('sagas', -100), item('workers', 100)],
 * );
 * console.log(plan.winners[0].fullyQualifiedId); // workers/panel/v1
 * console.log(plan.rejected[0].fullyQualifiedId); // sagas/panel/v1
 * console.log(plan.unmatchedAnchors); // ['gone/panel/v1']
 * ```
 */
export function planZoneContributions<T extends ResolvedContribution>(
  zone: ZoneDescriptor,
  items: readonly T[],
  options: { readonly limitPerPlugin?: number } = {},
): ZonePlan<T> {
  const limitPerPlugin = options.limitPerPlugin ?? DEFAULT_LIMIT_PER_PLUGIN;
  assertCap(limitPerPlugin, 'limitPerPlugin', zone.id);
  if (zone.capacity !== undefined) assertCap(zone.capacity, 'capacity', zone.id);

  const ordered = orderContributions(zone, items);
  const perPlugin = new Map<string, number>();
  const pluginLosers = new Set<T>();
  const survivors: T[] = [];
  for (const item of ordered) {
    const count = (perPlugin.get(item.identity.mountId) ?? 0) + 1;
    perPlugin.set(item.identity.mountId, count);
    if (count > limitPerPlugin) pluginLosers.add(item);
    else survivors.push(item);
  }

  const capacity = zone.capacity ?? survivors.length;
  const winners = survivors.slice(0, capacity);
  const zoneLosers = new Set(survivors.slice(capacity));
  const winnerIds = winners.map((item) => item.fullyQualifiedId);

  const rejected: CapacityRejectedDiagnosis[] = [];
  for (const item of ordered) {
    const limit = pluginLosers.has(item)
      ? 'plugin-limit'
      : zoneLosers.has(item)
      ? 'zone-capacity'
      : undefined;
    if (limit === undefined) continue;
    rejected.push({
      state: 'capacity-rejected',
      zone: zone.id,
      fullyQualifiedId: item.fullyQualifiedId,
      limit,
      capacity: limit === 'plugin-limit' ? limitPerPlugin : capacity,
      winners: winnerIds,
    });
  }

  const present = new Set(items.map((item) => item.fullyQualifiedId));
  const unmatchedAnchors = [...new Set(zone.anchors ?? [])].filter((anchor) =>
    !present.has(anchor)
  );

  return { ordered, winners, rejected, unmatchedAnchors };
}

function assertCap(value: number, name: string, zoneId: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContributionContractError(
      'invalid-capacity',
      `zone "${zoneId}" ${name} is ${describeValue(value)}; it must be a non-negative safe integer`,
      zoneId,
    );
  }
}
