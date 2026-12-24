import { assertRejects } from '@std/assert';
import { loadManifest } from '../content/manifest-loader.ts';
Deno.test('the reader rejects a different compiler version or mount', async () => {
  const file = await Deno.makeTempFile();
  try {
    await Deno.writeTextFile(
      file,
      JSON.stringify({
        schemaVersion: 1,
        baseUrl: 'https://example.org/next/',
        releaseVersion: 'example',
        outputDirectory: 'lume-abc',
      }),
    );
    await assertRejects(
      () => loadManifest(file, 'https://example.org/next/preview/', 'example'),
      Error,
      'mount',
    );
    await assertRejects(
      () => loadManifest(file, 'https://example.org/next/', 'other'),
      Error,
      'release',
    );
  } finally {
    await Deno.remove(file);
  }
});
