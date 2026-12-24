/** Two builds of one commit give the same type cards, on a fast computer and on a slow one. */
import { assertEquals } from '@std/assert';
import { readNames } from '../../content/code/names.ts';
import { readRegion } from '../../landing/code.ts';
import { type Compiler, readSamples } from '../../tasks/landing.ts';

const SAMPLES = ['first.ts', 'second.ts'].map((name) => {
  const source = `// #region sample\nconst invited = send(email);\n// #endregion\n`;
  return { name, source, region: readRegion(source, name) };
});

Deno.test('the compiler gets one question after the other, in the order of the samples', async () => {
  const asked: string[] = [];
  let open = 0;
  let most = 0;
  /** The first question takes the longest, so a build that does not wait gets it last. */
  const answer = async <T>(question: string, value: T): Promise<T> => {
    most = Math.max(most, ++open);
    const wait = Math.max(0, 10 - asked.push(question));
    await new Promise((resolve) => setTimeout(resolve, wait));
    open--;
    return value;
  };
  const compiler: Compiler = {
    diagnostics: (name) => answer(`errors of ${name}`, []),
    hover: (name, { line, character }) =>
      answer(
        `${name} ${line}:${character}`,
        `\`\`\`typescript\nconst at${character}: string\n\`\`\``,
      ),
  };

  const { lines, types } = await readSamples(compiler, SAMPLES);

  const names = readNames(SAMPLES[0].region.text);
  assertEquals(names.map(({ text }) => text), ['invited', 'send', 'email']);
  assertEquals(asked, [
    ...SAMPLES.map(({ name }) => `errors of ${name}`),
    ...SAMPLES.flatMap(({ name, region }) =>
      names.map(({ line, column }) => `${name} ${line + region.offset}:${column}`)
    ),
  ]);
  assertEquals(most, 1);
  // Both samples have the same three types, and a card shows each type once.
  assertEquals(types.length, 3);
  assertEquals(Object.keys(lines), SAMPLES.map(({ name }) => name));
});
