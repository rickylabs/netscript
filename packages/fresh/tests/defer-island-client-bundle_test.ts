import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { fromFileUrl } from '@std/path';
import { buildFixture, islandEntries, readClientAsset } from './_fixtures/vite-runtime.ts';

const FIXTURE_ROOT = fromFileUrl(
  new URL('./fixtures/defer-island-client/', import.meta.url),
);

Deno.test('vite build emits the registered defer island in the client bundle', async () => {
  const outputDir = await Deno.makeTempDir({ prefix: 'netscript-defer-island-' });

  try {
    await buildFixture(FIXTURE_ROOT, outputDir);
    const entries = await islandEntries(outputDir);
    assertEquals(entries.length, 1, 'Expected exactly one registered island client entry');
    const islandEntry = entries[0];
    assert(islandEntry.isEntry, 'Expected the defer island chunk to be a client entry');
    assertStringIncludes(
      `${islandEntry.name ?? ''} ${islandEntry.src ?? ''}`,
      'defer',
      'Expected the emitted island entry metadata to identify the defer island',
    );

    const islandBundle = await readClientAsset(outputDir, islandEntry.file);
    assertStringIncludes(
      islandBundle,
      'partial-miss',
      'Expected the defer client policy to be present in the emitted island bundle',
    );
  } finally {
    await Deno.remove(outputDir, { recursive: true });
  }
});

Deno.test('vite build copies the files of static/ to the public output', async () => {
  const outputDir = await Deno.makeTempDir({ prefix: 'netscript-static-files-' });

  try {
    await buildFixture(FIXTURE_ROOT, outputDir);
    assertEquals(
      await readClientAsset(outputDir, 'pictures/square.svg'),
      await Deno.readTextFile(new URL('./static/pictures/square.svg', `file://${FIXTURE_ROOT}`)),
    );
  } finally {
    await Deno.remove(outputDir, { recursive: true });
  }
});
