/** A link of the landing page leads to a page and a section that exist. */
import { assertEquals, assertThrows } from '@std/assert';

const SITE = {
  baseUrl: 'https://example.com/docs/',
  pages: [{ logicalUrl: '/jobs/', headings: [{ id: 'delivery' }, { id: 'übersicht' }] }],
};

Deno.test('a link to a page or a section that does not exist stops the build', async () => {
  const file = await Deno.makeTempFile({ suffix: '.json' });
  const before = Deno.env.get('DOCS_SITE_FILE');
  try {
    await Deno.writeTextFile(file, JSON.stringify(SITE));
    Deno.env.set('DOCS_SITE_FILE', file);
    const { pageUrl } = await import('../../landing/links.ts');
    assertEquals(pageUrl('/jobs/#delivery'), '/docs/jobs/#delivery');
    assertEquals(pageUrl('/jobs/#%C3%BCbersicht'), '/docs/jobs/#%C3%BCbersicht');
    assertEquals(pageUrl('/benchmarks/?vs=gin'), '/docs/benchmarks/?vs=gin');
    assertThrows(() => pageUrl('/job/'), Error, 'which does not exist');
    assertThrows(() => pageUrl('/jobs/#lease'), Error, 'has no section #lease');
    for (const path of ['https://example.com/#x', '//example.com/jobs/', 'jobs/', '/jobs/#']) {
      assertThrows(() => pageUrl(path), Error, 'is no address of the documentation');
    }
  } finally {
    if (before === undefined) Deno.env.delete('DOCS_SITE_FILE');
    else Deno.env.set('DOCS_SITE_FILE', before);
    await Deno.remove(file);
  }
});
