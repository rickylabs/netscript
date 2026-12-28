/** Code on the landing page has the colours of the documentation, and everybody can read them. */
import { assert, assertEquals } from '@std/assert';
import { AA_TEXT_CONTRAST, contrastRatio } from '../../../../tools/docs-site/contrast.ts';
import { highlight, type Syntax } from '../../content/code/highlight.ts';
import { readCommand } from '../../landing/command.ts';
import { ANSWERS } from '../../landing/data/agents.ts';
import {
  commandOf as themeCommand,
  FIRST_PICKS,
  settingsOf,
} from '../../landing/data/components.ts';
import { REQUESTS } from '../../landing/data/contracts.ts';
import { commandOf, TARGETS } from '../../landing/data/deploy.ts';
import { DELIVERED, NEXT, WAITING } from '../../landing/data/live.ts';
import { PLUGINS } from '../../landing/data/plugins.ts';
import { starterCommand, STARTERS } from '../../landing/data/start.ts';
import { newAppCommand } from '../../landing/data/themes.ts';
import { presetCommand, SOURCES } from '../../landing/data/tokens.ts';
import { SPANS } from '../../landing/data/trace.ts';
import { readCode } from '../../landing/inline-code.ts';
import { pieceClass } from '../../landing/syntax.ts';

const read = (path: string) => Deno.readTextFile(new URL(`../../landing/${path}`, import.meta.url));

const SYNTAX: readonly Syntax[] = [
  'comment',
  'function',
  'keyword',
  'number',
  'property',
  'punctuation',
  'string',
  'tag',
  'type',
];

/** The grounds of the page, with the selectors that apply there, from the weakest to the strongest. */
const DARK = "[data-scheme='dark']";
const GROUNDS: Readonly<Record<string, readonly string[]>> = {
  'light page': [':root'],
  'light, soft chapter': [':root', '.band--soft'],
  'light, inverted chapter': [':root', '.inked'],
  'dark page': [':root', DARK],
  'dark, soft chapter': [':root', DARK, '.band--soft', `${DARK} .band--soft`],
  'dark, inverted chapter': [':root', DARK, '.inked', `${DARK} .inked`],
};
/** Code stands on the chapter, a plate or a field. A numbered line is a sheet, a lit one a track. */
const BEHIND_CODE = ['canvas', 'plate', 'well', 'sheet', 'track'];

Deno.test('every colour of code is readable on every ground of the page', async () => {
  const [tokens, code] = await Promise.all([read('styles/tokens.css'), read('styles/code.css')]);
  const rules = [...tokens.matchAll(/^((?:[:.[][^{]*,\n)*[:.[][^{\n]*) \{\n([^}]*)\}/gm)]
    .map(([, selectors, body]) => ({
      selectors: selectors.split(',\n'),
      values: [...body.matchAll(/--([\w-]+): (#[\da-f]+);/g)].map(([, name, value]) =>
        [name, value.length > 4 ? value : value.replace(/[^#]/g, '$&$&')] as const
      ),
    }));
  for (const [ground, selectors] of Object.entries(GROUNDS)) {
    const values = new Map(selectors.flatMap((selector) => {
      const found = rules.filter((rule) => rule.selectors.includes(selector));
      assert(found.length > 0, `tokens.css has no rule for ${selector}.`);
      return found.flatMap((rule) => rule.values);
    }));
    for (const syntax of SYNTAX) {
      const token = new RegExp(`\\.${pieceClass(syntax)} \\{\\s*color: var\\(--(\\w+)\\);`).exec(
        code,
      );
      assert(token, `code.css has no colour for ${syntax}.`);
      for (const name of BEHIND_CODE) {
        const ratio = contrastRatio(values.get(token[1])!, values.get(name)!);
        assert(
          ratio >= AA_TEXT_CONTRAST,
          `${syntax} has ${ratio.toFixed(2)} on ${name} of the ${ground}.`,
        );
      }
    }
  }
});

const COMMANDS = [
  'deno run -A jsr:@netscript/cli init my-app',
  'netscript ui:add button --diff',
  'netscript plugin ai mcp add office --service=office-mcp',
  'netscript plugin ai mcp add office --service=office-mcp-of-the-second-region',
  'netscript plugin install workers',
  'netscript deploy desktop package --renderer gpuix --all-targets',
  newAppCommand('ns2_studio-utility'),
  presetCommand('ns2_studio-cloud.primary-0f7a5a.corners-large.density-compact.shadows-none'),
  themeCommand(settingsOf({ ...FIRST_PICKS, color: 'blue', corners: 'large' })),
  ...STARTERS.map(({ value }) => starterCommand(value)),
  ...PLUGINS.map(({ command }) => command),
  ...TARGETS.flatMap((target) => target.verbs.map((verb) => commandOf(target, verb))),
  ...SOURCES.flatMap(({ command }) => command ?? []),
];

/** One entry for each character without a space, so a piece can end somewhere else. */
const coloursOf = (pieces: readonly (readonly [string, (Syntax | '')?, ...unknown[]])[]) =>
  pieces.flatMap(([piece, syntax = '']) =>
    [...piece].flatMap((char) => char === ' ' ? [] : syntax)
  );

Deno.test('a command has the colours of the documentation, and its copy is the command', () => {
  for (const command of COMMANDS) {
    const runs = readCommand(command);
    const text = runs.map(({ pieces, goesOn }, index) =>
      (goesOn || index === 0 ? '' : ' ') + pieces.map(([piece]) => piece).join('')
    ).join('');
    assertEquals(text, command);
    assertEquals(
      coloursOf(runs.flatMap(({ pieces }) => pieces)),
      coloursOf(highlight(command, 'bash')[0]),
      command,
    );
  }
  assertEquals(readCommand('--from').flatMap(({ pieces }) => pieces), [['--from', 'tag']]);
});

const textOf = (code: string) => readCode(code).map(([text]) => text).join('');
/** The first name of a piece with this text, such as `string`. */
const syntaxOf = (code: string, text: string) =>
  readCode(code).find(([piece]) => piece.trim() === text)?.[1];

Deno.test('a statement has the colours of SQL, and no character gets lost', () => {
  const statements = [
    ...[...DELIVERED, ...WAITING, ...NEXT].map(({ sql }) => sql),
    ...Object.values(SPANS).flat().flatMap(([, , , detail]) => detail || []),
  ];
  assert(statements.length > 10);
  for (const statement of statements) assertEquals(textOf(statement), statement);

  const select = 'select "id" from "app"."members" where "app"."members"."email" = $1';
  assertEquals(syntaxOf(select, 'select'), 'keyword');
  assertEquals(syntaxOf(select, '"id"'), 'property');
  assertEquals(
    readCode(select).flatMap(([text, syntax]) => text.trim() === '"members"' ? syntax : []),
    ['type', 'type'],
  );
  assertEquals(syntaxOf(select, '"email"'), 'property');
  assertEquals(syntaxOf(select, '$1'), 'number');
  const insert = 'insert into "app"."invitations" ("id") values (default) returning "id"';
  assertEquals(syntaxOf(insert, '"invitations"'), 'type');
  assertEquals(syntaxOf(insert, 'default'), 'keyword');
  assertEquals(readCode('update-member'), [['update-member']]);
  const update = "UPDATE members SET role = 'admin' WHERE id = 'jonas'";
  assertEquals(syntaxOf(update, 'members'), 'type');
  assertEquals(syntaxOf(update, 'role'), 'property');
  assertEquals(syntaxOf(update, "'admin'"), 'string');
  assertEquals(syntaxOf('POST http://localhost/api/rpc 200', '200'), 'number');
});

Deno.test('names and words have the colour of the text', () => {
  for (const text of ['send-invitation', 'approval-requested', 'publish on jobs, redis']) {
    assertEquals(readCode(text), [[text]]);
  }
  assertEquals(readCode('defineJobHandler()')[0], ['defineJobHandler', 'function']);
  assertEquals(readCode('true'), [['true', 'number']]);
});

Deno.test('a value has the colours of TypeScript in the documentation', () => {
  const values = [
    ...REQUESTS.flatMap(({ input, answer }) => [input, answer]),
    ...Object.values(ANSWERS).map(({ result }) => result).filter((result) => /^\{/.test(result)),
  ];
  for (const value of values) {
    assertEquals(textOf(value), value);
    const known = highlight(`const x = ${value}`, 'ts').flat().filter(([, syntax]) =>
      syntax === 'string' || syntax === 'property' || syntax === 'number'
    ).map(([text, syntax]) => `${syntax} ${text}`);
    const own = readCode(value).filter(([, syntax]) =>
      syntax === 'string' || syntax === 'property' || syntax === 'number'
    ).map(([text, syntax]) => `${syntax} ${text.trim()}`);
    assertEquals(own, known);
  }
});
