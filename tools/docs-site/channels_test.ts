import { assertEquals, assertThrows } from '@std/assert';
import {
  buildDefaultChannels,
  buildVersionsManifest,
  channelCliVersion,
  normalizeMountPath,
  parseDocsChannel,
  readOptionalEnv,
  resolveChannelFromTags,
  resolveDocsSiteBaseUrl,
  rewriteChannelHref,
} from './channels.ts';

Deno.test('readOptionalEnv never throws and returns undefined when env permission is denied', () => {
  const granted = Deno.permissions.querySync({ name: 'env', variable: 'DOCS_CHANNEL' }).state ===
    'granted';
  const value = readOptionalEnv('DOCS_CHANNEL');
  if (!granted) {
    assertEquals(value, undefined);
  } else {
    assertEquals(value, Deno.env.get('DOCS_CHANNEL'));
  }
});

Deno.test('parseDocsChannel defaults to stable and rejects unknown channels', () => {
  assertEquals(parseDocsChannel(undefined), 'stable');
  assertEquals(parseDocsChannel(''), 'stable');
  assertEquals(parseDocsChannel('CANARY'), 'canary');
  assertEquals(parseDocsChannel('next'), 'next');
  assertThrows(() => parseDocsChannel('preview'), TypeError);
});

Deno.test('resolveDocsSiteBaseUrl preserves default and normalizes overrides', () => {
  const fallback = 'https://rickylabs.github.io/netscript/';
  assertEquals(resolveDocsSiteBaseUrl(fallback).href, fallback);
  assertEquals(
    resolveDocsSiteBaseUrl(fallback, 'https://rickylabs.github.io/netscript/next').href,
    'https://rickylabs.github.io/netscript/next/',
  );
  assertThrows(() => resolveDocsSiteBaseUrl(fallback, 'javascript:alert(1)'), TypeError);
});

Deno.test('resolveChannelFromTags selects highest stable, canary, and next tags above stable', () => {
  const resolved = resolveChannelFromTags(
    [
      'v0.0.1-beta.11',
      'v0.0.10',
      'v0.0.11',
      'v0.0.11-canary.5',
      'v0.0.12-canary.6',
      'v0.0.12-canary.7',
      'v0.1.0-alpha.1',
      'v0.1.0-alpha.2',
      'v0.1.0-rc.1',
      'v0.1.0-rc.1.canary.2',
    ],
    '0.0.11',
  );
  assertEquals(resolved.stableTag, 'v0.0.11');
  assertEquals(resolved.stableVersion, 'v0.0.11');
  assertEquals(resolved.canaryTag, 'v0.0.12-canary.7');
  assertEquals(resolved.canaryVersion, 'v0.0.12-canary.7');
  assertEquals(resolved.nextTag, 'v0.1.0-rc.1.canary.2');
  assertEquals(resolved.nextVersion, 'v0.1.0-rc.1.canary.2');

  const manifest = buildVersionsManifest('https://rickylabs.github.io', '/netscript/', {
    stable: resolved.stableVersion,
    canary: resolved.canaryVersion,
    next: resolved.nextVersion,
  });
  assertEquals(manifest.schemaVersion, 1);
  assertEquals(manifest.channels.map((c) => [c.id, c.version, c.mountPath, c.href]), [
    ['stable', 'v0.0.11', '/netscript/', 'https://rickylabs.github.io/netscript/'],
    [
      'canary',
      'v0.0.12-canary.7',
      '/netscript/canary/',
      'https://rickylabs.github.io/netscript/canary/',
    ],
    [
      'next',
      'v0.1.0-rc.1.canary.2',
      '/netscript/next/',
      'https://rickylabs.github.io/netscript/next/',
    ],
  ]);
});

Deno.test('resolveChannelFromTags ignores historical prereleases at or below latest stable core', () => {
  const resolved = resolveChannelFromTags(
    ['v0.0.1-beta.11', 'v0.0.11-canary.5', 'v0.0.11', 'v0.0.12-canary.6'],
    '0.0.11',
  );
  assertEquals(resolved.stableTag, 'v0.0.11');
  assertEquals(resolved.stableVersion, 'v0.0.11');
  assertEquals(resolved.canaryTag, 'v0.0.12-canary.6');
  assertEquals(resolved.canaryVersion, 'v0.0.12-canary.6');
  assertEquals(resolved.nextTag, undefined);
  assertEquals(resolved.nextVersion, 'next');

  const afterStable = resolveChannelFromTags(
    ['v0.0.1-beta.11', 'v0.0.11', 'v0.0.12-canary.7', 'v0.0.12'],
    '0.0.12',
  );
  assertEquals(afterStable.stableVersion, 'v0.0.12');
  assertEquals(afterStable.canaryTag, undefined);
  assertEquals(afterStable.canaryVersion, 'main');
  assertEquals(afterStable.nextTag, undefined);
  assertEquals(afterStable.nextVersion, 'next');
});

Deno.test('resolveChannelFromTags recognizes RFC 0025 preview-* tags as the next channel', () => {
  const resolved = resolveChannelFromTags(
    [
      'v0.0.11',
      'v0.0.12-canary.7',
      'preview-0.1.0-alpha.1',
      'preview-0.1.0-alpha.2',
      'preview-0.0.10-alpha.9',
    ],
    '0.0.11',
  );
  assertEquals(resolved.stableTag, 'v0.0.11');
  assertEquals(resolved.stableVersion, 'v0.0.11');
  assertEquals(resolved.canaryTag, 'v0.0.12-canary.7');
  assertEquals(resolved.canaryVersion, 'v0.0.12-canary.7');
  assertEquals(resolved.nextTag, 'preview-0.1.0-alpha.2');
  assertEquals(resolved.nextVersion, 'preview-0.1.0-alpha.2');
});

Deno.test('resolveChannelFromTags ignores preview-* tags at or below latest stable core', () => {
  const resolved = resolveChannelFromTags(
    ['v0.0.11', 'preview-0.0.11-alpha.1', 'v0.1.0'],
    '0.0.11',
  );
  assertEquals(resolved.stableVersion, 'v0.1.0');
  assertEquals(resolved.nextTag, undefined);
  assertEquals(resolved.nextVersion, 'next');
});

Deno.test('channelCliVersion reads the release tag and keeps the package version for branches', () => {
  assertEquals(channelCliVersion('v1.2.3', '9.9.9'), '1.2.3');
  assertEquals(channelCliVersion('v1.2.4-canary.5', '9.9.9'), '1.2.4-canary.5');
  assertEquals(channelCliVersion('preview-2.0.0-alpha.3', '9.9.9'), '2.0.0-alpha.3');
  for (const label of ['main', 'next', '', 'preview-latest']) {
    assertEquals(channelCliVersion(label, '9.9.9'), '9.9.9');
  }
});

Deno.test('buildVersionsManifest omits next channel when next version is omitted', () => {
  const manifest = buildVersionsManifest('https://rickylabs.github.io', '/netscript/', {
    stable: 'main',
    canary: 'v0.0.12-canary.6',
  });
  assertEquals(manifest.channels.map((c) => [c.id, c.version]), [
    ['stable', 'main'],
    ['canary', 'v0.0.12-canary.6'],
  ]);
});

Deno.test('rewriteChannelHref preserves relative paths on mount and returns undefined off mount', () => {
  assertEquals(
    rewriteChannelHref('/netscript/canary/quickstart/', '/netscript/canary/', '/netscript/next/'),
    '/netscript/next/quickstart/',
  );
  assertEquals(
    rewriteChannelHref('/netscript/reference/service/', '/netscript/', '/netscript/canary/'),
    '/netscript/canary/reference/service/',
  );
  assertEquals(
    rewriteChannelHref('/netscript/next/', '/netscript/next/', '/netscript/'),
    '/netscript/',
  );
  assertEquals(
    rewriteChannelHref('/quickstart/', '/netscript/', '/netscript/next/'),
    undefined,
  );
  assertEquals(normalizeMountPath('netscript'), '/netscript/');
  assertEquals(
    buildDefaultChannels('https://rickylabs.github.io', '/netscript/', '0.0.11').length,
    3,
  );
});
