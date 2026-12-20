import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { PageContent } from '../components/layout.tsx';
import type { CheckedSnippet, Snippet } from '../content/code/checker.ts';
import { readNames } from '../content/code/names.ts';
import { read } from './read-site.ts';

const FIXTURE = new URL('./fixtures/code-blocks.md', import.meta.url);
const ERROR = "TS2345 [ERROR]: Argument of type '{}' is not assignable.";

/** A type that is too long for a card. */
const MEMBERS = Array.from({ length: 40 }, (_, index) => `    member${index}: string;\n`).join('');

/** Every name has a type, and the block with a note "error" has its error. */
function check(snippet: Snippet): CheckedSnippet {
  const line = snippet.text.split('\n').findIndex((text) => text.includes('({})'));
  return {
    file: snippet.file ?? 'snippets/block.ts',
    offset: 0,
    errors: snippet.expected ? [{ line, from: 0, to: 4, message: ERROR }] : [],
    names: readNames(snippet.text).map((name) => ({
      ...name,
      hover: `\`\`\`ts\nconst ${name.text}: {\n${MEMBERS}}\n\`\`\`\nA sentence.`,
      uri: 'file:///packages/sdk/mod.ts',
      target: 0,
    })),
  };
}

const site = await read(
  { 'code.md': await Deno.readTextFile(FIXTURE) },
  () => ({
    codeCheck: {
      check: (snippets) => Promise.resolve({ day: '2026-12-19', snippets: snippets.map(check) }),
      projectRoot: '/project',
      exampleFiles: [],
    },
  }),
);
const html = renderToString(<PageContent site={site} page={site.pages[0]} />)
  .replace(/<[^>]+>/g, (tag) => tag.replace(/\s+/g, ' '));

/** The block with a text, without its tags. */
const blocks = html.split(/(?=<div class="docs-row)/);
const blockWith = (text: string): string => {
  const block = blocks.find((block) => block.includes(text));
  assert(block, text);
  return block;
};
const textIn = (markup: string): string =>
  markup.replace(/<template[\s\S]*?<\/template>/g, '').replace(/<[^>]+>/g, '');

Deno.test('the HTML has every file and every version, so a reader needs no script', () => {
  const files = blockWith('workers/jobs/send-invitation.ts');
  assertEquals(files.match(/role="tabpanel"/g)?.length, 2);
  assertStringIncludes(textIn(files), 'workers/jobs/send-invitation.ts');
  assertStringIncludes(textIn(files), 'workers/email.ts');
  assertStringIncludes(textIn(files), 'createResendEmailTransport({');
  const changes = textIn(blockWith('data-type="changes"'));
  assertStringIncludes(changes, 'await defineService(router, {');
  assertStringIncludes(changes, 'createServicePreset(router, {');
  const cases = textIn(blockWith('data-type="cases"'));
  assertStringIncludes(cases, 'members.invite({ email })');
  assertStringIncludes(cases, 'members.invite({})');
});

Deno.test('numbers and prompts are no text, and a changed line says what it is', () => {
  const file = blockWith('members.contract.ts');
  assertStringIncludes(textIn(file), 'status: 409');
  assertStringIncludes(file, 'data-number="1"');
  assertStringIncludes(file, 'aria-label="Wrap lines"');
  assertStringIncludes(file, 'style="--indent:2"');
  assertStringIncludes(textIn(file), 'members.contract.tsinvite: baseContract\n');
  const command = blockWith('data-prompt="$"');
  assertStringIncludes(textIn(command), 'TerminalMEMBERS=http');
  const changes = textIn(blockWith('data-type="changes"'));
  assertStringIncludes(changes, '−Removed line: await defineService(router, {');
  assertStringIncludes(changes, "+Added line: export const routerName = 'members';");
  assertStringIncludes(changes, "  name: 'members',");
});

Deno.test('the compiler message stands below the line that it rejects', () => {
  const cases = blockWith('data-type="cases"');
  const message = textIn(cases.slice(cases.indexOf('data-wrong')));
  assert(
    message.indexOf('Compiler message:TS2345') < message.indexOf('if (result.isSuccess)'),
    message,
  );
  assertStringIncludes(message, 'The contract requires an email address.');
  assertStringIncludes(textIn(cases), 'Line with an error: ');
});

Deno.test('the page has each type once, and the long form only in its data', () => {
  const ids = [...html.matchAll(/<template data-card="(\d+)"/g)].map(([, id]) => id);
  assertEquals(ids.length, new Set(ids).size);
  const used = new Set([...html.matchAll(/data-type="(\d+)"/g)].map(([, id]) => id));
  assertEquals(new Set(ids), used);
  assertStringIncludes(html, 'data-types="/docs/preview/types/code.json"');
  const { types } = site.pages[0].types!;
  assert(Object.keys(types).length > 0);
  const long = types[Number(Object.keys(types)[0])].flat().map(([text]) => text).join('');
  assertStringIncludes(long, 'member39: string');
  assert(!html.includes('member39'));
});

Deno.test('the page ends with the day on which the compiler read its code', () => {
  assertStringIncludes(
    textIn(html),
    'The compiler checked the code on this page on 19 December 2026 with NetScript 2.0.0-alpha.1.',
  );
});
