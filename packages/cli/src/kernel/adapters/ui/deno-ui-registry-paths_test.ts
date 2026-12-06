import { assertEquals, assertInstanceOf, assertRejects } from '@std/assert';
import { join } from '@std/path';
import { DenoUiRegistryPaths } from './deno-ui-registry-paths.ts';
import { PathContainmentError } from '../../domain/errors/path-containment-error.ts';

Deno.test('registry physical containment rejects source, destination and dangling symlink escapes', async () => {
  const directory = await Deno.makeTempDir();
  const root = join(directory, 'source');
  const outside = join(directory, 'outside');
  await Deno.mkdir(root);
  await Deno.mkdir(outside);
  const paths = new DenoUiRegistryPaths();
  try {
    await Deno.writeTextFile(join(outside, 'secret.ts'), 'outside');
    await Deno.symlink(join(outside, 'secret.ts'), join(root, 'source.ts'));
    await Deno.symlink(outside, join(root, 'output'));
    await Deno.symlink(join(outside, 'missing.ts'), join(root, 'dangling.ts'));
    await assertRejects(
      () => paths.assertContained(root, join(root, 'source.ts')),
      Error,
      'escapes',
    );
    await assertRejects(
      () => paths.assertContained(root, join(root, 'output', 'new.ts')),
      Error,
      'escapes',
    );
    await assertRejects(
      () => paths.assertContained(root, join(root, 'dangling.ts')),
      Error,
      'dangling',
    );
    await paths.assertContained(root, join(root, 'new', 'inside.ts'));
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test('registry containment reports the root itself as an escape, not an empty path', async () => {
  const root = await Deno.makeTempDir();
  try {
    const error = await assertRejects(() => new DenoUiRegistryPaths().assertContained(root, root));
    assertInstanceOf(error, PathContainmentError);
    assertEquals(error.violation, 'escape');
    assertEquals(error.target, '.');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
