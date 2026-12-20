import { assertEquals, assertRejects } from '@std/assert';
import { join } from 'jsr:@std/path@^1';
import {
  countVisibleWordsWithoutCode,
  measureWalks,
  normalizeSitePath,
  type WalkDefinition,
} from './walks.ts';

Deno.test('normalizeSitePath strips base path, index.html, query and hash', () => {
  assertEquals(normalizeSitePath('/netscript/quickstart/#verify', '/netscript/'), '/quickstart/');
  assertEquals(normalizeSitePath('/netscript/', '/netscript/'), '/');
  assertEquals(normalizeSitePath('/guides/jobs/index.html?x=1', '/'), '/guides/jobs/');
});

Deno.test('countVisibleWordsWithoutCode strips pre, code, script, style and svg', () => {
  const html = `
    <p>Start the local stack with <code>deno task aspire:start</code>.</p>
    <pre><code>netscript init my-app --yes</code></pre>
    <svg><text>Diagram label</text></svg>
    <script>const ignored = "words";</script>
    <p>Two more words.</p>
  `;
  assertEquals(countVisibleWordsWithoutCode(html), 8);
});

Deno.test('measureWalks counts clicks, pages and visible words deterministically and supports dead ends', async () => {
  const site = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(site, 'quickstart'), { recursive: true });
    await Deno.writeTextFile(
      join(site, 'index.html'),
      `<!doctype html><html><body><article class="ns-prose">
        <p>Welcome home.</p>
        <a href="/netscript/quickstart/">Quickstart</a>
      </article></body></html>`,
    );
    await Deno.writeTextFile(
      join(site, 'quickstart/index.html'),
      `<!doctype html><html><body><article class="ns-prose">
        <h1>Quickstart</h1>
        <p>Install the tool first.</p>
        <pre><code>netscript init</code></pre>
        <h2 id="verify">Verify</h2>
        <p>After the answer.</p>
      </article></body></html>`,
    );

    const walks: WalkDefinition[] = [
      {
        id: 'w1',
        group: 0,
        task: 'First run',
        kind: 'ux-study',
        old: { start: '/', steps: ['/quickstart/'], answerAnchor: 'verify' },
        new: null,
      },
      {
        id: 'w2',
        group: 13,
        task: 'Upgrade',
        kind: 'ux-study',
        old: { start: '/', steps: [], answerAnchor: null },
        new: null,
      },
    ];

    const report = await measureWalks({
      walks,
      siteDir: site,
      side: 'old',
      basePath: '/netscript/',
    });
    assertEquals(report.reachedWalks, 1);
    assertEquals(report.deadEnds, 1);
    assertEquals(report.walks[0], {
      id: 'w1',
      group: 0,
      task: 'First run',
      kind: 'ux-study',
      reached: true,
      clicks: 1,
      pages: 2,
      wordsBeforeAnswer: 7,
      finalPage: '/quickstart/',
      answerAnchor: 'verify',
    });
    assertEquals(report.walks[1].reached, false);
    assertEquals(report.walks[1].clicks, null);

    const broken: WalkDefinition[] = [
      {
        id: 'bad',
        group: 0,
        task: 'Broken link',
        kind: 'new',
        old: { start: '/', steps: ['/missing/'], answerAnchor: 'verify' },
        new: null,
      },
    ];
    await assertRejects(
      () => measureWalks({ walks: broken, siteDir: site, side: 'old', basePath: '/netscript/' }),
      Error,
      'no matching href exists',
    );
  } finally {
    await Deno.remove(site, { recursive: true });
  }
});
