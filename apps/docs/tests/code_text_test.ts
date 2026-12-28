import { assertEquals, assertExists } from '@std/assert';
import { highlight, textOf, type Token } from '../content/code/highlight.ts';
import { colourLines, compareLines, readCommands, readFocus } from '../content/code/lines.ts';
import { readNames } from '../content/code/names.ts';
import { placeBlock } from '../content/code/place.ts';
import { formatSignature } from '../content/code/signature.ts';

/** The pieces of a line with their colour, such as `keyword:const`. */
const colours = (tokens: readonly Token[]) =>
  tokens.filter(([, syntax]) => syntax && syntax !== 'punctuation').map(([text, syntax]) =>
    `${syntax}:${text.trim()}`
  );

Deno.test('the code keeps its text and gets the colours of the theme', () => {
  const source =
    "const a: string = `<${b}> & 'c'`; // d\nthrow e.NOT_FOUND({ n: 409, ok: true }, f(async () => new Error()));";
  const lines = highlight(source, 'ts');
  assertEquals(lines.map(textOf).join('\n'), source);
  assertEquals(colours(lines[0]), [
    'keyword:const',
    'type:string',
    'string:`<',
    "string:> & 'c'`",
    'comment:// d',
  ]);
  assertEquals(colours(lines[1]), [
    'keyword:throw',
    'type:NOT_FOUND',
    'property:n',
    'number:409',
    'property:ok',
    'number:true',
    'function:f',
    'keyword:async',
    'keyword:new',
    'type:Error',
  ]);
  const [command] = highlight("netscript init --db sqlite -H 'a: b' # c", 'bash');
  assertEquals(colours(command), [
    'function:netscript',
    'keyword:init',
    'tag:--db',
    'tag:-H',
    "string:'a: b'",
    'comment:# c',
  ]);
  const [answer] = highlight('{"ok":true,"status":409,"name":"Maya"}', 'json');
  assertEquals(colours(answer), [
    'property:"ok"',
    'number:true',
    'property:"status"',
    'number:409',
    'property:"name"',
    'string:"Maya"',
  ]);
  assertEquals(highlight('a < b', 'no-such-language'), [[['a < b']]]);
});

Deno.test('subcommands stand out, and a value with the same name does not', () => {
  const named = (command: string) =>
    highlight(command, 'bash')[0].flatMap(([text, syntax]) => syntax === 'keyword' ? [text] : [])
      .join(' ');
  assertEquals(named('netscript plugin install ai'), 'plugin install');
  assertEquals(named('netscript plugin install workers'), 'plugin install');
  assertEquals(named('netscript plugin ai mcp add office'), 'plugin ai mcp add');
  assertEquals(named('netscript deploy desktop release prepare'), 'deploy desktop release prepare');
  assertEquals(named('netscript ui:add ai --app studio'), 'ui:add');
  assertEquals(named('netscript init shop --db sqlite'), 'init');
  assertEquals(named('deno run -A jsr:@netscript/cli init my-app'), 'run init');
  assertEquals(named('echo init plugin'), '');
});

Deno.test('text, comments and words of the language are no names', () => {
  const source =
    "import { a as b } from 'x y';\nconst type = `x ${m.name + `${deep}`} w`; // none\n" +
    'foo({ default: x?.type });';
  assertEquals(
    readNames(source).map(({ text, line, column }) => `${text}@${line}:${column}`),
    [
      'a@0:9',
      'b@0:14',
      'm@1:18',
      'name@1:20',
      'deep@1:30',
      'foo@2:0',
      'default@2:6',
      'x@2:15',
      'type@2:18',
    ],
  );
});

const FILE = `import { z } from 'zod';

export const contract = {
  invite: base.route({
    method: 'POST',
  }),
  list: base,
};
`;

Deno.test('a part of a file goes to its place in the file', () => {
  const same = placeBlock("base.route({ method: 'POST' })", FILE);
  assertExists(same);
  assertEquals([same.line, same.column], [3, 10]);
  assertEquals(
    same.text,
    FILE.replace(/base\.route\([\s\S]*?\}\)/, "base.route({ method: 'POST' })"),
  );

  const changed = placeBlock("invite: base.route({ method: 'PUT' }),", FILE);
  assertExists(changed);
  assertEquals([changed.line, changed.column], [3, 2]);
  assertEquals(changed.text.includes('POST'), false);
  assertEquals(changed.text.includes('  list: base,'), true);

  const complete = "import { z } from 'zod';\nexport const other = z;";
  assertEquals(placeBlock(complete, FILE), { text: complete, line: 0, column: 0, start: 0 });
  assertEquals(placeBlock('anything();', undefined), {
    text: 'anything();',
    line: 0,
    column: 0,
    start: 0,
  });
  assertEquals(placeBlock('anything();', FILE), undefined);
});

Deno.test('a short type keeps every member', () => {
  const source = '(property) ALREADY_MEMBER: (options: ORPCErrorConstructorMapItemOptions<{\n' +
    '    name: string;\n}>) => ORPCError<"ALREADY_MEMBER", {\n    name: string;\n}>';
  assertEquals(formatSignature(source), {
    text: `(property) ALREADY_MEMBER: (
  options: ORPCErrorConstructorMapItemOptions<{
    name: string;
  }>
) => ORPCError<"ALREADY_MEMBER", {
  name: string;
}>`,
  });
});

Deno.test('a long type is folded to 12 lines and keeps its full text', () => {
  const members = Array.from({ length: 20 }, (_, index) => `    field${index}: { value: string };`);
  const source = `const value: Map<string, {\n${members.join('\n')}\n}>`;
  const { text, full } = formatSignature(source);
  assertEquals(text, 'const value: Map<string, {…}>');
  assertEquals(full?.match(/field\d+: \{/g)?.length, 20);
});

Deno.test('a focus note names one line, a range or a list', () => {
  const read = (note: string) => readFocus(note) && [...readFocus(note)!];
  assertEquals(read('line 4'), [4]);
  assertEquals(read('lines 4 to 6'), [4, 5, 6]);
  assertEquals(read('lines 1, 3 and 5 to 6'), [1, 3, 5, 6]);
  assertEquals(read('the fourth line'), undefined);
});

Deno.test('a prompt stands before a command and not before its other lines', () => {
  const source = '# first\ncurl -X POST \\\n  -d 1\nls';
  assertEquals(
    readCommands(colourLines(source, 'bash')).map(({ prompt }) => prompt),
    [' ', '$', ' ', '$'],
  );
});

Deno.test('two versions become one list with added and removed lines', () => {
  const text = (line: string) => line;
  assertEquals(
    compareLines(['a', 'b', 'c'], ['a', 'x', 'c', 'd'], text)
      .map(({ line, change }) => `${change ?? 'same'} ${line}`),
    ['same a', 'removed b', 'added x', 'same c', 'added d'],
  );
});
