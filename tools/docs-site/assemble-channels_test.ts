import { assertEquals, assertThrows } from '@std/assert';
import { assertSafeOutputDir, selectChannelPlan } from './assemble-channels.ts';
import { resolveChannelFromTags } from './channels.ts';

Deno.test('selectChannelPlan labels stable honestly as main when stable tag predates switcher', () => {
  const resolved = resolveChannelFromTags(
    ['v0.0.1-beta.11', 'v0.0.11', 'v0.0.12-canary.6'],
    '0.0.11',
  );
  const plan = selectChannelPlan({
    resolved,
    mainRef: 'origin/main',
    stableTagSupportsSwitcher: false,
    hasNextRef: true,
    nextRef: 'origin/next',
    nextRefSupportsSwitcher: false,
  });

  assertEquals(plan.builds.map((b) => [b.channel, b.ref, b.label, b.mountPath]), [
    ['stable', 'origin/main', 'main', '/netscript/'],
    ['canary', 'origin/main', 'v0.0.12-canary.6', '/netscript/canary/'],
  ]);
  assertEquals(plan.manifest.channels.map((c) => [c.id, c.version]), [
    ['stable', 'main'],
    ['canary', 'v0.0.12-canary.6'],
  ]);
});

Deno.test('selectChannelPlan builds all 3 channels when stable tag and next branch carry switcher', () => {
  const resolved = resolveChannelFromTags(
    ['v0.0.1-beta.11', 'v0.0.11', 'v0.0.12', 'v0.0.13-canary.1', 'v0.1.0-alpha.1'],
    '0.0.12',
  );
  const plan = selectChannelPlan({
    resolved,
    mainRef: 'origin/main',
    stableTagSupportsSwitcher: true,
    hasNextRef: true,
    nextRef: 'origin/next',
    nextRefSupportsSwitcher: true,
  });

  assertEquals(plan.builds.map((b) => [b.channel, b.ref, b.label, b.mountPath]), [
    ['stable', 'v0.0.12', 'v0.0.12', '/netscript/'],
    ['canary', 'origin/main', 'v0.0.13-canary.1', '/netscript/canary/'],
    ['next', 'origin/next', 'v0.1.0-alpha.1', '/netscript/next/'],
  ]);
  assertEquals(plan.manifest.channels.map((c) => [c.id, c.version, c.mountPath]), [
    ['stable', 'v0.0.12', '/netscript/'],
    ['canary', 'v0.0.13-canary.1', '/netscript/canary/'],
    ['next', 'v0.1.0-alpha.1', '/netscript/next/'],
  ]);
});

Deno.test('selectChannelPlan labels next with the latest RFC 0025 preview-* tag', () => {
  const resolved = resolveChannelFromTags(
    ['v0.0.11', 'v0.0.12-canary.7', 'preview-0.1.0-alpha.1', 'preview-0.1.0-alpha.2'],
    '0.0.11',
  );
  const plan = selectChannelPlan({
    resolved,
    mainRef: 'origin/main',
    stableTagSupportsSwitcher: true,
    hasNextRef: true,
    nextRef: 'origin/next',
    nextRefSupportsSwitcher: true,
  });
  assertEquals(plan.builds.map((b) => [b.channel, b.ref, b.label]), [
    ['stable', 'v0.0.11', 'v0.0.11'],
    ['canary', 'origin/main', 'v0.0.12-canary.7'],
    ['next', 'origin/next', 'preview-0.1.0-alpha.2'],
  ]);
  assertEquals(plan.manifest.channels.map((c) => [c.id, c.version]), [
    ['stable', 'v0.0.11'],
    ['canary', 'v0.0.12-canary.7'],
    ['next', 'preview-0.1.0-alpha.2'],
  ]);
});

Deno.test('assertSafeOutputDir permits nested repo or temp directories and rejects unsafe roots', () => {
  assertSafeOutputDir('/workspace/repo/.llm/tmp/pages-combined', '/workspace/repo');
  assertSafeOutputDir('/tmp/pages-combined', '/workspace/repo');
  assertThrows(() => assertSafeOutputDir('/', '/workspace/repo'), Error);
  assertThrows(() => assertSafeOutputDir('/workspace/repo', '/workspace/repo'), Error);
  assertThrows(() => assertSafeOutputDir('/home/agent', '/workspace/repo'), Error);
});
