import { assertEquals } from '@std/assert';
import {
  DEVTOOLS_FAILURE_POLICY,
  DEVTOOLS_FAMILY,
  DEVTOOLS_ZONE_IDS,
  type DevToolsZoneDescriptor,
} from '@netscript/devtools-core';
import {
  APP_FAILURE_POLICY,
  APP_FAMILY,
  APP_ZONE_IDS,
  type ContributionDiagnosis,
  type ContributionEnvelope,
  defineAppDescriptor,
  defineFrontend,
  failsInstall,
  type FamilyFailurePolicy,
  type FamilyRef,
  negotiateEnvelope,
  resolveZoneTarget,
  routeEnvelope,
  type ZoneDescriptor,
} from '../mod.ts';

/** One host that mounts both families, the way a NetScript app with DevTools enabled does. */
const HOST_FAMILIES: readonly FamilyRef[] = [APP_FAMILY, DEVTOOLS_FAMILY];
const DEVTOOLS_ZONES: readonly DevToolsZoneDescriptor[] = DEVTOOLS_ZONE_IDS.map((id) => ({ id }));
const APP_ZONES: readonly ZoneDescriptor[] = APP_ZONE_IDS.map((id) => ({ id }));

const FAMILY_TABLE = {
  app: { policy: APP_FAILURE_POLICY, vocabulary: APP_ZONE_IDS, zones: APP_ZONES },
  devtools: {
    policy: DEVTOOLS_FAILURE_POLICY,
    vocabulary: DEVTOOLS_ZONE_IDS,
    zones: DEVTOOLS_ZONES,
  },
} as const;

interface TargetedContribution {
  readonly id: string;
  readonly zone: string;
}

interface InstallReport {
  readonly kept: readonly string[];
  readonly excluded: readonly ContributionDiagnosis[];
  readonly installFails: boolean;
}

/**
 * A minimal host install pass: route each envelope by family, match each contribution's zone, and
 * apply that family's failure policy. Policies may be overridden to prove they are what decides.
 */
function install(
  envelopes: readonly ContributionEnvelope[],
  policies: Partial<Record<keyof typeof FAMILY_TABLE, FamilyFailurePolicy>> = {},
): InstallReport {
  const kept: string[] = [];
  const excluded: ContributionDiagnosis[] = [];
  let installFails = false;
  for (const envelope of envelopes) {
    const negotiation = negotiateEnvelope(HOST_FAMILIES, envelope.contract);
    if (negotiation.outcome !== 'accepted') continue;
    const family = envelope.contract.family as keyof typeof FAMILY_TABLE;
    const table = FAMILY_TABLE[family];
    const policy = policies[family] ?? table.policy;
    for (const contribution of envelope.contributions as readonly TargetedContribution[]) {
      const resolution = resolveZoneTarget(contribution.zone, {
        vocabulary: table.vocabulary,
        zones: table.zones,
      });
      if (resolution.outcome === 'matched') {
        kept.push(`${family}:${contribution.id}`);
        continue;
      }
      excluded.push(resolution.diagnosis);
      installFails ||= failsInstall(policy, resolution.diagnosis.state);
    }
  }
  return { kept, excluded, installFails };
}

const appEnvelope = defineFrontend({
  pluginKind: 'webhooks',
  descriptors: [
    defineAppDescriptor({
      id: 'endpoint',
      apiMajor: 1,
      title: 'Endpoint',
      zone: 'pipeline.inspector.sections/v1',
      schema: { type: 'object', properties: { url: { type: 'string' } } },
    }),
  ],
});

/** A DevTools envelope whose only contribution targets a misspelled zone. */
const devtoolsTypoEnvelope: ContributionEnvelope = {
  contract: DEVTOOLS_FAMILY,
  pluginKind: 'webhooks',
  contributions: [{
    id: 'deliveries',
    apiMajor: 1,
    title: 'Deliveries',
    zone: 'workers.consle/v1',
  }],
};

Deno.test('mixed family: a DevTools typo is excluded and diagnosed while the app descriptor installs', () => {
  const report = install([appEnvelope, devtoolsTypoEnvelope]);
  assertEquals(report.kept, ['app:endpoint']);
  assertEquals(report.excluded, [{ state: 'unknown-zone', zone: 'workers.consle/v1' }]);
  assertEquals(report.installFails, false);
});

Deno.test('mixed family: envelope order does not change the outcome', () => {
  assertEquals(
    install([devtoolsTypoEnvelope, appEnvelope]),
    install([appEnvelope, devtoolsTypoEnvelope]),
  );
});

Deno.test('negative control: the same typo under the app failure policy fails the install', () => {
  const report = install([appEnvelope, devtoolsTypoEnvelope], { devtools: APP_FAILURE_POLICY });
  assertEquals(report.kept, ['app:endpoint']);
  assertEquals(report.installFails, true);
});

Deno.test('mixed family: an app contribution targeting an unknown zone fails the install', () => {
  const typo: ContributionEnvelope = {
    contract: APP_FAMILY,
    pluginKind: 'webhooks',
    contributions: [{
      id: 'broken',
      apiMajor: 1,
      title: 'Broken',
      zone: 'pipeline.inspectr.sections/v1',
    }],
  };
  const report = install([typo, devtoolsTypoEnvelope]);
  assertEquals(report.excluded.map((diagnosis) => diagnosis.state), [
    'unknown-zone',
    'unknown-zone',
  ]);
  assertEquals(report.installFails, true);
});

Deno.test('app negotiation: old host and new plugin, new host and old plugin', () => {
  const oldHost: readonly FamilyRef[] = [{ family: 'app', major: 1 }];
  const newHost: readonly FamilyRef[] = [{ family: 'app', major: 2 }, { family: 'app', major: 3 }];
  assertEquals(negotiateEnvelope(oldHost, { family: 'app', major: 2 }), {
    outcome: 'window-mismatch',
    diagnosis: { state: 'window-mismatch', family: 'app', declaredMajor: 2, hostMajors: [1] },
  });
  assertEquals(negotiateEnvelope(newHost, APP_FAMILY), {
    outcome: 'window-mismatch',
    diagnosis: { state: 'window-mismatch', family: 'app', declaredMajor: 1, hostMajors: [2, 3] },
  });
  assertEquals(negotiateEnvelope(newHost, { family: 'app', major: 2 }).outcome, 'accepted');
  assertEquals(failsInstall(APP_FAILURE_POLICY, 'window-mismatch'), true);
  assertEquals(failsInstall(DEVTOOLS_FAILURE_POLICY, 'window-mismatch'), false);
});

Deno.test('app negotiation: the DevTools projection routes app envelopes to the app projection', () => {
  assertEquals(routeEnvelope({ served: [DEVTOOLS_FAMILY], siblings: [APP_FAMILY] }, APP_FAMILY), {
    outcome: 'foreign-family',
    contract: APP_FAMILY,
  });
  // With no app projection at all, the same envelope is quarantined instead.
  assertEquals(
    routeEnvelope({ served: [DEVTOOLS_FAMILY], siblings: [] }, APP_FAMILY).outcome,
    'window-mismatch',
  );
});
