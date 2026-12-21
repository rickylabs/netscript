import { assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { FORM_RULES } from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';

const SOURCE = new URL('../../../packages/fresh-ui/tests/publish-size.test.ts', import.meta.url);
const BUDGETS = new URL(
  '../../../tools/docs-site/fresh-ui/payload-budgets.ts',
  import.meta.url,
);

/**
 * Exercise the real package budget test with matching authored and embedded fixture bytes.
 *
 * Only the `shipped component CSS` test runs. The registry catalog and contract are stubs that
 * satisfy the test module's imports; the budgets are the real `payload-budgets.ts`.
 */
async function runBudgetFixture(
  checkoutName: string,
  options: { stale?: boolean; extraSource?: boolean; oversized?: boolean } = {},
): Promise<{ code: number; output: string }> {
  const temporary = await Deno.makeTempDir({ prefix: 'css-budget-location-' });
  try {
    const root = join(temporary, checkoutName, 'checkout');
    await Deno.mkdir(join(temporary, 'tools/docs-site/fresh-ui'), { recursive: true });
    await Deno.writeTextFile(
      join(temporary, 'tools/docs-site/fresh-ui/payload-budgets.ts'),
      await Deno.readTextFile(BUDGETS),
    );
    await Deno.mkdir(join(root, 'tests'), { recursive: true });
    await Deno.mkdir(join(root, 'registry/components/ui'), { recursive: true });
    await Deno.mkdir(join(root, 'registry/theme/presets'), { recursive: true });
    const source = options.oversized
      ? Array.from({ length: 16_000 }, (_, i) => `.sample-${i}{--id:${i * 7919};padding:${i}px}\n`)
        .join('')
      : '.sample{color:red}\n';
    const theme = '/*' + 'theme bytes excluded '.repeat(20_000) + '*/';
    await Deno.writeTextFile(join(root, 'registry/components/ui/sample.css'), source);
    await Deno.writeTextFile(join(root, 'registry/theme/presets/ignored.css'), theme);
    if (options.extraSource) {
      await Deno.writeTextFile(join(root, 'registry/components/ui/unshipped.css'), '.unshipped{}');
    }
    await Deno.writeTextFile(
      join(root, 'tests/publish-size.test.ts'),
      await Deno.readTextFile(SOURCE),
    );
    const embedded: Record<string, string> = {
      'registry/components/ui/sample.css': options.stale ? '.old{}' : source,
      'registry/theme/presets/ignored.css': theme,
    };
    for (const { name, values } of FORM_RULES) {
      await Deno.mkdir(join(root, 'registry/forms', name), { recursive: true });
      for (const value of values) {
        const path = `registry/forms/${name}/${value}.css`;
        embedded[path] = `.sample{--${name}:${value}}\n`;
        await Deno.writeTextFile(join(root, path), embedded[path]);
      }
    }
    const styles = [];
    for (const style of ['bloom', 'brutal', 'tactile', 'cupertino', 'tonal', 'fluent', 'liquid']) {
      const path = `registry/styles/${style}/sample.css`;
      const css = `.sample{--style:${style}}\n`;
      await Deno.mkdir(join(root, 'registry/styles', style), { recursive: true });
      await Deno.writeTextFile(join(root, path), css);
      embedded[path] = css;
      styles.push({
        name: `style-${style}`,
        type: 'registry:style',
        files: [{ path }],
        meta: { components: {}, netscriptStyleSheets: { sample: path } },
      });
    }
    await Deno.writeTextFile(
      join(root, 'registry.generated.ts'),
      'export const FRESH_UI_CORE_REGISTRY_CONTENT: Record<string,string> = ' +
        JSON.stringify(embedded) + ';\n',
    );
    await Deno.mkdir(join(root, 'src/registry'), { recursive: true });
    await Deno.mkdir(join(root, 'src/tokens/theme'), { recursive: true });
    await Deno.mkdir(join(root, 'src/contracts'), { recursive: true });
    for (
      const file of [
        'tokens/theme/component-forms.ts',
        'registry/style-sheets.ts',
        'registry/style-extensions.ts',
        'contracts/style-extension.ts',
      ]
    ) {
      await Deno.copyFile(new URL(`../src/${file}`, SOURCE), join(root, 'src', file));
    }
    await Deno.writeTextFile(
      join(root, 'src/registry/registry-contract.ts'),
      'export interface RegistryItem { readonly name: string; readonly type: string; ' +
        'readonly meta?: Readonly<Record<string, unknown>>; ' +
        'readonly files?: readonly { readonly path: string; readonly target?: string }[] }\n',
    );
    await Deno.writeTextFile(
      join(root, 'src/registry/fresh-ui-registry.ts'),
      "import type { RegistryItem } from './registry-contract.ts';\n" +
        'export const freshUiRegistryJson: { readonly items: readonly RegistryItem[] } = ' +
        JSON.stringify({ items: styles }) + ';\n',
    );
    // Independent config avoids inherited scratch exclusions; dependencies match the real test.
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({
        imports: { '@std/assert': 'jsr:@std/assert@^1', '@std/path': 'jsr:@std/path@^1' },
      }),
    );
    const child = await new Deno.Command(Deno.execPath(), {
      args: [
        'test',
        '--allow-read',
        '--no-lock',
        '--config',
        join(root, 'deno.json'),
        '--filter',
        'shipped component CSS',
        join(root, 'tests/publish-size.test.ts'),
      ],
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    return {
      code: child.code,
      output: new TextDecoder().decode(child.stdout) + new TextDecoder().decode(child.stderr),
    };
  } finally {
    await Deno.remove(temporary, { recursive: true });
  }
}

Deno.test('CSS inventory is independent of a checkout ancestor named theme', async () => {
  for (const checkout of ['ordinary', 'theme']) {
    const result = await runBudgetFixture(checkout);
    assertEquals(result.code, 0, result.output);
    assertStringIncludes(result.output, '"style-cupertino":{"files":1');
    assertStringIncludes(result.output, '"style-tonal":{"files":1');
    assertStringIncludes(result.output, '"style-fluent":{"files":1');
    assertStringIncludes(result.output, '"style-liquid":{"files":1');
    assertStringIncludes(result.output, '"style-bloom":{"files":1');
    assertStringIncludes(result.output, '"style-brutal":{"files":1');
    assertStringIncludes(result.output, '"style-tactile":{"files":1');
    assertStringIncludes(result.output, '"formsCss":{"files":120');
    assertStringIncludes(result.output, '"componentCss":{"files":1');
  }
});

Deno.test('theme-named checkout still rejects stale and unshipped component CSS', async () => {
  for (const options of [{ stale: true }, { extraSource: true }]) {
    const result = await runBudgetFixture('theme', options);
    assertEquals(result.code, 1, result.output);
    assertStringIncludes(
      result.output,
      options.stale ? 'Stale shipped CSS' : 'Budget must cover every',
    );
  }
});

Deno.test('planned growth ceiling still rejects excessive raw and gzip bytes independently', async () => {
  const result = await runBudgetFixture('theme', { oversized: true });
  assertEquals(result.code, 1, result.output);
  assertStringIncludes(result.output, 'componentCss raw payload');
  assertStringIncludes(result.output, 'componentCss gzip payload');
});
