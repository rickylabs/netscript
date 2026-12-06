import { assertEquals, assertThrows } from '@std/assert';
import {
  assertContributionKey,
  assertFamilyRef,
  assertHostFamilyWindows,
  assertHostZoneWindows,
  ContributionContractError,
  type ContributionContractErrorCode,
  type ContributionIdentity,
  type ContributionKey,
  DEVTOOLS_FAMILY,
  type FamilyRef,
  findIdentityCollisions,
  negotiateEnvelope,
  orderContributions,
  parseZoneId,
  resolveZoneTarget,
  routeEnvelope,
  type ZoneDescriptor,
} from '../mod.ts';
import { contribution } from './fixtures.ts';

function assertCode(fn: () => unknown, code: ContributionContractErrorCode): void {
  const error = assertThrows(fn, ContributionContractError);
  assertEquals(error.code, code);
}

const APP: FamilyRef = { family: 'app', major: 1 };

const MALFORMED_REFS: readonly unknown[] = [
  null,
  undefined,
  'devtools@1',
  [],
  {},
  { family: 'devtools' },
  { major: 1 },
  { family: '', major: 1 },
  { family: 'devtools', major: Number.NaN },
  { family: 'devtools', major: Number.POSITIVE_INFINITY },
  { family: 'devtools', major: 2 ** 53 },
  { family: 'devtools', major: 0 },
  { family: 'devtools', major: 1.5 },
  { family: 'devtools', major: '1' },
  { family: 7, major: 1 },
];

Deno.test('assertFamilyRef: malformed refs are rejected before any routing', () => {
  for (const ref of MALFORMED_REFS) {
    assertCode(() => assertFamilyRef(ref), 'invalid-family-ref');
    assertCode(() => negotiateEnvelope([DEVTOOLS_FAMILY], ref), 'invalid-family-ref');
    assertCode(
      () => routeEnvelope({ served: [DEVTOOLS_FAMILY], siblings: [APP] }, ref),
      'invalid-family-ref',
    );
  }
  assertFamilyRef(DEVTOOLS_FAMILY);
});

Deno.test('assertFamilyRef: a getter-backed ref is rejected without invoking the getter', () => {
  let reads = 0;
  const ref = {
    family: 'devtools',
    get major(): number {
      reads += 1;
      return 1;
    },
  };
  assertCode(() => assertFamilyRef(ref), 'invalid-family-ref');
  assertEquals(reads, 0);
});

Deno.test('negotiateEnvelope: a family no host projection serves is quarantined, not routed away', () => {
  assertEquals(negotiateEnvelope([DEVTOOLS_FAMILY, APP], { family: 'billing', major: 1 }), {
    outcome: 'window-mismatch',
    diagnosis: { state: 'window-mismatch', family: 'billing', declaredMajor: 1, hostMajors: [] },
  });
});

Deno.test('routeEnvelope: a sibling projection family is routed elsewhere; an unserved family is quarantined', () => {
  const devtoolsProjection = { served: [DEVTOOLS_FAMILY], siblings: [APP] };
  assertEquals(routeEnvelope(devtoolsProjection, DEVTOOLS_FAMILY), {
    outcome: 'accepted',
    contract: DEVTOOLS_FAMILY,
  });
  assertEquals(routeEnvelope(devtoolsProjection, APP), {
    outcome: 'foreign-family',
    contract: APP,
  });
  assertEquals(routeEnvelope(devtoolsProjection, { family: 'billing', major: 1 }), {
    outcome: 'window-mismatch',
    diagnosis: { state: 'window-mismatch', family: 'billing', declaredMajor: 1, hostMajors: [] },
  });
  assertEquals(routeEnvelope(devtoolsProjection, { family: 'app', major: 2 }), {
    outcome: 'window-mismatch',
    diagnosis: { state: 'window-mismatch', family: 'app', declaredMajor: 2, hostMajors: [1] },
  });
});

Deno.test('assertHostFamilyWindows: majors beyond the safe-integer range are rejected, not collapsed', () => {
  assertCode(
    () =>
      assertHostFamilyWindows([
        { family: 'devtools', major: 2 ** 53 },
        { family: 'devtools', major: 2 ** 53 + 1 },
      ]),
    'invalid-family-window',
  );
  assertCode(
    () => negotiateEnvelope([{ family: 'devtools', major: Number.NaN }], DEVTOOLS_FAMILY),
    'invalid-family-window',
  );
});

Deno.test('parseZoneId: a major that would round or overflow is not a zone id', () => {
  assertEquals(parseZoneId(`example/v${'9'.repeat(400)}`), undefined);
  assertEquals(parseZoneId('example/v9007199254740993'), undefined);
  assertEquals(parseZoneId('example/v9007199254740991'), {
    name: 'example',
    version: 9007199254740991,
  });
});

Deno.test('assertHostZoneWindows: a gap and three majors are rejected; a consecutive pair is valid', () => {
  const zones = (...ids: string[]): ZoneDescriptor[] => ids.map((id) => ({ id }));
  assertCode(() => assertHostZoneWindows(zones('example/v1', 'example/v3')), 'invalid-zone-window');
  assertCode(
    () => assertHostZoneWindows(zones('example/v1', 'example/v2', 'example/v3')),
    'invalid-zone-window',
  );
  assertCode(() => assertHostZoneWindows(zones('example/v1', 'example/v1')), 'invalid-zone-window');
  assertCode(() => assertHostZoneWindows(zones('example')), 'invalid-zone-window');
  assertHostZoneWindows(zones('example/v2', 'example/v1', 'other/v4'));
});

Deno.test('resolveZoneTarget: a host with a gapped zone window is rejected instead of matching', () => {
  assertCode(
    () =>
      resolveZoneTarget('example/v3', {
        vocabulary: ['example/v1', 'example/v3'],
        zones: [{ id: 'example/v1' }, { id: 'example/v3' }],
      }),
    'invalid-zone-window',
  );
});

Deno.test('assertContributionKey: a missing or non-string id is rejected, never coerced', () => {
  for (const key of [{ apiMajor: 1 }, { id: 7, apiMajor: 1 }, { id: null, apiMajor: 1 }]) {
    assertCode(
      () => assertContributionKey(key as unknown as ContributionKey),
      'invalid-contribution-id',
    );
  }
  assertCode(() => assertContributionKey({ id: 'jobs', apiMajor: 2 ** 53 }), 'invalid-api-major');
});

Deno.test('findIdentityCollisions: one installationId with conflicting provenance or mount is a collision', () => {
  const identity = (packageName: string, mountId = 'shared'): ContributionIdentity => ({
    packageName,
    pluginKind: 'plugin',
    installationId: 'shared',
    mountId,
  });
  assertEquals(
    findIdentityCollisions([
      { identity: identity('@b/plugin'), family: 'app', id: 'p2' },
      { identity: identity('@a/plugin'), family: 'app', id: 'p1' },
    ]),
    [{
      kind: 'conflicting-installation',
      installationId: 'shared',
      identities: [identity('@a/plugin'), identity('@b/plugin')],
    }],
  );
  const remounted = findIdentityCollisions([
    { identity: identity('@a/plugin', 'east'), family: 'app', id: 'p1' },
    { identity: identity('@a/plugin', 'west'), family: 'app', id: 'p2' },
  ]);
  assertEquals(remounted.map((collision) => collision.kind), ['conflicting-installation']);
});

Deno.test('orderContributions: a supplied fully-qualified id must equal its derivation', () => {
  const forged = { ...contribution('workers', 'jobs'), fullyQualifiedId: 'workers/jobz/v1' };
  assertCode(() => orderContributions({}, [forged]), 'invalid-contribution-id');

  // Same derivation key, different supplied ids: rejected regardless of input order.
  const a = { ...contribution('workers', 'jobs'), fullyQualifiedId: 'workers/jobs/v1' };
  const b = { ...contribution('workers', 'jobs'), fullyQualifiedId: 'other/jobs/v1' };
  assertCode(() => orderContributions({}, [a, b]), 'invalid-contribution-id');
  assertCode(() => orderContributions({}, [b, a]), 'invalid-contribution-id');
});
