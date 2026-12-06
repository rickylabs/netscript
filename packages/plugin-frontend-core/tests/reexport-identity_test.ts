import { assertEquals, assertNotStrictEquals, assertStrictEquals } from '@std/assert';
import * as spine from '@netscript/devtools-core';
import * as frontend from '../mod.ts';
import * as frontendV1 from '../src/contracts/v1/mod.ts';
import type { Equals } from './fixtures.ts';

/** Runtime bindings of the family-neutral spine. DevTools-family vocabulary is deliberately excluded. */
const SPINE_RUNTIME_EXPORTS = [
  'assertContributionKey',
  'assertContributionOrder',
  'assertFamilyRef',
  'assertHostFamilyWindows',
  'assertHostZoneWindows',
  'CONTRIBUTION_CONTRACT_ERROR_CODES',
  'CONTRIBUTION_DIAGNOSIS_CLASS',
  'CONTRIBUTION_DIAGNOSIS_STATES',
  'CONTRIBUTION_ORDER_MAX',
  'CONTRIBUTION_ORDER_MIN',
  'ContributionContractError',
  'DEFAULT_LIMIT_PER_PLUGIN',
  'failsInstall',
  'findIdentityCollisions',
  'fullyQualifiedContributionId',
  'isContributionId',
  'negotiateEnvelope',
  'orderContributions',
  'parseZoneId',
  'planZoneContributions',
  'resolveZoneTarget',
  'routeEnvelope',
] as const satisfies readonly (keyof typeof spine)[];

const DEVTOOLS_FAMILY_RUNTIME_EXPORTS = [
  'DEVTOOLS_FAILURE_POLICY',
  'DEVTOOLS_FAMILY',
  'DEVTOOLS_KINDS',
  'DEVTOOLS_LINK_TARGETS',
  'DEVTOOLS_UI_NODE_KINDS',
  'DEVTOOLS_ZONE_IDS',
] as const satisfies readonly (keyof typeof spine)[];

Deno.test('re-export identity: every spine binding is the same object as devtools-core exports', () => {
  for (const name of SPINE_RUNTIME_EXPORTS) {
    assertStrictEquals(frontend[name], spine[name], name);
    assertStrictEquals(frontendV1[name], spine[name], `contracts/v1 ${name}`);
  }
});

Deno.test('re-export identity: the spine list covers every runtime export devtools-core owns', () => {
  const owned = Object.keys(spine).sort();
  const classified = [...SPINE_RUNTIME_EXPORTS, ...DEVTOOLS_FAMILY_RUNTIME_EXPORTS].sort();
  assertEquals(owned, classified);
});

Deno.test('re-export identity: DevTools-family vocabulary is not re-exported by the app family', () => {
  for (const name of DEVTOOLS_FAMILY_RUNTIME_EXPORTS) {
    assertEquals(name in frontend, false, name);
  }
});

Deno.test('re-export identity: an error thrown by the re-exported ordering is the spine error class', () => {
  let caught: unknown;
  try {
    frontend.orderContributions({}, [{
      identity: { mountId: 'workers' },
      id: 'jobs',
      apiMajor: 1,
      fullyQualifiedId: 'workers/jobs/v1',
      order: 101,
    }]);
  } catch (error) {
    caught = error;
  }
  assertEquals(caught instanceof spine.ContributionContractError, true);
});

Deno.test('negative control: a structurally identical local copy is not identical to the spine binding', () => {
  const localCopy: typeof spine.orderContributions = (zone, items) =>
    spine.orderContributions(zone, items);
  assertNotStrictEquals<unknown>(localCopy, spine.orderContributions);
  assertNotStrictEquals<unknown>(
    { ...spine.CONTRIBUTION_DIAGNOSIS_CLASS },
    frontend.CONTRIBUTION_DIAGNOSIS_CLASS,
  );
});

// The type aliases are the same types, not look-alikes.
const envelopeIsSame: Equals<frontend.ContributionEnvelope, spine.ContributionEnvelope> = true;
const identityIsSame: Equals<frontend.ContributionIdentity, spine.ContributionIdentity> = true;
const familyIsSame: Equals<frontend.FamilyRef, spine.FamilyRef> = true;
const diagnosisIsSame: Equals<frontend.ContributionDiagnosis, spine.ContributionDiagnosis> = true;
const zoneIsSame: Equals<frontend.ZoneDescriptor, spine.ZoneDescriptor> = true;
const appEnvelopeFitsSpine: frontend.AppContributionEnvelope extends spine.ContributionEnvelope
  ? true
  : false = true;

Deno.test('re-export identity: spine types are the devtools-core types', () => {
  assertEquals(
    [
      envelopeIsSame,
      identityIsSame,
      familyIsSame,
      diagnosisIsSame,
      zoneIsSame,
      appEnvelopeFitsSpine,
    ],
    [true, true, true, true, true, true],
  );
});
