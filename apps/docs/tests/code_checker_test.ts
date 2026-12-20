import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { type CheckedPage, CodeChecker, type Snippet } from '../content/code/checker.ts';

const FILES = {
  'deno.json': JSON.stringify({ imports: { '@sample/kit': './kit.ts' } }),
  'kit.ts':
    '/** Adds one. */\nexport function add(value: number): number {\n  return value + 1;\n}\n',
  'shop.ts': "import { add } from '@sample/kit';\n\nexport const prices = {\n" +
    '  small: add(1),\n  large: add(2),\n};\n',
};

type Use = (check: (...snippets: Snippet[]) => Promise<CheckedPage>, root: string) => Promise<void>;

/** Run the language server in a small project. */
async function inProject(use: Use, files: Record<string, string> = FILES): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: 'netscript-docs-test-' }));
  try {
    for (const [path, content] of Object.entries(files)) {
      await Deno.writeTextFile(join(root, path), content);
    }
    const project = { root, files: ['shop.ts'], version: 'one' };
    await using checker = new CodeChecker(project, join(root, 'cache'));
    await use((...snippets) => checker.check(snippets), root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

const code = (text: string, rest: Partial<Snippet> = {}): Snippet => ({
  text,
  extension: 'ts',
  ...rest,
});

Deno.test('the compiler reads a part of a file inside its file', async () => {
  await inProject(async (check) => {
    const part = "  large: add('2'),\n  medium: 3,";
    const { snippets: [wrong, right] } = await check(
      code(part, { file: 'shop.ts', instead: '  large: add(2),' }),
      code('small: add(1),', { file: 'shop.ts' }),
    );
    assertEquals(wrong.offset, 4);
    const [{ message, ...place }] = wrong.errors;
    assertEquals(place, { line: 0, from: 13, to: 16 });
    assertStringIncludes(message, 'TS2345 [ERROR]: Argument of type');
    assertEquals(right.names.map(({ text }) => text), ['small', 'add']);
    const [, add] = right.names;
    assertStringIncludes(add.hover, 'add(value: number): number');
    assertStringIncludes(add.hover, 'Adds one.');
    assert(add.uri.endsWith('/kit.ts'));
    assertEquals(add.target, 1);
  });
});

Deno.test('a page does not see the code of the page before it', async () => {
  await inProject(async (check) => {
    await check(code('export const first = 1;\nexport const name = first;', { file: 'new.ts' }));
    const { snippets: [second] } = await check(
      code("export const name = 'two';", { file: 'new.ts' }),
    );
    assertEquals(second.names.map(({ hover }) => /const \w+: \S+/.exec(hover)?.[0]), [
      'const name: "two"',
    ]);
    const { snippets: [third] } = await check(code('first;', { file: 'new.ts' }));
    assertStringIncludes(third.errors[0].message, "Cannot find name 'first'.");
  });
});

Deno.test('a block that its file does not have is an error', async () => {
  await inProject(async (check) => {
    const { snippets: [block] } = await check(code('remove(1);', { file: 'shop.ts' }));
    assertStringIncludes(block.errors[0].message, 'This block does not match any part of shop.ts.');
  });
});

Deno.test('a page without an error keeps its result and the day of its check', async () => {
  await inProject(async (check, root) => {
    const good = code('export const a: number = 1;');
    const bad = code("export const a: number = 'one';");
    const page = await check(good);
    assertEquals(page.snippets[0].errors, []);
    assertEquals((await check(bad)).snippets[0].errors.length, 1);
    const files = [...Deno.readDirSync(join(root, 'cache'))];
    assertEquals(files.length, 1, 'A page with an error is not kept');
    const file = join(root, 'cache', files[0].name);
    await Deno.writeTextFile(file, JSON.stringify({ ...page, day: '2000-01-01' }));
    assertEquals((await check(good)).day, '2000-01-01');
  });
});

Deno.test('a signature has to allow the same calls as the function of the package', async () => {
  const symbol = { module: '@sample/kit', name: 'add' };
  await inProject(async (check) => {
    const { snippets: [same, other, unknown] } = await check(
      code('function add(value: number): number;', { symbol }),
      code('function add(value: string): number;', { symbol }),
      code('function add(value: Price): number;', { symbol }),
    );
    assertEquals(same.errors, []);
    assertEquals(same.names.map(({ text }) => text), ['add', 'value']);
    assertStringIncludes(other.errors[0].message, 'The signature differs from @sample/kit.');
    assertStringIncludes(unknown.errors[0].message, "no exported member 'Price'");
  });
});

Deno.test('an error in the example project stops the build at its line', async () => {
  await inProject(async (_check, root) => {
    const project = { root, files: ['shop.ts'], version: 'two' };
    await using checker = new CodeChecker(project, join(root, 'cache'));
    const error = await assertRejects(() => checker.checkProject(), Error);
    assertStringIncludes(error.message, 'has 1 error.');
    assertStringIncludes(error.message, '\ndocs/content/_example/shop.ts:4 TS2345 [ERROR]: ');
    await Deno.writeTextFile(join(root, 'shop.ts'), FILES['shop.ts']);
    await using second = new CodeChecker({ ...project, version: 'three' }, join(root, 'cache'));
    await second.checkProject();
  }, { ...FILES, 'shop.ts': FILES['shop.ts'].replace('add(1)', "add('1')") });
});
