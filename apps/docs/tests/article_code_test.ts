import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { codeLines, enhanceCode } from '../content/code/article-code.ts';
import type { Reference } from '../reference/types.ts';

const textOf = (html: string): string =>
  html.replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"').replaceAll('&amp;', '&');
const fence = (language: string, source: string): string =>
  `<pre tabindex="0"><code class="language-${language} hljs">${
    source.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  }</code></pre>`;

const SAMPLES: Record<string, string> = {
  ts: "import { a } from 'b';\n\nconst n = <T>(value && 1);\n",
  sh: '# Start\nnetscript init my-app --db postgres \\\n  --yes && echo "a & b"\n',
  json: '{\n  "name": "app",\n  "ok": true\n}\n',
  yaml: 'jobs:\n  build:\n    run: deno task check\n',
  sql: 'SELECT id FROM members WHERE email = $1;\n',
  css: '.card {\n  color: red;\n}\n',
  diff: '@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n const b = a;\n',
  python: 'def run(name: str) -> str:\n    return f"{name}"\n',
  powershell: '$ready = $true\nWrite-Output "Hi"\n',
  dotenv: '# Mail\nMAIL_URL=smtp://localhost:1025\n',
  xml: '<a href="x">text</a>\n',
  html: '<button type="button">Send</button>\n',
  jsx: 'export const a = <b>{c}</b>;\n',
  dockerfile: 'FROM denoland/deno:2.9.0\nRUN deno install\n',
  prisma: 'model Member {\n  id String @id\n}\n',
  text: 'plain  text\n',
};

Deno.test('every language keeps its exact source and gets lines of its own', () => {
  for (const [language, source] of Object.entries(SAMPLES)) {
    const html = enhanceCode(fence(language, source));
    assertEquals(textOf(html), source, language);
    assertEquals(html.split('class="ln').length - 1, source.trimEnd().split('\n').length, language);
    if (!['prisma', 'text'].includes(language)) {
      assertStringIncludes(html, 'class="code-', language);
    }
  }
});

Deno.test('the text around the code and code with markup of its own stay as they are', () => {
  const around = '<p><code>inline</code></p><script>run()</script>';
  assertEquals(enhanceCode(around), around);
  const linked = '<pre><code class="language-ts">a <a href="/b">b</a></code></pre>';
  assertEquals(enhanceCode(linked), linked);
});

Deno.test('a wrapped line keeps the indent of its start', () => {
  assertStringIncludes(codeLines('a\n    b', 'text'), '<span class="ln" style="--i:4">');
});

Deno.test('a diff keeps the colours of its language and puts the sign in the margin', () => {
  const html = codeLines('-const a = 1;\n+const a = 2;\n const b = a;', 'diff');
  assertStringIncludes(
    html,
    '<span class="ln is-removed"><i>-</i><span class="code-keyword">const',
  );
  assertStringIncludes(html, '<span class="ln is-added"><i>+</i><span class="code-keyword">const');
  assertStringIncludes(html, '<span class="ln is-same"><i> </i><span class="code-keyword">const');
});

Deno.test('an imported name shows its signature, its purpose and its package', () => {
  const reference = {
    modules: [{
      specifier: '@netscript/kv',
      names: [{
        name: 'openStore',
        description: 'Open a `KV` store. It stays open.',
        forms: [{ signature: 'function openStore<T>(\n  path: string,\n): Store<T>' }],
      }],
    }],
  } as unknown as Reference;
  const html = codeLines(
    "import { openStore as open } from '@netscript/kv';\nopen('a & b');",
    'ts',
    reference,
  );
  const card = html.match(/data-type-card="([^"]*)" class="code-function">open</)?.[1] ?? '';
  const content = card.replaceAll('&lt;', '<').replaceAll('&quot;', '"').replaceAll('&amp;', '&');
  assertStringIncludes(textOf(content), 'function openStore<T>(\n  path: string,\n): Store<T>');
  assertStringIncludes(content, '<p>Open a <code>KV</code> store.</p>');
  assertStringIncludes(textOf(content), "from '@netscript/kv'");
  assert(!content.includes('stays open'));
});
