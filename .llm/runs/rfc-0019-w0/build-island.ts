import { fresh } from '@netscript/fresh-runtime/vite';
import { createBuilder } from 'npm:vite@8.4.1';
import type { InlineConfig, Plugin } from 'npm:vite@8.4.1';
const graph: Plugin = {
  name: 'receipt',
  generateBundle(_, bundle) {
    if (this.environment.name !== 'client') return;
    const chunks = Object.values(bundle).filter((x) => x.type === 'chunk');
    const modules = Object.fromEntries(
      chunks.map(
        (chunk) => [
          chunk.fileName,
          Object.keys(chunk.modules).map((id) =>
            id.replaceAll(Deno.args[0], '.').replaceAll(Deno.cwd(), 'runtime')
              .replace(
                /^.*\/node_modules\//,
                'npm/',
              )
          ),
        ],
      ),
    );
    this.emitFile({
      type: 'asset',
      fileName: 'client-graph.json',
      source: JSON.stringify(modules),
    });
  },
};
const config: InlineConfig = {
  root: Deno.args[0],
  configFile: false,
  ssr: { noExternal: ['drizzle-orm', 'zod'] },
  plugins: [fresh({ islandSpecifiers: ['./Form.tsx'] }), graph],
};
const builder = await createBuilder(config);
await builder.buildApp();
