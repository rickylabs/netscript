import { assertEquals } from '@std/assert';
import { findVersionDifferences, type LiveSite } from './check-live-versions.ts';

const VERSIONS = { stable: '1.2.3', canary: '1.2.4-canary.2', next: '2.0.0-alpha.1' };
const home = (version: string) =>
  `<meta name="netscript-version" content="${version}" />
   <code>deno run <span>jsr:@netscript/cli@</span>${version} init</code>
   <p>This page installs jsr:@netscript/cli@${version}.</p>`;
const LIVE: LiveSite = {
  labels: { stable: 'v1.2.3', canary: 'v1.2.4-canary.2', next: 'v2.0.0-alpha.1' },
  homes: {
    stable: home(VERSIONS.stable),
    canary: home(VERSIONS.canary),
    next: home(VERSIONS.next),
  },
};

Deno.test('a site with the published versions has no differences', () => {
  assertEquals(findVersionDifferences(VERSIONS, LIVE), []);
  const fromMain = { ...LIVE, labels: { ...LIVE.labels, stable: 'main' } };
  assertEquals(findVersionDifferences(VERSIONS, fromMain), []);
});

Deno.test('an old install command is a difference, also without the version metadata', () => {
  const homes = { ...LIVE.homes, next: '<code>jsr:@netscript/cli@1.2.3</code>' };
  assertEquals(findVersionDifferences(VERSIONS, { ...LIVE, homes }), [
    '/next/ shows 1.2.3, expected 2.0.0-alpha.1',
  ]);
});

Deno.test('a page without a version and a channel without a label are differences', () => {
  assertEquals(
    findVersionDifferences(VERSIONS, {
      labels: { stable: 'v1.2.3', canary: 'main' },
      homes: { ...LIVE.homes, canary: '<h1>404</h1>' },
    }),
    [
      'versions.json names main for canary, expected v1.2.4-canary.2',
      '/canary/ shows no version',
      'versions.json names nothing for next, expected v2.0.0-alpha.1',
    ],
  );
});

Deno.test('a line without a prerelease is labeled with its branch', () => {
  const released = { stable: '2.0.0', canary: '2.0.0', next: '2.0.0' };
  assertEquals(
    findVersionDifferences(released, {
      labels: { stable: 'v2.0.0', canary: 'main', next: 'next' },
      homes: { stable: home('2.0.0'), canary: home('2.0.0'), next: home('2.0.0') },
    }),
    [],
  );
});
