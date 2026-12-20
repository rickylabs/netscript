import { assertEquals, assertThrows } from '@std/assert';
import { isDocsPath, takeDocsRoot } from './docs-root.ts';

Deno.test('a tool reads docs/site unless the option names docs/content', () => {
  assertEquals(takeDocsRoot(['--check']), { docsRoot: 'docs/site', rest: ['--check'] });
  assertEquals(takeDocsRoot(['--docs-root', 'docs/content/', '--check']), {
    docsRoot: 'docs/content',
    rest: ['--check'],
  });
  for (const args of [['--docs-root'], ['--docs-root', 'docs']]) {
    assertThrows(() => takeDocsRoot(args), Error, 'Use docs/site or docs/content.');
  }
});

Deno.test('only a file below one of the two folders is a page', () => {
  for (const path of ['docs/site/a.md', '/repo/docs/content/a.md', 'docs\\content\\a.md']) {
    assertEquals(isDocsPath(path), true, path);
  }
  for (const path of ['docs/sites/a.md', 'mydocs/site/a.md', 'docs/architecture/a.md']) {
    assertEquals(isDocsPath(path), false, path);
  }
});
