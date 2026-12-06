/**
 * The re-exported spine names no family-specific type: every type its public shapes reference is
 * reachable from this package, so a consumer can write the full `requires` shape without importing
 * the DevTools family.
 */
import { assertEquals } from '@std/assert';
import type { ContributionProcedureReference, ContributionRequires } from '../mod.ts';
import type { Equals } from './fixtures.ts';

type ProcedureEntry = NonNullable<ContributionRequires['procedures']>[number];

const procedureEntryIsNeutral: Equals<ProcedureEntry, string | ContributionProcedureReference> =
  true;

Deno.test('spine: a procedure request is a name or a family-neutral static reference', () => {
  const reference: ContributionProcedureReference = {
    protocol: { family: 'netscript.devtools-data', major: 1 },
    id: 'crons:queue-snapshot',
    module: '@acme/plugin-crons/devtools/procedures',
    export: 'queueSnapshotProcedure',
    kind: 'read',
  };
  const requires: ContributionRequires = { procedures: ['listRuns', reference] };
  assertEquals(procedureEntryIsNeutral, true);
  assertEquals(requires.procedures?.length, 2);
});
