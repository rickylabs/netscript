import { assert, assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join } from '@std/path';
import { cp } from 'node:fs/promises';
import { findPackageJSON } from 'node:module';

const fixture = fromFileUrl(new URL('../fixtures/unified-runtime-composition/', import.meta.url));

async function build(root: string, outputDir: string) {
  const result = await new Deno.Command(Deno.execPath(), {
    cwd: join(fixture, '../../..'),
    args: [
      'eval',
      '--frozen',
      '--cached-only',
      `
      import { createBuilder } from 'vite';
      import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
      const [root,outputDir] = Deno.args;
      const builder=await createBuilder({root,configFile:false,plugins:[createNetScriptVitePlugin({
        appRoot:root, outputDir, unifiedRuntime:{serverDir:'server'},
      })]});
      await builder.buildApp();
    `,
      root,
      outputDir,
    ],
  }).output();
  const decoder = new TextDecoder();
  assertEquals(result.code, 0, decoder.decode(result.stdout) + decoder.decode(result.stderr));
}

/** Build the real Nitro composition with a locally installed copy of the locked OTel API. */
export async function withUnifiedRuntime(exercise: (dir: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir();
  // A nested deno.json owns the fixture commands, but Deno info treats it as
  // an independent workspace. Stage these exact application inputs under
  // `packages/fresh/_fresh` so they keep the Fresh member's frozen dependency
  // graph while staying inside a directory skipped by local package copying.
  const scratchParent = join(fixture, '../../..', '_fresh');
  await Deno.mkdir(scratchParent, { recursive: true });
  const root = await Deno.makeTempDir({ dir: scratchParent, prefix: '.orders-' });
  try {
    await Deno.mkdir(join(root, 'routes'));
    await Deno.mkdir(join(root, 'server/api'), { recursive: true });
    for (
      const file of [
        'main.ts',
        'deps.ts',
        'utils.ts',
        'orders.ts',
        'routes/index.tsx',
        'server/api/stream.ts',
      ]
    ) {
      await Deno.copyFile(join(fixture, file), join(root, file));
    }
    // A locally installed ESM entry must not split the OpenTelemetry context
    // from the CJS copy selected through the Deno graph.
    const manifest = findPackageJSON(
      import.meta.resolve('npm:@opentelemetry/api@^1.10.0'),
      import.meta.url,
    );
    assert(manifest);
    await cp(dirname(manifest), join(root, 'node_modules/@opentelemetry/api'), { recursive: true });
    await build(root, join(dir, '.output'));
    assert((await Deno.stat(join(dir, '.output/server/index.mjs'))).isFile);
    await exercise(dir);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(dir, { recursive: true });
  }
}
