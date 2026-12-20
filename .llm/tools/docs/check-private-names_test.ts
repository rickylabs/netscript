import { assertEquals } from '@std/assert';
import { join } from '@std/path';
import { findPrivateNames, namePattern } from './check-private-names.ts';

Deno.test('private names are counted and never printed', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(root, 'guides'));
    await Deno.writeTextFile(
      join(root, 'index.html'),
      '<p>Northwind\n  Foods and northwind foods</p>',
    );
    await Deno.writeTextFile(
      join(root, 'guides/a.md'),
      'Northwindfoods and Zoëlla are other words.',
    );
    await Deno.writeTextFile(join(root, 'guides/Zoë.js'), 'export {}');
    assertEquals(namePattern(' \n'), undefined);
    const result = await findPrivateNames(root, namePattern('Northwind Foods\nZoë\n')!);
    assertEquals(result, {
      files: 3,
      found: [{ file: 'guides/<name>.js', matches: 1 }, { file: 'index.html', matches: 2 }],
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('the command fails without names, without files and with a match', async () => {
  const root = await Deno.makeTempDir();
  const run = async (names: string) => {
    const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        '--allow-env',
        new URL('./check-private-names.ts', import.meta.url).href,
        root,
      ],
      env: { DOCS_PRIVATE_NAMES: names },
    }).output();
    const text = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
    assertEquals(/northwind/i.test(text), false);
    return code;
  };
  try {
    assertEquals(await run('Northwind'), 2);
    await Deno.writeTextFile(join(root, 'index.html'), 'Northwind');
    assertEquals(await run(''), 2);
    assertEquals(await run('Northwind'), 1);
    assertEquals(await run('Contoso'), 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
