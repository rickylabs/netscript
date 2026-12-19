import { assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join } from '@std/path';
import { renderTemplate } from '../../src/kernel/adapters/scaffold/template-adapter.ts';

const templates = fromFileUrl(
  new URL('../../src/kernel/assets/starters/shop/service/', import.meta.url),
);

Deno.test('the tests that the shop starter ships pass', async () => {
  const root = await Deno.makeTempDir({ prefix: 'shop-service-' });
  try {
    for (
      const file of [
        'application/shop.ts',
        'application/shop_test.ts',
        'domain/order.ts',
        'domain/order_test.ts',
      ]
    ) {
      const source = renderTemplate(await Deno.readTextFile(join(templates, `${file}.template`)), {
        projectName: 'my-shop',
      });
      await Deno.mkdir(dirname(join(root, file)), { recursive: true });
      await Deno.writeTextFile(join(root, file), source);
    }
    const imports = { '@std/assert': import.meta.resolve('@std/assert') };
    await Deno.writeTextFile(join(root, 'deno.json'), JSON.stringify({ imports }));
    // The use cases import types only, so they run without the contract and the database.
    const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
      args: ['test', '--no-check', '--no-lock'],
      cwd: root,
      env: { NO_COLOR: '1' },
    }).output();
    const output = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
    assertEquals(code, 0, output);
    assertEquals(/(\d+) passed \| 0 failed/.exec(output)?.[1], '5', output);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
