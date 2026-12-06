/**
 * Compiled fixtures from the DevTools contribution RFC. The worked envelope keeps the RFC's shape;
 * a contract change that breaks it fails type-checking here.
 */
import { assertEquals } from '@std/assert';
import { DEVTOOLS_FAMILY } from '@netscript/devtools-core/contracts/v1';
import type {
  ContributionEnvelope,
  DevToolsContributionBase,
  DevToolsContributionEnvelope,
} from '@netscript/devtools-core/contracts/v1';

// Stand-in for `./devtools/panels/queue.ts`; the panel kind's render contract is not part of v1.
const cronsQueuePanel: DevToolsContributionBase & { readonly zone: 'plugin.detail/v1' } = {
  id: 'queue',
  apiMajor: 1,
  title: 'Cron queue',
  zone: 'plugin.detail/v1',
};

// Worked example, step 2: the pointed-to export of `@acme/plugin-crons/devtools.ts`.
const envelope: ContributionEnvelope = {
  contract: DEVTOOLS_FAMILY, // { family: 'devtools', major: 1 } — the negotiation handshake (§6)
  pluginKind: 'crons',
  contributions: [cronsQueuePanel], // validated by the devtools family schema, not the envelope
  requires: {
    procedures: [{
      protocol: { family: 'netscript.devtools-data', major: 1 },
      id: 'crons:queue-snapshot', // MUST be prefixed `<pluginId>:` — enforced at generation (D-6.4)
      module: '@acme/plugin-crons/devtools/procedures',
      export: 'queueSnapshotProcedure',
      kind: 'read', // v1 is read-only; 'mutate' is owner fork OF-D3
    }],
  },
};

// The DevTools family narrows procedure requests to static references.
const devtoolsEnvelope: DevToolsContributionEnvelope = {
  contract: DEVTOOLS_FAMILY,
  pluginKind: 'crons',
  contributions: [cronsQueuePanel],
  // @ts-expect-error The DevTools family references procedures by module export, not by name.
  requires: { procedures: ['crons:queue-snapshot'] },
};

Deno.test('RFC fixtures: the worked DevTools envelope compiles with a typed procedure reference', () => {
  assertEquals(envelope.contract, DEVTOOLS_FAMILY);
  const [reference] = envelope.requires?.procedures ?? [];
  assertEquals(typeof reference === 'object' ? reference.id : reference, 'crons:queue-snapshot');
  assertEquals(devtoolsEnvelope.pluginKind, 'crons');
});
