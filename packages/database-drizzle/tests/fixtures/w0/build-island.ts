import { fresh } from '@netscript/fresh-runtime/vite';

const rootConfig = JSON.parse(
  Deno.readTextFileSync(new URL('../../../../../deno.json', import.meta.url)),
) as { catalog: { vite: string } };
const { createBuilder } = await import(`npm:vite@${rootConfig.catalog.vite}`);

interface ViteChunk {
  type: string;
  fileName: string;
  modules: Record<string, unknown>;
}

const graph = {
  name: 'receipt',
  generateBundle(
    this: {
      environment: { name: string };
      emitFile(asset: { type: 'asset'; fileName: string; source: string }): void;
    },
    _options: unknown,
    bundle: Record<string, ViteChunk>,
  ) {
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

const config = {
  root: Deno.args[0],
  configFile: false,
  ssr: { noExternal: ['drizzle-orm', 'zod'] },
  plugins: [fresh({ islandSpecifiers: ['./Form.tsx'] }), graph],
};
const builder = await createBuilder(config);
await builder.buildApp();
