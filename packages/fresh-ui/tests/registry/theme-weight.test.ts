import { assert, assertEquals } from '@std/assert';
import registry from '../../registry.json' with { type: 'json' };

Deno.test('a rule for one theme weighs no more than :root plus the component selector', async () => {
  const paths = new Set(
    registry.items.flatMap((item) => (item.files ?? []).map((file) => file.path)).filter((path) =>
      path.endsWith('.css') && !path.includes('/theme/')
    ),
  );
  let found = 0;
  for (const path of paths) {
    const css = await Deno.readTextFile(new URL(`../../../../${path}`, import.meta.url));
    found += css.split(":root:where([data-theme='").length - 1;
    assertEquals(css.match(/:root(?::is\()?\[data-theme='[^\n]*/g), null, path);
  }
  assert(found > 0, 'no theme rules found, so this test no longer reads the right files');
});
