import { assertEquals, assertInstanceOf, assertRejects } from '@std/assert';
import { join } from '@std/path';

import { DenoFileSystem } from '../../adapters/runtime/file-system/deno-file-system.ts';
import {
  PathContainmentError,
  type PathContainmentViolation,
} from '../../domain/errors/path-containment-error.ts';
import { createPathContainment, type PathAlias, resolveContainedPath } from './path-containment.ts';

const UI_ALIASES: readonly PathAlias[] = [
  ['@ui/', 'components/ui/'],
  ['@lib/', 'lib/'],
  ['~/', ''],
];

async function assertViolation(
  root: string,
  target: string,
  violation: PathContainmentViolation,
  options: Parameters<typeof resolveContainedPath>[2] = {},
): Promise<void> {
  const error = await assertRejects(() => resolveContainedPath(root, target, options));
  assertInstanceOf(error, PathContainmentError);
  assertEquals(error.violation, violation);
  assertEquals(error.target, target);
}

// G-1 (RFC 0005 §9 INV-1 / §14 W1-c): each escape below is rejected before any caller can write.
Deno.test('G-1: an absolute target is rejected', async () => {
  await assertViolation('/workspace/app', '/etc/x', 'absolute', { aliases: UI_ALIASES });
});

Deno.test('G-1: a parent-relative target that leaves the root is rejected', async () => {
  await assertViolation('/workspace/app', '../../x', 'escape', { aliases: UI_ALIASES });
  await assertViolation('/workspace/app', 'a/../../x', 'escape', { aliases: UI_ALIASES });
});

Deno.test('G-1: an aliased target that leaves its alias directory is rejected', async () => {
  await assertViolation('/workspace/app', '@ui/../../x', 'escape', { aliases: UI_ALIASES });
  await assertViolation('/workspace/app', '@ui/../x', 'escape', { aliases: UI_ALIASES });
  await assertViolation('/workspace/app', '@ui//etc/x', 'absolute', { aliases: UI_ALIASES });
});

Deno.test('G-1: empty targets and the root itself are rejected', async () => {
  await assertViolation('/workspace/app', '', 'invalid');
  await assertViolation('/workspace/app', 'a\0b', 'invalid');
  await assertViolation('/workspace/app', '.', 'escape');
  await assertViolation('/workspace/app', 'a/..', 'escape');
  await assertViolation('/workspace/app', '~/', 'escape', { aliases: UI_ALIASES });
});

Deno.test('G-1: contained targets resolve, with aliases expanded', async () => {
  const containment = await createPathContainment('/workspace/app/', { aliases: UI_ALIASES });
  assertEquals(containment.root, { path: '/workspace/app', physicalPath: '/workspace/app' });
  assertEquals(await containment.resolve('@ui/button.tsx'), {
    path: '/workspace/app/components/ui/button.tsx',
    physicalPath: '/workspace/app/components/ui/button.tsx',
  });
  assertEquals(
    (await containment.resolve('@ui/forms/../field.tsx')).path,
    '/workspace/app/components/ui/field.tsx',
  );
  assertEquals((await containment.resolve('~/deno.json')).path, '/workspace/app/deno.json');
  assertEquals((await containment.resolve('a/../b.ts')).path, '/workspace/app/b.ts');
  assertEquals(
    (await containment.resolve('.netscript/generated/x.ts')).path,
    '/workspace/app/.netscript/generated/x.ts',
  );
});

Deno.test('G-1: the error names the root, the target and the violation', async () => {
  const error = await assertRejects(
    () => resolveContainedPath('/workspace/app', '../../x'),
    PathContainmentError,
  );
  assertEquals(error.root, '/workspace/app');
  assertEquals(error.name, 'PathContainmentError');
  assertEquals(
    error.message,
    'Path "../../x" resolves outside /workspace/app; contributed paths must stay inside it.',
  );
});

Deno.test('G-1: a symlink escape is rejected through the physical location', async () => {
  const fixture = await Deno.makeTempDir({ prefix: 'netscript-containment-' });
  const root = join(fixture, 'project');
  const outside = join(fixture, 'outside');
  try {
    await Deno.mkdir(join(root, 'components'), { recursive: true });
    await Deno.mkdir(outside);
    await Deno.symlink(outside, join(root, 'components', 'ui'));
    await Deno.symlink(join(outside, 'missing.ts'), join(root, 'dangling.ts'));
    const fs = new DenoFileSystem();

    await assertViolation(root, '@ui/button.tsx', 'link-escape', { aliases: UI_ALIASES, fs });
    await assertViolation(root, 'components/ui/nested/new.tsx', 'link-escape', { fs });
    await assertViolation(root, 'dangling.ts', 'unresolved', { fs });

    // Lexical containment alone cannot see the link: the same target passes without `fs`.
    assertEquals(
      (await resolveContainedPath(root, '@ui/button.tsx', { aliases: UI_ALIASES })).path,
      join(root, 'components', 'ui', 'button.tsx'),
    );
    const inside = await resolveContainedPath(root, 'lib/new/cn.ts', { fs });
    assertEquals(inside.path, join(root, 'lib', 'new', 'cn.ts'));
    assertEquals(inside.physicalPath, join(await Deno.realPath(root), 'lib', 'new', 'cn.ts'));
    assertEquals(await Array.fromAsync(Deno.readDir(outside)), []);
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

Deno.test('G-1: a root reached through a symlink stays usable and reports its physical path', async () => {
  const fixture = await Deno.makeTempDir({ prefix: 'netscript-containment-' });
  const real = join(fixture, 'real');
  const linked = join(fixture, 'linked');
  try {
    await Deno.mkdir(real);
    await Deno.symlink(real, linked);
    const containment = await createPathContainment(linked, { fs: new DenoFileSystem() });
    assertEquals(containment.root, { path: linked, physicalPath: await Deno.realPath(real) });
    assertEquals(await containment.resolve('a.ts'), {
      path: join(linked, 'a.ts'),
      physicalPath: join(await Deno.realPath(real), 'a.ts'),
    });
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});
