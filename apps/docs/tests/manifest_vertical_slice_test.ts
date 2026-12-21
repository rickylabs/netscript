import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { enhanceCode, loadManifest } from '../content/manifest-loader.ts';
Deno.test('contextual enhancement changes only TS syntax spans inside a code fence', () => {
  const source =
    '<pre><code class="language-ts hljs language-typescript">const n = &lt;T&gt;(&amp;value);\n</code></pre>';
  const frame = '<div class="ns-tabbed"><code>inline</code>' + source +
    '<script>run()</script></div>';
  const result = enhanceCode(frame);
  assertStringIncludes(result, 'class="code-keyword"');
  assertEquals(result.replace(/<\/?span(?: class="code-[a-z]+")?>/g, ''), frame);
});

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
