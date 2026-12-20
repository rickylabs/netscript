import { assert, assertEquals, assertRejects } from '@std/assert';
import { join } from 'jsr:@std/path@^1';
import {
  countVisibleWordsWithoutCode,
  extractVisibleLinks,
  findAnchorOffset,
  measureWalks,
  normalizeSitePath,
  resolveVisibleLinkHref,
  validateWalkAnswerEvidence,
  type WalkDefinition,
} from './walks.ts';

Deno.test('normalizeSitePath and resolveVisibleLinkHref handle base path and relative URLs', () => {
  assertEquals(normalizeSitePath('/netscript/quickstart/#verify', '/netscript/'), '/quickstart/');
  assertEquals(normalizeSitePath('/netscript/', '/netscript/'), '/');
  assertEquals(normalizeSitePath('/guides/jobs/index.html?x=1', '/'), '/guides/jobs/');

  assertEquals(
    resolveVisibleLinkHref('../other/', '/guides/jobs/', '/netscript/'),
    '/guides/other/',
  );
  assertEquals(resolveVisibleLinkHref('./child/', '/guides/', '/netscript/'), '/guides/child/');
  assertEquals(resolveVisibleLinkHref('/other-app/page/', '/guides/', '/netscript/'), null);
  assertEquals(resolveVisibleLinkHref('https://example.com/x', '/', '/netscript/'), null);
  assertEquals(resolveVisibleLinkHref('#local', '/', '/netscript/'), null);
});

Deno.test('countVisibleWordsWithoutCode excludes hidden elements, sr-only, code, script, style, comments, and svg', () => {
  const html = `
    <!-- commented words ignored -->
    <p>Start the local stack with <code>deno task aspire:start</code>.</p>
    <div hidden><p>Hidden attribute words</p></div>
    <span aria-hidden="true">Aria hidden words</span>
    <span style="display: none">Display none words</span>
    <span class="sr-only">Screen reader words</span>
    <pre><code>netscript init my-app --yes</code></pre>
    <svg><text>Diagram label</text></svg>
    <script>const ignored = "words";</script>
    <p>Two more words.</p>
  `;
  assertEquals(countVisibleWordsWithoutCode(html), 8);
});

Deno.test('extractVisibleLinks ignores HTML comments, data-href, and hidden links', () => {
  const pageHtml = `<!doctype html><html><body>
    <nav>
      <!-- <a href="/netscript/commented/">Commented</a> -->
      <a data-href="/netscript/data-href/">Not a link</a>
      <a hidden href="/netscript/hidden-attr/">Hidden</a>
      <div style="display:none"><a href="/netscript/display-none/">Hidden div</a></div>
      <a href="/netscript/nav-target/">Nav target</a>
    </nav>
    <article class="ns-prose">
      <p>One two three.</p>
      <a href="/netscript/article-target/">Article target</a>
    </article>
  </body></html>`;
  const articleHtml =
    '<p>One two three.</p><a href="/netscript/article-target/">Article target</a>';
  const links = extractVisibleLinks(pageHtml, articleHtml, '/', '/netscript/');
  assertEquals(links.has('/commented/'), false);
  assertEquals(links.has('/data-href/'), false);
  assertEquals(links.has('/hidden-attr/'), false);
  assertEquals(links.has('/display-none/'), false);
  assertEquals(links.get('/nav-target/'), 0);
  assertEquals(links.get('/article-target/'), 3);
});

Deno.test('findAnchorOffset matches exact case-sensitive id only and rejects data-id and commented ids', () => {
  const html = `
    <!-- <h2 id="target">Commented</h2> -->
    <h2 data-id="target">Data ID</h2>
    <h2 id="Target">Wrong Case</h2>
    <h2 id="real-target">Real Target</h2>
  `;
  assertEquals(findAnchorOffset(html, 'target'), -1);
  assertEquals(findAnchorOffset(html, 'Target') >= 0, true);
  assertEquals(findAnchorOffset(html, 'real-target') >= 0, true);
});

Deno.test('measureWalks finds shortest path, breaks ties by words then alphabet, checks anchors/evidence, and proves dead ends', async () => {
  const site = await Deno.makeTempDir();
  try {
    for (const dir of ['a', 'b', 'c', 'd', 'goal', 'tie-a', 'tie-b']) {
      await Deno.mkdir(join(site, dir), { recursive: true });
    }
    await Deno.writeTextFile(
      join(site, 'index.html'),
      `<!doctype html><html><body>
        <nav><a href="/netscript/tie-b/">Tie B</a><a href="/netscript/tie-a/">Tie A</a></nav>
        <article class="ns-prose">
          <p>Start.</p>
          <a href="/netscript/a/">Go A</a>
          <p>Extra words before B: one two three four five.</p>
          <a href="/netscript/b/">Go B</a>
        </article></body></html>`,
    );
    // Both /a/ and /b/ reach /goal/ in 2 clicks; /a/ has fewer words (1 word before link on / vs 8).
    await Deno.writeTextFile(
      join(site, 'a/index.html'),
      '<!doctype html><html><body><article class="ns-prose"><a href="../goal/">Goal</a></article></body></html>',
    );
    await Deno.writeTextFile(
      join(site, 'b/index.html'),
      '<!doctype html><html><body><article class="ns-prose"><a href="../goal/">Goal</a></article></body></html>',
    );
    // Equal clicks and equal words: alphabetical /tie-a/ wins over /tie-b/.
    await Deno.writeTextFile(
      join(site, 'tie-a/index.html'),
      '<!doctype html><html><body><nav><a href="/netscript/d/">D</a></nav><article class="ns-prose"></article></body></html>',
    );
    await Deno.writeTextFile(
      join(site, 'tie-b/index.html'),
      '<!doctype html><html><body><nav><a href="/netscript/d/">D</a></nav><article class="ns-prose"></article></body></html>',
    );
    await Deno.writeTextFile(
      join(site, 'd/index.html'),
      '<!doctype html><html><body><article class="ns-prose"><h2 id="ans">Answer</h2><p>Exact proof_token value.</p></article></body></html>',
    );
    await Deno.writeTextFile(
      join(site, 'goal/index.html'),
      `<!doctype html><html><body><article class="ns-prose">
        <h1>Goal</h1>
        <p>Read two words.</p>
        <h2 id="verify">Verify</h2>
        <p>Run netscript check to verify.</p>
      </article></body></html>`,
    );

    const walks: WalkDefinition[] = [
      {
        id: 'w-words-tie',
        group: 0,
        task: 'Reach goal',
        kind: 'ux-study',
        old: {
          start: '/',
          requiredPages: ['/goal/'],
          answerAnchor: 'verify',
          answerEvidence: ['netscript check', ['verify', 'check']],
        },
        new: null,
      },
      {
        id: 'w-dead-end',
        group: 13,
        task: 'Upgrade',
        kind: 'ux-study',
        old: {
          start: '/',
          requiredPages: [],
          answerAnchor: null,
          deadEndSearch: {
            requiredTerms: ['upgrade', 'migration-guide'],
            description: 'No upgrade migration guide exists.',
          },
        },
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
    assertEquals(report.walks[0]!.path, ['/', '/a/', '/goal/']);
    assertEquals(report.walks[0]!.clicks, 2);
    assertEquals(report.walks[0]!.pages, 3);
    assertEquals(report.walks[0]!.wordsBeforeAnswer, 5); // "Start." (1) + "Goal Read two words." (4)
    assertEquals(report.walks[1]!.reached, false);
    assert((report.walks[1]!.deadEndEvidence?.reachablePagesChecked ?? 0) >= 5);

    // Equal clicks and equal visible words break ties alphabetically (/tie-a/ before /tie-b/).
    const alphaReport = await measureWalks({
      walks: [{
        id: 'w-alpha-tie',
        group: 0,
        task: 'Alphabetical tie break',
        kind: 'new',
        old: {
          start: '/',
          requiredPages: ['/d/'],
          answerAnchor: 'ans',
          answerEvidence: ['proof_token', ['value', 'answer']],
        },
        new: null,
      }],
      siteDir: site,
      side: 'old',
      basePath: '/netscript/',
    });
    assertEquals(alphaReport.walks[0]!.path, ['/', '/tie-a/', '/d/']);

    // Missing anchor MUST fail (covers the surviving missing-anchor fault!).
    await assertRejects(
      () =>
        measureWalks({
          walks: [{
            id: 'missing-anchor',
            group: 0,
            task: 'Missing anchor',
            kind: 'new',
            old: { start: '/', requiredPages: ['/goal/'], answerAnchor: 'does-not-exist' },
            new: null,
          }],
          siteDir: site,
          side: 'old',
          basePath: '/netscript/',
        }),
      Error,
      'no matching case-sensitive id',
    );

    // Missing answer evidence at the anchor MUST fail.
    await assertRejects(
      () =>
        measureWalks({
          walks: [{
            id: 'missing-evidence',
            group: 0,
            task: 'Wrong endpoint',
            kind: 'new',
            old: {
              start: '/',
              requiredPages: ['/goal/'],
              answerAnchor: 'verify',
              answerEvidence: ['NONEXISTENT_PROOF', 'netscript check'],
            },
            new: null,
          }],
          siteDir: site,
          side: 'old',
          basePath: '/netscript/',
        }),
      Error,
      'missing expected answer evidence',
    );

    // False dead-end claim when a reachable page matches requiredTerms MUST fail!
    await assertRejects(
      () =>
        measureWalks({
          walks: [{
            id: 'false-dead-end',
            group: 0,
            task: 'False dead end',
            kind: 'new',
            old: {
              start: '/',
              requiredPages: [],
              answerAnchor: null,
              deadEndSearch: {
                requiredTerms: ['netscript check'],
                description: 'Should fail because /goal/ has this text.',
              },
            },
            new: null,
          }],
          siteDir: site,
          side: 'old',
          basePath: '/netscript/',
        }),
      Error,
      'claimed a dead end',
    );

    // Null endpoint without deadEndSearch MUST fail!
    await assertRejects(
      () =>
        measureWalks({
          walks: [{
            id: 'unproved-dead-end',
            group: 0,
            task: 'Unproved dead end',
            kind: 'new',
            old: { start: '/', requiredPages: [], answerAnchor: null },
            new: null,
          }],
          siteDir: site,
          side: 'old',
          basePath: '/netscript/',
        }),
      Error,
      'without a deadEndSearch proof',
    );
  } finally {
    await Deno.remove(site, { recursive: true });
  }
});

Deno.test('a six-word page without code/command/setting evidence fails the walk and section scope stops at next heading', async () => {
  const site = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(site, 'guides/auth/protect-an-operation'), { recursive: true });
    await Deno.writeTextFile(
      join(site, 'index.html'),
      '<!doctype html><html><body><nav><a href="/guides/auth/protect-an-operation/">Auth</a></nav><article></article></body></html>',
    );
    // Six-word answer section; code/setting is placed in a LATER sibling h2 (must not count!).
    await Deno.writeTextFile(
      join(site, 'guides/auth/protect-an-operation/index.html'),
      `<!doctype html><html><body><article class="ns-prose">
        <h2 id="require-a-role">Require a role</h2>
        <p>Sign-in is required on this page.</p>
        <h2 id="later-section">Later section</h2>
        <pre><code>authentication: 'required' // HTTP 401</code></pre>
      </article></body></html>`,
    );

    const walksPath = new URL('../../../docs/content/_data/walks.json', import.meta.url).pathname;
    const allWalks = JSON.parse(await Deno.readTextFile(walksPath)) as WalkDefinition[];
    assertEquals(allWalks.length, 16);
    // Every non-dead-end walk on both sides must satisfy the >=2 facts and >=1 code/command/setting rule.
    for (const walk of allWalks) {
      if (walk.old.answerAnchor !== null) {
        validateWalkAnswerEvidence(walk.old.answerEvidence, walk.id, 'old', 'walks.json', 1);
      }
      if (walk.new && walk.new.answerAnchor !== null) {
        validateWalkAnswerEvidence(walk.new.answerEvidence, walk.id, 'new', 'walks.json', 1);
      }
    }
    const g08 = allWalks.find((w) => w.id === 'g08-require-signin');
    assert(g08, 'g08-require-signin must exist in walks.json');

    // Six-word page MUST FAIL the real g08-require-signin walk (and cannot borrow code from #later-section).
    await assertRejects(
      () =>
        measureWalks({
          walks: [g08],
          siteDir: site,
          side: 'new',
          basePath: '/',
        }),
      Error,
    );

    // Weak single-fact or prose-only answerEvidence MUST be rejected by schema validation.
    await assertRejects(
      () =>
        measureWalks({
          walks: [{
            id: 'weak-single',
            group: 8,
            task: 'Require sign-in',
            kind: 'ux-study',
            old: {
              start: '/',
              requiredPages: ['/guides/auth/protect-an-operation/'],
              answerAnchor: 'require-a-role',
              answerEvidence: ['required'],
            },
            new: null,
          }],
          siteDir: site,
          side: 'old',
          basePath: '/',
        }),
      Error,
      'at least two facts',
    );

    await assertRejects(
      () =>
        measureWalks({
          walks: [{
            id: 'prose-only',
            group: 8,
            task: 'Require sign-in',
            kind: 'ux-study',
            old: {
              start: '/',
              requiredPages: ['/guides/auth/protect-an-operation/'],
              answerAnchor: 'require-a-role',
              answerEvidence: [['sign-in'], ['required']],
            },
            new: null,
          }],
          siteDir: site,
          side: 'old',
          basePath: '/',
        }),
      Error,
      'code, a command, or a setting',
    );
  } finally {
    await Deno.remove(site, { recursive: true });
  }
});

Deno.test('walk section boundary stops at next heading for anchor inside h2, anchor on div, and anchor on p', async () => {
  const site = await Deno.makeTempDir();
  try {
    for (const slug of ['inside-h2', 'on-div', 'on-p']) {
      await Deno.mkdir(join(site, slug), { recursive: true });
    }
    await Deno.writeTextFile(
      join(site, 'index.html'),
      '<!doctype html><html><body><nav>' +
        '<a href="/inside-h2/">A</a><a href="/on-div/">B</a><a href="/on-p/">C</a>' +
        '</nav><article></article></body></html>',
    );

    // Case 1: <a id="target"> inside <h2>; evidence is under the NEXT <h2> and must NOT count.
    await Deno.writeTextFile(
      join(site, 'inside-h2/index.html'),
      '<!doctype html><html><body><article class="ns-prose">' +
        '<h2><a id="target"></a>First section</h2><p>Intro text only.</p>' +
        '<h3>Subheading</h3><p>Subheading prose without the command.</p>' +
        '<h2>Next section</h2><pre><code>netscript init my-app</code></pre><p>Confirm setup.</p>' +
        '</article></body></html>',
    );
    // Case 2: <div id="target"> outside a heading and not a <section>; evidence under next <h2> must NOT count.
    await Deno.writeTextFile(
      join(site, 'on-div/index.html'),
      '<!doctype html><html><body><article class="ns-prose">' +
        '<div id="target"><p>Callout note only.</p></div>' +
        '<h2>Next section</h2><pre><code>netscript init my-app</code></pre><p>Confirm setup.</p>' +
        '</article></body></html>',
    );
    // Case 3: <p id="target"> outside a heading and not a <section>; evidence under next <h2> must NOT count.
    await Deno.writeTextFile(
      join(site, 'on-p/index.html'),
      '<!doctype html><html><body><article class="ns-prose">' +
        '<p id="target">Standalone paragraph only.</p>' +
        '<h2>Next section</h2><pre><code>netscript init my-app</code></pre><p>Confirm setup.</p>' +
        '</article></body></html>',
    );

    for (const slug of ['inside-h2', 'on-div', 'on-p']) {
      await assertRejects(
        () =>
          measureWalks({
            walks: [{
              id: `boundary-${slug}`,
              group: 0,
              task: 'Check section boundary',
              kind: 'new',
              old: {
                start: '/',
                requiredPages: [`/${slug}/`],
                answerAnchor: 'target',
                answerEvidence: ['netscript init', ['setup', 'confirm']],
              },
              new: null,
            }],
            siteDir: site,
            side: 'old',
            basePath: '/',
          }),
        Error,
        'missing expected answer evidence',
        `Expected ${slug} not to borrow evidence from next <h2>`,
      );
    }

    // Positive check: <a id="target"> inside <h2> DOES include a nested <h3> sub-section before the next <h2>.
    await Deno.writeTextFile(
      join(site, 'inside-h2/index.html'),
      '<!doctype html><html><body><article class="ns-prose">' +
        '<h2><a id="target"></a>First section</h2><p>Intro text.</p>' +
        '<h3>Subheading</h3><pre><code>netscript init my-app</code></pre><p>Confirm setup.</p>' +
        '<h2>Next section</h2><p>Unrelated.</p>' +
        '</article></body></html>',
    );
    const ok = await measureWalks({
      walks: [{
        id: 'boundary-inside-h2-ok',
        group: 0,
        task: 'Include h3 inside h2',
        kind: 'new',
        old: {
          start: '/',
          requiredPages: ['/inside-h2/'],
          answerAnchor: 'target',
          answerEvidence: ['netscript init', ['setup', 'confirm']],
        },
        new: null,
      }],
      siteDir: site,
      side: 'old',
      basePath: '/',
    });
    assertEquals(ok.reachedWalks, 1);
  } finally {
    await Deno.remove(site, { recursive: true });
  }
});
