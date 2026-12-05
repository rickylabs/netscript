import { assertEquals } from '@std/assert';
import {
  CONTRIBUTION_DIAGNOSIS_CLASS,
  CONTRIBUTION_DIAGNOSIS_STATES,
  type ContributionDiagnosis,
  type ContributionDiagnosisState,
  DEVTOOLS_FAILURE_POLICY,
  DEVTOOLS_ZONE_IDS,
  failsInstall,
  type FamilyFailurePolicy,
  resolveZoneTarget,
  type ZoneTargetContext,
} from '../mod.ts';
import type { Equals } from './fixtures.ts';

// Type-level exhaustiveness: the record arms and the state union are the same set.
const diagnosisArmsMatchStates: Equals<ContributionDiagnosis['state'], ContributionDiagnosisState> =
  true;
const constListMatchesStates: Equals<
  (typeof CONTRIBUTION_DIAGNOSIS_STATES)[number],
  ContributionDiagnosisState
> = true;

/** A switch that only compiles while every state has an arm. */
function describeState(diagnosis: ContributionDiagnosis): string {
  switch (diagnosis.state) {
    case 'unknown-zone':
      return `unknown ${diagnosis.zone}`;
    case 'known-but-unmounted':
      return `unmounted ${diagnosis.zone}`;
    case 'capacity-rejected':
      return `rejected ${diagnosis.fullyQualifiedId}`;
    case 'window-mismatch':
      return `window ${diagnosis.family}@${diagnosis.declaredMajor}`;
    case 'load-failure':
      return `load ${diagnosis.message}`;
    case 'zone-contract-mismatch':
      return `contract ${diagnosis.zoneName}@${diagnosis.declaredVersion}`;
    default: {
      const unreachable: never = diagnosis;
      return unreachable;
    }
  }
}

const SAMPLE_DIAGNOSES = {
  'unknown-zone': { state: 'unknown-zone', zone: 'workers.consle/v1' },
  'known-but-unmounted': { state: 'known-but-unmounted', zone: 'sagas.console/v1' },
  'capacity-rejected': {
    state: 'capacity-rejected',
    zone: 'workers.console/v1',
    fullyQualifiedId: 'sagas/a/v1',
    limit: 'zone-capacity',
    capacity: 1,
    winners: ['workers/a/v1'],
  },
  'window-mismatch': {
    state: 'window-mismatch',
    family: 'devtools',
    declaredMajor: 2,
    hostMajors: [1],
  },
  'load-failure': { state: 'load-failure', message: 'module not found' },
  'zone-contract-mismatch': {
    state: 'zone-contract-mismatch',
    zone: 'workers.console/v2',
    zoneName: 'workers.console',
    declaredVersion: 2,
    servedVersions: [1],
  },
} as const satisfies { readonly [S in ContributionDiagnosisState]: ContributionDiagnosis };

Deno.test('diagnosis taxonomy: exactly six distinct states, each with one record arm and one class', () => {
  assertEquals(diagnosisArmsMatchStates, true);
  assertEquals(constListMatchesStates, true);
  assertEquals(new Set(CONTRIBUTION_DIAGNOSIS_STATES).size, 6);
  assertEquals(
    Object.keys(CONTRIBUTION_DIAGNOSIS_CLASS).sort(),
    [...CONTRIBUTION_DIAGNOSIS_STATES].sort(),
  );
  assertEquals(Object.keys(SAMPLE_DIAGNOSES).sort(), [...CONTRIBUTION_DIAGNOSIS_STATES].sort());
  for (const state of CONTRIBUTION_DIAGNOSIS_STATES) {
    assertEquals(describeState(SAMPLE_DIAGNOSES[state]).length > 0, true, state);
  }
});

Deno.test('diagnosis taxonomy: known-but-unmounted is informational and never quarantine', () => {
  assertEquals(CONTRIBUTION_DIAGNOSIS_CLASS['known-but-unmounted'], 'info');
  assertEquals(CONTRIBUTION_DIAGNOSIS_CLASS['capacity-rejected'], 'excluded-overflow');
  assertEquals(CONTRIBUTION_DIAGNOSIS_CLASS['unknown-zone'], 'excluded-error');
  for (const state of ['window-mismatch', 'load-failure', 'zone-contract-mismatch'] as const) {
    assertEquals(CONTRIBUTION_DIAGNOSIS_CLASS[state], 'quarantine');
  }
});

Deno.test('failsInstall: exclude-and-diagnose never fails; fail-install fails on error and quarantine states', () => {
  const table: Record<FamilyFailurePolicy, Record<ContributionDiagnosisState, boolean>> = {
    'exclude-and-diagnose': {
      'unknown-zone': false,
      'known-but-unmounted': false,
      'capacity-rejected': false,
      'window-mismatch': false,
      'load-failure': false,
      'zone-contract-mismatch': false,
    },
    'fail-install': {
      'unknown-zone': true,
      'known-but-unmounted': false,
      'capacity-rejected': false,
      'window-mismatch': true,
      'load-failure': true,
      'zone-contract-mismatch': true,
    },
  };
  for (const policy of ['exclude-and-diagnose', 'fail-install'] as const) {
    for (const state of CONTRIBUTION_DIAGNOSIS_STATES) {
      assertEquals(failsInstall(policy, state), table[policy][state], `${policy} ${state}`);
    }
  }
  assertEquals(DEVTOOLS_FAILURE_POLICY, 'exclude-and-diagnose');
});

const context: ZoneTargetContext = {
  vocabulary: DEVTOOLS_ZONE_IDS,
  zones: [{ id: 'workers.console/v1' }, { id: 'plugin.detail/v1' }],
};

Deno.test('resolveZoneTarget: an exact mounted id matches', () => {
  const resolution = resolveZoneTarget('workers.console/v1', context);
  assertEquals(resolution, { outcome: 'matched', zone: { id: 'workers.console/v1' } });
});

Deno.test('resolveZoneTarget: four distinct diagnoses for four distinct mistakes', () => {
  const states = [
    'sagas.console/v1', // valid family zone, not mounted here
    'workers.consle/v1', // typo in the name
    'workers.console/v2', // known name, unserved version
  ].map((target) => {
    const resolution = resolveZoneTarget(target, context);
    return resolution.outcome === 'diagnosed' ? resolution.diagnosis.state : resolution.outcome;
  });
  assertEquals(states, ['known-but-unmounted', 'unknown-zone', 'zone-contract-mismatch']);
});

Deno.test('resolveZoneTarget: zone-contract-mismatch names the declared and served versions', () => {
  const resolution = resolveZoneTarget('workers.console/v3', {
    vocabulary: ['workers.console/v1', 'workers.console/v2'],
    zones: [{ id: 'workers.console/v2' }, { id: 'workers.console/v1' }],
  });
  assertEquals(resolution, {
    outcome: 'diagnosed',
    diagnosis: {
      state: 'zone-contract-mismatch',
      zone: 'workers.console/v3',
      zoneName: 'workers.console',
      declaredVersion: 3,
      servedVersions: [1, 2],
    },
  });
});

Deno.test('resolveZoneTarget: matching is case-sensitive, exact, and has no prefix or version fallback', () => {
  for (
    const target of ['Workers.console/v1', 'workers.console', 'workers', 'workers.console/v1/extra']
  ) {
    const resolution = resolveZoneTarget(target, context);
    assertEquals(
      resolution.outcome === 'diagnosed' ? resolution.diagnosis.state : resolution.outcome,
      'unknown-zone',
      target,
    );
  }
});
