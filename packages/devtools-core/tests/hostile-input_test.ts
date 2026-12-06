/**
 * Every spine guard turns hostile input into a `ContributionContractError`: no error message
 * coerces an untrusted value, records must be plain data, caps are safe integers, and identity
 * reports sort field by field.
 */
import { assertEquals, assertThrows } from '@std/assert';
import {
  assertContributionOrder,
  assertFamilyRef,
  assertHostFamilyWindows,
  assertHostZoneWindows,
  ContributionContractError,
  type ContributionContractErrorCode,
  type ContributionIdentity,
  findIdentityCollisions,
  fullyQualifiedContributionId,
  orderContributions,
  planZoneContributions,
  type ResolvedContribution,
} from '../mod.ts';
import { contribution } from './fixtures.ts';

/** Values whose string conversion throws: no `toString`/`valueOf` primitive, or a symbol. */
const UNPRINTABLE: readonly unknown[] = [
  Object.create(null),
  { toString: 123, valueOf: 123 },
  Symbol('hostile'),
];

function expectCode(run: () => unknown, code: ContributionContractErrorCode, label: string): void {
  const error = assertThrows(run, ContributionContractError, undefined, label);
  assertEquals(error.code, code, label);
}

function unsafe<T>(value: unknown): T {
  return value as T;
}

Deno.test('hostile input: an unprintable apiMajor, order, id or zone id is a contract error', () => {
  for (const value of UNPRINTABLE) {
    const label = typeof value;
    expectCode(
      () =>
        fullyQualifiedContributionId({ mountId: 'workers' }, {
          id: 'jobs',
          apiMajor: unsafe(value),
        }),
      'invalid-api-major',
      `apiMajor ${label}`,
    );
    expectCode(
      () => assertContributionOrder(unsafe(value), 'workers/jobs/v1'),
      'order-out-of-range',
      `order ${label}`,
    );
    const item: ResolvedContribution = {
      ...contribution('workers', 'jobs'),
      fullyQualifiedId: unsafe(value),
    };
    expectCode(() => orderContributions({}, [item]), 'invalid-contribution-id', `fqid ${label}`);
    expectCode(
      () => assertHostZoneWindows([{ id: unsafe(value) }]),
      'invalid-zone-window',
      `zone id ${label}`,
    );
    expectCode(
      () => planZoneContributions({ id: 'example/v1' }, [], { limitPerPlugin: unsafe(value) }),
      'invalid-capacity',
      `limitPerPlugin ${label}`,
    );
  }
});

Deno.test('hostile input: zone caps must be safe integers', () => {
  for (const cap of [2 ** 53, Number.MAX_VALUE, -1, 1.5]) {
    expectCode(
      () => planZoneContributions({ id: 'example/v1', capacity: cap }, []),
      'invalid-capacity',
      `capacity ${cap}`,
    );
    expectCode(
      () => planZoneContributions({ id: 'example/v1' }, [], { limitPerPlugin: cap }),
      'invalid-capacity',
      `limitPerPlugin ${cap}`,
    );
  }
});

Deno.test('hostile input: a mount id must be a non-empty segment', () => {
  for (const mountId of ['', '/', 'a/b', '/workers', 'workers/', 5, null, ...UNPRINTABLE]) {
    expectCode(
      () => fullyQualifiedContributionId({ mountId: unsafe(mountId) }, { id: 'jobs', apiMajor: 1 }),
      'invalid-contribution-id',
      `mountId ${typeof mountId === 'string' ? JSON.stringify(mountId) : typeof mountId}`,
    );
  }
  assertEquals(
    fullyQualifiedContributionId({ mountId: 'workers-east' }, { id: 'jobs', apiMajor: 2 }),
    'workers-east/jobs/v2',
  );
});

Deno.test('hostile input: a family window may not be declared twice', () => {
  expectCode(
    () => assertHostFamilyWindows([{ family: 'app', major: 1 }, { family: 'app', major: 1 }]),
    'invalid-family-window',
    'duplicate window',
  );
  assertHostFamilyWindows([{ family: 'app', major: 1 }, { family: 'app', major: 2 }]);
});

Deno.test('hostile input: family handshakes must be plain records', () => {
  class Handshake {
    family = 'app';
    major = 1;
  }
  const map = Object.assign(new Map(), { family: 'app', major: 1 });
  for (const value of [new Handshake(), map, Object.assign([], { family: 'app', major: 1 })]) {
    const label = Object.getPrototypeOf(value)?.constructor?.name ?? 'value';
    expectCode(() => assertFamilyRef(value), 'invalid-family-ref', `ref ${label}`);
    expectCode(
      () => assertHostFamilyWindows([unsafe(value)]),
      'invalid-family-window',
      `window ${label}`,
    );
  }
  const bare = Object.assign(Object.create(null), { family: 'app', major: 1 });
  assertFamilyRef(bare);
  assertHostFamilyWindows([bare]);
});

Deno.test('findIdentityCollisions: identities and duplicate ids sort field by field by code unit', () => {
  const identity = (packageName: string, installationId: string): ContributionIdentity => ({
    packageName,
    pluginKind: 'workers',
    installationId,
    mountId: installationId,
  });
  const conflicting = findIdentityCollisions([
    { identity: identity('a!', 'shared'), family: 'app', id: 'jobs' },
    { identity: identity('a', 'shared'), family: 'app', id: 'jobs' },
  ]);
  const first = conflicting[0];
  if (first?.kind !== 'conflicting-installation') throw new Error('expected a conflict first');
  assertEquals(first.identities.map((entry) => entry.packageName), ['a', 'a!']);

  const duplicates = findIdentityCollisions([
    { identity: identity('@x/w', 'w!'), family: 'app', id: 'jobs' },
    { identity: identity('@x/w', 'w!'), family: 'app', id: 'jobs' },
    { identity: identity('@x/w', 'w'), family: 'app', id: 'jobs' },
    { identity: identity('@x/w', 'w'), family: 'app', id: 'jobs' },
  ]);
  assertEquals(
    duplicates.map((entry) => entry.kind === 'duplicate-contribution-id' && entry.installationId),
    ['w', 'w!'],
  );
});
