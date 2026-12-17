import { assertEquals, assertThrows } from '@std/assert';
import {
  buildDefaultChannels,
  buildVersionsManifest,
  normalizeMountPath,
  parseDocsChannel,
  readOptionalEnv,
  resolveChannelFromTags,
  resolveDocsSiteBaseUrl,
  rewriteChannelHref,
} from './channels.ts';

Deno.test('readOptionalEnv returns undefined safely when --allow-env is not granted', () => {
  assertEquals(readOptionalEnv('DOCS_CHANNEL'), undefined);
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

Deno.test('resolveChannelFromTags selects highest stable, canary, and next preview tags', () => {
  const resolved = resolveChannelFromTags(
    [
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
  assertEquals(resolved.canaryVersion, '0.0.12-canary.7');
  assertEquals(resolved.nextTag, 'v0.1.0-rc.1.canary.2');
  assertEquals(resolved.nextVersion, '0.1.0-rc.1.canary.2');

  const manifest = buildVersionsManifest('https://rickylabs.github.io', '/netscript/', resolved);
  assertEquals(manifest.schemaVersion, 1);
  assertEquals(manifest.channels.map((c) => [c.id, c.version, c.mountPath, c.href]), [
    ['stable', 'v0.0.11', '/netscript/', 'https://rickylabs.github.io/netscript/'],
    [
      'canary',
      '0.0.12-canary.7',
      '/netscript/canary/',
      'https://rickylabs.github.io/netscript/canary/',
    ],
    [
      'next',
      '0.1.0-rc.1.canary.2',
      '/netscript/next/',
      'https://rickylabs.github.io/netscript/next/',
    ],
  ]);
});

Deno.test('resolveChannelFromTags falls back cleanly when next tags do not yet exist', () => {
  const resolved = resolveChannelFromTags(['v0.0.11', 'v0.0.12-canary.6'], '0.0.11');
  assertEquals(resolved.stableVersion, 'v0.0.11');
  assertEquals(resolved.canaryVersion, '0.0.12-canary.6');
  assertEquals(resolved.nextTag, undefined);
  assertEquals(resolved.nextVersion, 'next');
});

Deno.test('rewriteChannelHref preserves relative page paths across channel mounts', () => {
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
    rewriteChannelHref('/unrelated/page/', '/netscript/', '/netscript/next/'),
    '/netscript/next/',
  );
  assertEquals(normalizeMountPath('netscript'), '/netscript/');
  assertEquals(
    buildDefaultChannels('https://rickylabs.github.io', '/netscript/', '0.0.11').length,
    3,
  );
});
