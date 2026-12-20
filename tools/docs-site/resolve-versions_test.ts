import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  channelTags,
  CLI_META_URL,
  readDocsVersions,
  requestDocsVersions,
  selectDocsVersions,
} from './resolve-versions.ts';

const published = (...versions: string[]) =>
  Object.fromEntries(versions.map((version) => [version, {}]));

Deno.test('each channel gets the highest version of its line above latest', () => {
  assertEquals(
    selectDocsVersions({
      latest: '1.2.3',
      versions: published(
        '1.2.3',
        '1.2.4-canary.9',
        '1.2.4-canary.10',
        '1.2.3-canary.99',
        '2.0.0-alpha.12',
        '2.0.0-beta.1',
        '2.0.0-beta.1.canary.4',
        '0.9.0-rc.7',
      ),
    }),
    { stable: '1.2.3', canary: '1.2.4-canary.10', next: '2.0.0-beta.1.canary.4' },
  );
});

Deno.test('a channel without a prerelease above latest shows latest', () => {
  assertEquals(
    selectDocsVersions({
      latest: '2.0.0',
      versions: published('2.0.0', '2.0.0-rc.1', '1.9.0-canary.2'),
    }),
    { stable: '2.0.0', canary: '2.0.0', next: '2.0.0' },
  );
});

Deno.test('a yanked version is skipped', () => {
  assertEquals(
    selectDocsVersions({
      latest: '1.0.0',
      versions: { ...published('1.0.0', '1.0.1-canary.1'), '1.0.1-canary.2': { yanked: true } },
    }).canary,
    '1.0.1-canary.1',
  );
});

Deno.test('metadata without a stable latest version is an error', () => {
  for (const meta of [null, {}, { latest: '1.0.0' }, { latest: '1.0.0-rc.1', versions: {} }]) {
    assertThrows(() => selectDocsVersions(meta), TypeError, 'no stable "latest" version');
  }
});

Deno.test('a failed request names the address and the status', async () => {
  await assertRejects(
    () => requestDocsVersions(() => Promise.resolve(new Response('', { status: 503 }))),
    Error,
    `${CLI_META_URL} answered with status 503.`,
  );
  await assertRejects(
    () => requestDocsVersions(() => Promise.reject(new TypeError('connection refused'))),
    Error,
    `${CLI_META_URL} did not answer: connection refused`,
  );
});

Deno.test('a version file keeps its three versions and fails without one of them', async () => {
  const path = await Deno.makeTempFile({ suffix: '.json' });
  try {
    const versions = { stable: '1.0.0', canary: '1.0.1-canary.1', next: '1.0.0' };
    await Deno.writeTextFile(path, JSON.stringify(versions));
    assertEquals(readDocsVersions(path), versions);
    await Deno.writeTextFile(path, JSON.stringify({ stable: '1.0.0', next: '1.0.0' }));
    assertThrows(() => readDocsVersions(path), TypeError, 'needs the versions');
  } finally {
    await Deno.remove(path);
  }
});

Deno.test('channel labels are the release tags of the same versions', () => {
  const tags = channelTags(['1.2.3', '1.2.4-canary.2', '2.0.0-alpha.1']);
  assertEquals(
    [tags.stableVersion, tags.canaryVersion, tags.nextVersion],
    ['v1.2.3', 'v1.2.4-canary.2', 'v2.0.0-alpha.1'],
  );
  const released = channelTags(['2.0.0', '2.0.0', '2.0.0']);
  assertEquals([released.canaryVersion, released.nextVersion], ['main', 'next']);
});
