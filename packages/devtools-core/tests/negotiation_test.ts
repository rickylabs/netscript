import { assertEquals, assertThrows } from '@std/assert';
import {
  assertHostFamilyWindows,
  ContributionContractError,
  type ContributionEnvelope,
  DEVTOOLS_FAMILY,
  type FamilyRef,
  negotiateEnvelope,
  routeEnvelope,
} from '../mod.ts';

const envelope = (contract: FamilyRef): ContributionEnvelope => ({
  contract,
  pluginKind: 'workers',
  contributions: [{ deliberately: 'not validated by the envelope' }],
});

Deno.test('negotiateEnvelope: old host, new plugin — a newer major is a window-mismatch quarantine', () => {
  const oldHost: readonly FamilyRef[] = [DEVTOOLS_FAMILY];
  const newPlugin = envelope({ family: 'devtools', major: 2 });

  assertEquals(negotiateEnvelope(oldHost, newPlugin.contract), {
    outcome: 'window-mismatch',
    diagnosis: { state: 'window-mismatch', family: 'devtools', declaredMajor: 2, hostMajors: [1] },
  });
});

Deno.test('negotiateEnvelope: new host, old plugin — a major below the deprecation window is a window-mismatch', () => {
  const newHost: readonly FamilyRef[] = [
    { family: 'devtools', major: 3 },
    { family: 'devtools', major: 2 },
  ];
  const oldPlugin = envelope(DEVTOOLS_FAMILY);

  assertEquals(negotiateEnvelope(newHost, oldPlugin.contract), {
    outcome: 'window-mismatch',
    diagnosis: {
      state: 'window-mismatch',
      family: 'devtools',
      declaredMajor: 1,
      hostMajors: [2, 3],
    },
  });
});

Deno.test('negotiateEnvelope: new host, old plugin — a major inside the two-major window is accepted', () => {
  const newHost: readonly FamilyRef[] = [
    { family: 'devtools', major: 1 },
    { family: 'devtools', major: 2 },
  ];
  assertEquals(negotiateEnvelope(newHost, DEVTOOLS_FAMILY), {
    outcome: 'accepted',
    contract: DEVTOOLS_FAMILY,
  });
});

Deno.test('negotiateEnvelope: matching host and plugin majors are accepted', () => {
  assertEquals(negotiateEnvelope([DEVTOOLS_FAMILY], DEVTOOLS_FAMILY).outcome, 'accepted');
  assertEquals(
    negotiateEnvelope([{ family: 'app', major: 1 }], { family: 'app', major: 1 }).outcome,
    'accepted',
  );
});

Deno.test('routeEnvelope: an envelope a sibling projection serves belongs to that projection', () => {
  const outcome = routeEnvelope(
    { served: [DEVTOOLS_FAMILY], siblings: [{ family: 'app', major: 1 }] },
    { family: 'app', major: 1 },
  );
  assertEquals(outcome, { outcome: 'foreign-family', contract: { family: 'app', major: 1 } });
});

Deno.test('negotiateEnvelope: the result is independent of the order the host lists its windows', () => {
  const a = negotiateEnvelope(
    [{ family: 'devtools', major: 2 }, { family: 'devtools', major: 3 }],
    DEVTOOLS_FAMILY,
  );
  const b = negotiateEnvelope(
    [{ family: 'devtools', major: 3 }, { family: 'devtools', major: 2 }],
    DEVTOOLS_FAMILY,
  );
  assertEquals(a, b);
});

Deno.test('assertHostFamilyWindows: one major or two consecutive majors are servable', () => {
  assertHostFamilyWindows([DEVTOOLS_FAMILY]);
  assertHostFamilyWindows([
    { family: 'devtools', major: 2 },
    { family: 'devtools', major: 1 },
    { family: 'app', major: 1 },
  ]);
});

Deno.test('assertHostFamilyWindows: gaps, three majors, and non-positive majors are rejected', () => {
  const invalid: readonly (readonly FamilyRef[])[] = [
    [{ family: 'devtools', major: 1 }, { family: 'devtools', major: 3 }],
    [
      { family: 'devtools', major: 1 },
      { family: 'devtools', major: 2 },
      { family: 'devtools', major: 3 },
    ],
    [{ family: 'devtools', major: 0 }],
    [{ family: 'devtools', major: 1.5 }],
  ];
  for (const families of invalid) {
    const error = assertThrows(() => assertHostFamilyWindows(families), ContributionContractError);
    assertEquals(error.code, 'invalid-family-window');
  }
});

Deno.test('ContributionEnvelope: the envelope carries an unvalidated payload untouched', () => {
  const value = envelope(DEVTOOLS_FAMILY);
  assertEquals(value.contributions, [{ deliberately: 'not validated by the envelope' }]);
});

Deno.test('DEVTOOLS_FAMILY: the handshake constant is frozen', () => {
  assertEquals(DEVTOOLS_FAMILY, { family: 'devtools', major: 1 });
  assertEquals(Object.isFrozen(DEVTOOLS_FAMILY), true);
});
