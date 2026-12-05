import { assertEquals, assertThrows } from '@std/assert';
import {
  ContributionContractError,
  type ContributionIdentity,
  findIdentityCollisions,
  fullyQualifiedContributionId,
  type IdentityClaim,
  isContributionId,
} from '../mod.ts';
import { permutations } from './fixtures.ts';

const workers = (suffix: string): ContributionIdentity => ({
  packageName: '@netscript/plugin-workers',
  pluginKind: 'workers',
  installationId: `workers-${suffix}`,
  mountId: `workers-${suffix}`,
});

Deno.test('fullyQualifiedContributionId: two installations of one package produce distinct ids', () => {
  const east = fullyQualifiedContributionId(workers('east'), { id: 'jobs', apiMajor: 1 });
  const west = fullyQualifiedContributionId(workers('west'), { id: 'jobs', apiMajor: 1 });
  assertEquals([east, west], ['workers-east/jobs/v1', 'workers-west/jobs/v1']);
  assertEquals(
    findIdentityCollisions([
      { identity: workers('east'), family: 'app', id: 'jobs' },
      { identity: workers('west'), family: 'app', id: 'jobs' },
    ]),
    [],
  );
});

Deno.test('fullyQualifiedContributionId: the id derives from mountId, never packageName', () => {
  const identity = { ...workers('east'), packageName: '@acme/other-name' };
  assertEquals(
    fullyQualifiedContributionId(identity, { id: 'jobs', apiMajor: 2 }),
    'workers-east/jobs/v2',
  );
});

Deno.test('fullyQualifiedContributionId: an invalid slug or payload major is rejected', () => {
  for (const id of ['Jobs', '1jobs', 'jobs_list', '', 'jobs/v1']) {
    assertEquals(isContributionId(id), false, id);
    const error = assertThrows(
      () => fullyQualifiedContributionId({ mountId: 'workers' }, { id, apiMajor: 1 }),
      ContributionContractError,
    );
    assertEquals(error.code, 'invalid-contribution-id');
  }
  for (const apiMajor of [0, -1, 1.5]) {
    const error = assertThrows(
      () => fullyQualifiedContributionId({ mountId: 'workers' }, { id: 'jobs', apiMajor }),
      ContributionContractError,
    );
    assertEquals(error.code, 'invalid-api-major');
  }
});

Deno.test('findIdentityCollisions: a mountId shared by two installations is an error', () => {
  const collisions = findIdentityCollisions([
    { identity: { ...workers('east'), mountId: 'workers' }, family: 'app', id: 'jobs' },
    { identity: { ...workers('west'), mountId: 'workers' }, family: 'app', id: 'queue' },
  ]);
  assertEquals(collisions, [{
    kind: 'duplicate-mount-id',
    mountId: 'workers',
    installationIds: ['workers-east', 'workers-west'],
  }]);
});

Deno.test('findIdentityCollisions: a repeated id within one (installation, family) is an error', () => {
  const collisions = findIdentityCollisions([
    { identity: workers('east'), family: 'app', id: 'jobs' },
    { identity: workers('east'), family: 'app', id: 'jobs' },
    { identity: workers('east'), family: 'devtools', id: 'jobs' },
  ]);
  assertEquals(collisions, [{
    kind: 'duplicate-contribution-id',
    installationId: 'workers-east',
    family: 'app',
    id: 'jobs',
  }]);
});

Deno.test('findIdentityCollisions: the report is identical for every input order', () => {
  const claims: readonly IdentityClaim[] = [
    { identity: { ...workers('east'), mountId: 'shared' }, family: 'app', id: 'a' },
    { identity: { ...workers('west'), mountId: 'shared' }, family: 'app', id: 'a' },
    { identity: workers('north'), family: 'devtools', id: 'b' },
    { identity: workers('north'), family: 'devtools', id: 'b' },
  ];
  const reports = new Set(
    permutations(claims).map((input) => JSON.stringify(findIdentityCollisions(input))),
  );
  assertEquals(reports.size, 1);
});
