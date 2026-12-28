/**
 * Rendering tests for the site's Markdown extensions: fenced `tree` blocks, GitHub-style
 * `> [!TYPE]` alerts, and their Markdown twins. They need the site's import map (markdown-it,
 * the DOM parser and Vento), so the site task runs this file directly and root CI reaches it
 * through `markdown-render_test.ts`.
 */
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { markdownIt } from 'lume/deps/markdown_it.ts';
import { DOMParser, Element as DOMElement } from 'lume/deps/dom.ts';
import { autotrim, engine } from 'lume/deps/vento.ts';
import {
  CALLOUT_TYPES,
  type CalloutType,
  calloutType,
} from '../../../tools/docs-site/callout-types.ts';
import { articleToMarkdown } from './ai-tooling.ts';
import { ALERT_ATTRIBUTE, inlineText, renderCallout } from './callout.ts';
import { fileTreeFence, renderFileTree } from './file-tree.ts';
import { markdownAlerts } from './markdown-alerts.ts';
import { resolveXref } from '../_data/xref.ts';

const ORIGIN = new URL('https://docs.example.test/netscript/');
const PAGE = 'guide/page.md';

const TREE = `my-app/
├── AGENTS.md              # [guidance] added by \`agent init\`
├── apps/dashboard/
│   └── .generated/        # [generated] Fresh manifest and route types
├── database/postgres/
│   └── migrations/        # [generated history] review and commit
└── deno.json              # [owned config] workspace, imports, and tasks`;

function site(warnings: string[] = []) {
  const warn = (message: string) => warnings.push(message);
  const md = markdownIt({ html: true });
  md.disable('code');
  md.use(fileTreeFence, { warn });
  md.use(markdownAlerts, { warn });
  return { render: (source: string) => md.render(source, { filename: PAGE }) };
}

/** The Markdown serializer consumes elements from Lume's server DOM. */
function isFixtureElement(value: unknown): value is Element {
  return value instanceof DOMElement;
}

function article(html: string): Element {
  const document = new DOMParser().parseFromString(
    `<!doctype html><html><body><article class="ns-prose">${html}</article></body></html>`,
    'text/html',
  );
  const element = document?.querySelector('article.ns-prose');
  if (!isFixtureElement(element)) throw new Error('Could not parse rendered fixture');
  return element;
}

function twin(html: string): string {
  return articleToMarkdown(article(html), ORIGIN);
}

/** Compare markup while ignoring formatting whitespace between tags. */
function normalize(html: string): string {
  return html.replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
}

/** Render a component through Vento with the filters `_config.ts` registers, as Lume does. */
async function renderComponent(name: string, data: Record<string, unknown>): Promise<string> {
  const env = engine({ dataVarname: 'it', autoescape: false, useWith: true });
  env.use(autotrim());
  env.filters.calloutType = calloutType;
  env.filters.calloutHtml = renderCallout;
  env.filters.ic = (value: unknown) => typeof value === 'string' ? inlineText(value) : value ?? '';
  env.filters.url = (value: string) => ORIGIN.pathname.replace(/\/$/, '') + value;
  env.filters.fileTreeHtml = (nodes: unknown, nested?: boolean) =>
    renderFileTree(Array.isArray(nodes) ? nodes : [], { nested: Boolean(nested) });
  const source = await Deno.readTextFile(new URL(`../_components/${name}.vto`, import.meta.url));
  return (await env.runString(source, { resolveXref, ...data })).content;
}

/* ------------------------------------------------------------------ */
/* Tree fences                                                         */
/* ------------------------------------------------------------------ */

Deno.test('a tree fence renders the fileTree component and leaves other fences alone', () => {
  const html = site().render(`\`\`\`tree\n${TREE}\n\`\`\`\n\n\`\`\`text\nplain\n\`\`\`\n`);
  const root = article(html);
  const tree = root.querySelector('ul.ns-file-tree.ns-file-tree--root');
  ok(tree, html);
  strictEqual(tree.getAttribute('aria-label'), 'Project files');
  strictEqual(tree.getAttribute('data-tree-source'), TREE);
  strictEqual(root.querySelectorAll('.ns-file-tree__item').length, 7);
  deepStrictEqual(
    [...root.querySelectorAll('[data-ownership]')].map((item) =>
      item.getAttribute('data-ownership')
    ),
    ['guidance', 'generated', 'generated history', 'owned config'],
  );
  strictEqual(root.querySelector('.ns-file-tree__comment code')?.textContent, 'agent init');
  ok(!root.querySelector('code.language-tree'), 'no tree code block reaches the highlighter');
  strictEqual(root.querySelector('pre code.language-text')?.textContent, 'plain\n');
});

Deno.test('a tree fence renders exactly what comp.fileTree renders for the same nodes', async () => {
  const fence = article(site().render(`\`\`\`tree\n${TREE}\n\`\`\`\n`));
  const tree = fence.querySelector('.ns-file-tree--root')!;
  tree.removeAttribute('data-tree-source');
  const component = await renderComponent('fileTree', {
    items: [{
      name: 'my-app/',
      children: [
        { name: 'AGENTS.md', ownership: 'guidance', comment: 'added by `agent init`' },
        {
          name: 'apps/dashboard/',
          children: [{
            name: '.generated/',
            ownership: 'generated',
            comment: 'Fresh manifest and route types',
          }],
        },
        {
          name: 'database/postgres/',
          children: [{
            name: 'migrations/',
            ownership: 'generated history',
            comment: 'review and commit',
          }],
        },
        { name: 'deno.json', ownership: 'owned config', comment: 'workspace, imports, and tasks' },
      ],
    }],
  });
  strictEqual(normalize(tree.outerHTML), normalize(article(component).innerHTML));
});

Deno.test('comp.fileTree still accepts a single root `tree` argument', async () => {
  const html = await renderComponent('fileTree', {
    tree: { name: 'runtime', children: [{ name: 'current', comment: 'version pointer' }] },
  });
  deepStrictEqual(
    [...article(html).querySelectorAll('.ns-file-tree__name')].map((name) => name.textContent),
    ['runtime', 'current'],
  );
});

Deno.test('an ASCII tree fence renders the same component as the Unicode one', () => {
  const ascii = TREE.replaceAll('├──', '|--').replaceAll('└──', '`--').replaceAll('│', '|');
  const fromAscii = article(site().render(`\`\`\`tree\n${ascii}\n\`\`\`\n`));
  const fromUnicode = article(site().render(`\`\`\`tree\n${TREE}\n\`\`\`\n`));
  for (const root of [fromAscii, fromUnicode]) {
    root.querySelector('.ns-file-tree--root')!.removeAttribute('data-tree-source');
  }
  strictEqual(fromAscii.innerHTML, fromUnicode.innerHTML);
});

Deno.test('the Markdown twin keeps a tree fence as its ASCII text', () => {
  const markdown = twin(site().render(`Intro.\n\n\`\`\`tree\n${TREE}\n\`\`\`\n`));
  strictEqual(markdown, `Intro.\n\n\`\`\`text\n${TREE}\n\`\`\`\n`);
});

Deno.test('an empty or malformed tree fence warns and renders as plain text', () => {
  const malformed = 'my-app/\n├── a.ts\n    stray continuation';
  const cases: Array<[string, string, string]> = [
    ['', `${PAGE}:3:`, 'no entries'],
    [malformed, `${PAGE}:6:`, 'indented but has no branch'],
  ];
  for (const [body, where, reason] of cases) {
    const warnings: string[] = [];
    const source = `# Page\n\n\`\`\`tree\n${body}${body ? '\n' : ''}\`\`\`\n\nAfter.\n`;
    const html = site(warnings).render(source);
    const root = article(html);
    ok(!root.querySelector('.ns-file-tree'), html);
    strictEqual(root.querySelector('pre code.language-text')?.textContent, body ? `${body}\n` : '');
    strictEqual(root.querySelector('p')?.textContent, 'After.', 'the page keeps rendering');
    strictEqual(warnings.length, 1, JSON.stringify(warnings));
    ok(warnings[0].startsWith(where), warnings[0]);
    ok(warnings[0].includes(reason), warnings[0]);
    if (body) ok(twin(html).includes(`\`\`\`text\n${body}\n\`\`\``), twin(html));
  }
});

/* ------------------------------------------------------------------ */
/* Alerts                                                              */
/* ------------------------------------------------------------------ */

const ALERTS: ReadonlyArray<[string, CalloutType]> = [
  ['NOTE', 'note'],
  ['TIP', 'tip'],
  ['IMPORTANT', 'important'],
  ['WARNING', 'warning'],
  ['CAUTION', 'caution'],
  ['DANGER', 'danger'],
  ['ERROR', 'error'],
];

Deno.test('legacy destructive aliases export CAUTION through both authoring paths', async () => {
  for (const kind of ['danger', 'error']) {
    for (const title of [undefined, 'Before deleting data']) {
      const marker = kind.toUpperCase();
      const heading = title ? `> **${title}**\n>\n` : '';
      const alert = site().render(`> [!${marker}]\n${heading}> Retain a backup.\n`);
      const component = await renderComponent('callout', {
        type: kind,
        title,
        content: '<p>Retain a backup.</p>',
      });
      for (const html of [alert, component]) {
        const callout = article(html).querySelector('aside.ns-callout')!;
        strictEqual(callout.getAttribute('data-variant'), kind);
        strictEqual(callout.getAttribute('data-tone'), 'destructive');
        const markdown = twin(html);
        ok(markdown.startsWith('> [!CAUTION]\n'), markdown);
        ok(!markdown.includes(`[!${marker}]`), markdown);
        ok(markdown.includes('Retain a backup.'), markdown);
        if (title) ok(markdown.includes(title), markdown);
      }
    }
  }
});

Deno.test('each alert type renders the callout markup', () => {
  for (const [marker, kind] of ALERTS) {
    const warnings: string[] = [];
    const html = site(warnings).render(`> [!${marker}]\n> Read \`deno.json\` first.\n`);
    const root = article(html);
    const callout = root.querySelector('aside.ns-callout');
    const definition = CALLOUT_TYPES[kind];
    ok(callout, `${marker}: ${html}`);
    ok(!root.querySelector('blockquote'), marker);
    strictEqual(warnings.length, 0, marker);
    deepStrictEqual(
      {
        variant: callout.getAttribute('data-variant'),
        tone: callout.getAttribute('data-tone'),
        role: callout.getAttribute('role'),
        name: callout.getAttribute('aria-label'),
        icon: callout.querySelector('.ns-callout__icon svg')?.getAttribute('data-icon'),
        label: callout.querySelector('.ns-callout__label')?.textContent,
        body: callout.querySelector('.ns-callout__body')?.innerHTML.trim(),
        alert: callout.getAttribute(ALERT_ATTRIBUTE),
      },
      {
        variant: kind,
        tone: definition.tone,
        role: 'note',
        name: definition.label,
        icon: definition.icon,
        label: definition.label,
        body: '<p>Read <code>deno.json</code> first.</p>',
        alert: marker,
      },
    );
  }
});

Deno.test('an alert and comp.callout produce byte-identical markup for the same inputs', async () => {
  const content = '<p>Body text.</p>\n';
  for (const [marker, kind] of ALERTS) {
    for (const title of [undefined, 'Before you migrate']) {
      const head = title ? `> [!${marker}]\n> **${title}**\n>\n` : `> [!${marker}]\n`;
      const alert = site().render(`${head}> Body text.\n`)
        .replace(` ${ALERT_ATTRIBUTE}="${marker}"`, '');
      const component = await renderComponent('callout', { type: kind, title, content });
      const shared = renderCallout(content, kind, title);
      strictEqual(alert, `${shared}\n`, `alert ${marker} ${title}`);
      strictEqual(component, `\n\n${shared}\n`, `component ${marker} ${title}`);
    }
  }
});

Deno.test('a bold first paragraph becomes the title, in either GitHub-compatible form', () => {
  const forms = [
    '> [!warning]\n> **Before you migrate**\n>\n> First paragraph.\n>\n> - one\n> - two\n',
    '> [!warning]\n>\n> __Before you migrate__\n>\n> First paragraph.\n>\n> - one\n> - two\n',
  ];
  for (const source of forms) {
    const callout = article(site().render(source)).querySelector('aside.ns-callout')!;
    strictEqual(callout.getAttribute('data-variant'), 'warning');
    strictEqual(callout.querySelector('.ns-callout__label')?.textContent, 'Before you migrate');
    deepStrictEqual(
      [...callout.querySelectorAll('.ns-callout__body > p')].map((p) => p.textContent),
      ['First paragraph.'],
    );
    strictEqual(callout.querySelectorAll('.ns-callout__body li').length, 2);
  }
});

Deno.test('bold text is body, not title, when it is all the body or not the whole paragraph', () => {
  const cases = [
    ['> [!NOTE]\n> **Only bold**\n', '<p><strong>Only bold</strong></p>'],
    ['> [!NOTE]\n> **Bold** then text.\n>\n> More.\n', '<p><strong>Bold</strong> then text.</p>'],
  ];
  for (const [source, firstBody] of cases) {
    const callout = article(site().render(source)).querySelector('aside.ns-callout')!;
    strictEqual(callout.querySelector('.ns-callout__label')?.textContent, 'Note');
    strictEqual(callout.querySelector('.ns-callout__body > p')?.outerHTML, firstBody);
  }
});

Deno.test('quotes GitHub does not render as alerts stay plain blockquotes and warn', () => {
  const cases: Array<[string, string]> = [
    ['> [!NOTE] Read this first.\n', 'alone on the first line'],
    ['> [!NOTE]\n', 'no body'],
    ['> A quotation.\n>\n> > [!NOTE]\n> > Nested.\n', 'cannot be nested'],
    ['- item\n\n  > [!TIP]\n  > In a list.\n', 'cannot be nested'],
    ['> [!NOTES]\n> Not a supported type.\n', 'not a supported alert type'],
  ];
  for (const [source, reason] of cases) {
    const warnings: string[] = [];
    const html = site(warnings).render(source);
    const root = article(html);
    ok(!root.querySelector('aside'), `${source}\n${html}`);
    ok(root.querySelector('blockquote')?.textContent?.includes('[!'), html);
    strictEqual(warnings.length, 1, `${source}: ${JSON.stringify(warnings)}`);
    ok(warnings[0].startsWith(`${PAGE}:`), warnings[0]);
    ok(warnings[0].includes(reason), warnings[0]);
  }
});

Deno.test('alerts inside HTML containers stay plain and warn until the container closes', () => {
  for (
    const container of [
      '<details>\n<summary>More</summary>',
      '<div>',
      '<section>\n<div data-label="a > b">',
      '<custom-panel>',
      '<div>\n<script>const markup = "</div>";</script>',
    ]
  ) {
    const closing = container.startsWith('<details>')
      ? '</details>'
      : container.startsWith('<section>')
      ? '</div>\n</section>'
      : container.startsWith('<custom')
      ? '</custom-panel>'
      : '</div>';
    const warnings: string[] = [];
    const html = site(warnings).render(
      `${container}\n\n> [!NOTE]\n> Inside.\n\n${closing}\n\n> [!TIP]\n> Outside.\n`,
    );
    const root = article(html);
    ok(root.querySelector('blockquote')?.textContent?.includes('[!NOTE]'), html);
    strictEqual(root.querySelectorAll('aside').length, 1, html);
    strictEqual(root.querySelector('aside')?.getAttribute('data-alert'), 'TIP');
    strictEqual(warnings.length, 1);
    ok(warnings[0].startsWith(`${PAGE}:`), warnings[0]);
    ok(warnings[0].includes('cannot be nested'), warnings[0]);
  }
});

Deno.test('void tags, closed tags and HTML comments do not contain later alerts', () => {
  for (const html of ['<hr>', '<div>Closed</div>', '<!-- <details> -->']) {
    const warnings: string[] = [];
    const output = site(warnings).render(`${html}\n\n> [!NOTE]\n> Body.\n`);
    ok(article(output).querySelector('aside'), output);
    strictEqual(warnings.length, 0);
  }
});

Deno.test('a component that closes right after its code does not contain later alerts', () => {
  const warnings: string[] = [];
  const output = site(warnings).render(
    '<div class="tabs">\n<div>\n\n```ts\nexport {};\n```\n</div>\n</div>\n\n> [!NOTE]\n> Body.\n',
  );
  strictEqual(article(output).querySelector('aside')?.getAttribute('data-alert'), 'NOTE');
  strictEqual(warnings.length, 0);
});

Deno.test('escaped strong delimiters and extra inline tokens stay in the body', () => {
  for (const gap of ['', '>\n']) {
    for (
      const [source, expected] of [
        ['**Not bold\\**', '<p>*<em>Not bold*</em></p>'],
        ['**Title***', '<p><strong>Title</strong>*</p>'],
        ['**Title *emphasis***', '<p><strong>Title <em>emphasis</em></strong></p>'],
        ['**Title `code`**', '<p><strong>Title <code>code</code></strong></p>'],
      ]
    ) {
      const html = site().render(`> [!NOTE]\n${gap}> ${source}\n>\n> Body.\n`);
      const callout = article(html).querySelector('aside')!;
      strictEqual(callout.querySelector('.ns-callout__label')?.textContent, 'Note');
      strictEqual(callout.querySelector('.ns-callout__body > p')?.outerHTML, expected);
    }
  }
});

Deno.test('a parsed text title is escaped without interpreting its text again', () => {
  const html = site().render('> [!NOTE]\n> **Use &lt;tag&gt; and \\*text\\***\n>\n> Body.\n');
  const label = article(html).querySelector('.ns-callout__label')!;
  strictEqual(label.textContent, 'Use <tag> and *text*');
  strictEqual(label.querySelectorAll('*').length, 0);
});

Deno.test('ordinary blockquotes are untouched and do not warn', () => {
  const warnings: string[] = [];
  const html = site(warnings).render('> A quotation with [a link](https://example.test).\n');
  ok(article(html).querySelector('blockquote > p > a'), html);
  strictEqual(warnings.length, 0);
});

Deno.test('the Markdown twin preserves content while normalizing legacy alert markers', () => {
  const source = [
    '> [!NOTE]',
    '> Read `deno.json` first.',
    '',
    '> [!DANGER]',
    '> **Destroys `data`**',
    '>',
    '> Drops every table.',
    '>',
    '> - back up first',
  ].join('\n');
  strictEqual(twin(site().render(`${source}\n`)), `${source.replace('[!DANGER]', '[!CAUTION]')}\n`);
});

Deno.test('actual Vento xrefs and already-prefixed URLs keep exactly one deployment base in twins', async () => {
  const html = await renderComponent('xref', { key: 'concept:quickstart' });
  ok(html.includes('href="/netscript/quickstart/"'), html);
  strictEqual(
    twin(`<p>${html}</p>`),
    '[Quickstart](https://docs.example.test/netscript/quickstart/)\n',
  );
  for (
    const href of [
      '/quickstart/',
      '/netscript/quickstart/',
      '/netscript/netscript/quickstart/',
      'https://docs.example.test/netscript/netscript/quickstart/',
    ]
  ) {
    strictEqual(
      twin(`<p><a href="${href}?q=one#start">Quickstart</a></p>`),
      '[Quickstart](https://docs.example.test/netscript/quickstart/?q=one#start)\n',
    );
  }
});

Deno.test('Vento callout bodies render code spans literally and preserve authored HTML', async () => {
  const html = await renderComponent('callout', {
    type: 'note',
    content: 'Use `<code>` and `deno.json`. <strong>Keep this.</strong> <code>already code</code>',
  });
  const root = article(html);
  strictEqual(root.querySelectorAll('.ns-callout__body code').length, 3);
  strictEqual(root.querySelector('.ns-callout__body code')?.textContent, '<code>');
  strictEqual(root.querySelector('strong')?.textContent, 'Keep this.');
  const markdown = twin(html);
  ok(markdown.includes('`<code>`'), markdown);
  ok(markdown.includes('`deno.json`'), markdown);
  ok(markdown.includes('`already code`'), markdown);
  ok(!markdown.includes('<strong>'), markdown);
});

/* ------------------------------------------------------------------ */
/* Component output inside pages                                       */
/* ------------------------------------------------------------------ */

/**
 * Render a callout the way Lume does: the body's nested components render first and the result
 * becomes the callout's `content`; markdown-it then renders the page around it.
 */
async function calloutPage(type: string, title: string, body: string): Promise<string> {
  const callout = await renderComponent('callout', { type, title, content: body });
  return site().render(`Before.\n\n${callout}\n\nAfter.\n`);
}

Deno.test('comp.xref renders inline, so it stays inside the paragraph that uses it', async () => {
  const link = await renderComponent('xref', { key: 'concept:quickstart', text: 'the quickstart' });
  strictEqual(
    link,
    '<a class="ns-xref" data-variant="prose" href="/netscript/quickstart/">the quickstart</a>',
  );
  const html = site().render(`Start with\n${link}.\n`);
  strictEqual(article(html).querySelectorAll('p').length, 1, html);
  strictEqual(
    twin(html),
    'Start with [the quickstart](https://docs.example.test/netscript/quickstart/).\n',
  );
});

Deno.test('an xref inside a callout body keeps the body as one quoted paragraph', async () => {
  const link = await renderComponent('xref', { key: 'cap:streams' });
  const html = await calloutPage(
    'warning',
    'The streams runtime must be up',
    '\nThe producer is a <strong>separate service</strong>. <code>getStreamsUrl()</code> ' +
      'resolves\nits address only after <code>aspire start</code>. See\n' + link + '.\n',
  );
  const body = article(html).querySelector('.ns-callout__body')!;
  strictEqual(body.querySelectorAll('p').length, 0, html);
  ok(body.innerHTML.includes('Durable streams</a>.'), html);
  strictEqual(
    twin(html),
    [
      'Before.',
      '',
      '> [!WARNING]',
      '> The streams runtime must be up',
      '>',
      '> The producer is a **separate service**. `getStreamsUrl()` resolves its address only ' +
      'after `aspire start`. See ' +
      '[Durable streams](https://docs.example.test/netscript/durable-workflows/streams/).',
      '',
      'After.',
      '',
    ].join('\n'),
  );
});

Deno.test('a block inside a callout body or list item does not split the text around it', async () => {
  const html = await calloutPage(
    'note',
    'Install the shorthand once',
    [
      '',
      '<code>ns-workers</code> is a name <em>you</em> give the CLI; every',
      '<code>ns-workers</code> command works once you run:',
      '<pre><code class="language-bash">deno install -gArf -n ns-workers jsr:@netscript/plugin-workers/cli</code></pre>',
      'To skip the install, run each <code>ns-workers &lt;verb …&gt;</code> as',
      '<code>deno x -A jsr:@netscript/plugin-workers/cli &lt;verb …&gt;</code>.',
      '',
    ].join('\n'),
  );
  strictEqual(
    twin(html),
    [
      'Before.',
      '',
      '> [!NOTE]',
      '> Install the shorthand once',
      '>',
      '> `ns-workers` is a name *you* give the CLI; every `ns-workers` command works once you run:',
      '>',
      '> ```bash',
      '> deno install -gArf -n ns-workers jsr:@netscript/plugin-workers/cli',
      '> ```',
      '>',
      '> To skip the install, run each `ns-workers <verb …>` as ' +
      '`deno x -A jsr:@netscript/plugin-workers/cli <verb …>`.',
      '',
      'After.',
      '',
    ].join('\n'),
  );
  strictEqual(
    twin(
      '<ul><li>Run <code>deno task</code> <strong>first</strong>:<ul><li>then this</li></ul></li></ul>',
    ),
    '- Run `deno task` **first**:\n\n  - then this\n',
  );
});

Deno.test('apiTable strings keep type parameters and placeholders as text', async () => {
  const html = await renderComponent('apiTable', {
    caption: 'JobResult<TResult> — the handler result',
    rows: [{
      name: 'defineFreshApp',
      type: 'bootstrap',
      desc: 'defineFreshApp<State>(...) takes Array<() => Promise<boolean>>; ' +
        '.state<S>({…}).on<Type,Payload>(…) wraps a <form> as `--ns-<intent>-subtle`, ' +
        '<code>Map<K, V></code>, <strong>bold</strong> and <a href="/x/">a link</a>.',
    }],
  });
  const root = article(html);
  strictEqual(
    root.querySelector('caption')?.textContent,
    'JobResult<TResult> — the handler result',
  );
  const desc = root.querySelector('.ns-api-table__desc')!;
  strictEqual(
    desc.textContent,
    'defineFreshApp<State>(...) takes Array<() => Promise<boolean>>; ' +
      '.state<S>({…}).on<Type,Payload>(…) wraps a <form> as --ns-<intent>-subtle, ' +
      'Map<K, V>, bold and a link.',
  );
  deepStrictEqual(
    [...desc.querySelectorAll('*')].map((element) => element.tagName.toLowerCase()),
    ['code', 'code', 'strong', 'a'],
  );
  // The twin, rendered again as Markdown, shows the same text and the same formatting.
  const view = renderTwin(twin(html));
  strictEqual(
    view.querySelector('p strong')?.textContent,
    'JobResult<TResult> — the handler result',
  );
  const cell = view.querySelector('tbody td:last-child')!;
  strictEqual(cell.textContent, desc.textContent);
  deepStrictEqual(
    [...cell.querySelectorAll('*')].map((element) => element.tagName.toLowerCase()),
    ['code', 'code', 'strong', 'a'],
  );
  strictEqual(
    cell.querySelector('a')?.getAttribute('href'),
    'https://docs.example.test/netscript/x/',
  );
});

/* ------------------------------------------------------------------ */
/* Twins rendered back as Markdown                                     */
/* ------------------------------------------------------------------ */

/** Render a twin the way an agent UI or GitHub would: Markdown with raw HTML enabled. */
function renderTwin(markdown: string): Element {
  return article(site().render(markdown));
}

/** Element names a rendered twin may contain; anything else came from literal text. */
const TWIN_ELEMENTS = new Set([
  'a',
  'aside',
  'blockquote',
  'br',
  'code',
  'div',
  'em',
  'h1',
  'h2',
  'h3',
  'p',
  'pre',
  'span',
  'strong',
  'svg',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'ul',
  'li',
]);

/** Elements outside the expected set; a callout's own icon artwork is not text. */
function unexpectedElements(root: Element): string[] {
  return [...root.querySelectorAll('*')].filter((element) => !element.closest('svg'))
    .map((element) => element.tagName.toLowerCase())
    .filter((name) => !TWIN_ELEMENTS.has(name));
}

Deno.test('a rendered twin shows placeholders and literal Markdown characters as text', async () => {
  const table = await renderComponent('apiTable', {
    caption: 'JobResult<TResult> — the handler result',
    rows: [{
      name: 'defineFreshApp',
      type: 'bootstrap',
      desc: 'defineFreshApp<State>(...) and .state<S>({…}) wrap a <details> element; ' +
        'Promise<boolean> & the entity &amp;lt; stay literal, as do *stars* and [text](url).',
    }],
  });
  const tableView = renderTwin(twin(table));
  deepStrictEqual(unexpectedElements(tableView), []);
  strictEqual(
    tableView.querySelector('table caption, p strong')?.textContent,
    'JobResult<TResult> — the handler result',
  );
  strictEqual(
    tableView.querySelector('tbody td:last-child')?.textContent,
    'defineFreshApp<State>(...) and .state<S>({…}) wrap a <details> element; ' +
      'Promise<boolean> & the entity &lt; stay literal, as do *stars* and [text](url).',
  );

  const callout = await calloutPage(
    'note',
    'Why useIslandQuery<T>?',
    '\nPass &lt;name&gt; with *stars*, snake_case, __init__ and a `tick`.\n',
  );
  const calloutView = renderTwin(twin(callout));
  deepStrictEqual(unexpectedElements(calloutView), []);
  const text = calloutView.textContent ?? '';
  ok(text.includes('Why useIslandQuery<T>?'), text);
  ok(text.includes('Pass <name> with *stars*, snake_case, __init__ and a tick.'), text);
  strictEqual(calloutView.querySelector('code')?.textContent, 'tick');
});

Deno.test('a rendered twin keeps literal line starts in their paragraphs', () => {
  const view = renderTwin(
    twin(
      '<p>1. Not a list</p><p># Not a heading</p><p>&gt; Not a quote</p>' +
        '<p>- Not a list item</p><p>Line<br>=== not a heading</p>',
    ),
  );
  deepStrictEqual(
    [...view.children].map((element) => element.tagName.toLowerCase()),
    ['p', 'p', 'p', 'p', 'p'],
  );
  deepStrictEqual([...view.querySelectorAll('p')].map((p) => p.textContent), [
    '1. Not a list',
    '# Not a heading',
    '> Not a quote',
    '- Not a list item',
    'Line\n=== not a heading',
  ]);
});

Deno.test('a link whose quoted attribute contains < renders as a link', async () => {
  const html = await renderComponent('apiTable', {
    rows: [{
      name: 'x',
      type: 'y',
      desc: 'See <a href="/x/" title="x < y">link</a>.',
    }],
  });
  const link = article(html).querySelector('.ns-api-table__desc a');
  ok(link, html);
  strictEqual(link.getAttribute('href'), '/x/');
  strictEqual(link.getAttribute('title'), 'x < y');
  strictEqual(link.textContent, 'link');
});

Deno.test('formatting tags count as markup only when they pair up', async () => {
  const html = await renderComponent('apiTable', {
    rows: [{
      name: 'x',
      type: 'y',
      desc: 'Array<code> end, a stray </strong>, <em>open only, ' +
        'a break<br>here, <br/> and <br />, but <br class="x"> is text.',
    }],
  });
  const desc = article(html).querySelector('.ns-api-table__desc')!;
  strictEqual(
    desc.textContent,
    'Array<code> end, a stray </strong>, <em>open only, ' +
      'a breakhere,  and , but <br class="x"> is text.',
  );
  deepStrictEqual(
    [...desc.querySelectorAll('*')].map((element) => element.tagName.toLowerCase()),
    ['br', 'br', 'br'],
  );
});

Deno.test('a hard line break survives the twin and renders again', async () => {
  const html = await calloutPage(
    'note',
    'Breaks',
    '\nFirst<br>\nsecond\n<pre><code class="language-bash">deno task</code></pre>\n',
  );
  const view = renderTwin(twin(html));
  const paragraph = [...view.querySelectorAll('p')].find((p) => p.textContent?.includes('First'));
  ok(paragraph?.querySelector('br'), twin(html));
  strictEqual(paragraph?.textContent, 'First\nsecond');
  strictEqual(view.querySelector('pre code')?.textContent, 'deno task\n');

  const trailing = twin(
    '<p>Trailing<br></p><table><tr><th>A</th></tr><tr><td>one<br>two</td></tr></table>',
  );
  ok(!trailing.includes('\\\n') && !/\\\s*$/m.test(trailing.split('\n')[0]), trailing);
  const trailingView = renderTwin(trailing);
  strictEqual(trailingView.querySelector('p')?.textContent, 'Trailing');
  strictEqual(trailingView.querySelector('td')?.textContent, 'one two');
});

Deno.test('the Markdown twin preserves explicit heading anchors that differ from the heading slug', () => {
  strictEqual(
    twin('<h2 id="architecture">Architecture</h2><h2 id="old-slug">New heading</h2>'),
    '## Architecture\n\n## New heading {#old-slug}\n',
  );
});
