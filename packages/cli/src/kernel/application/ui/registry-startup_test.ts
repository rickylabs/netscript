import { assert, assertEquals } from '@std/assert';

/** Registry payload carriers: core components and themes, each kept off the startup path. */
const REGISTRY_CARRIERS = [
  '/fresh-ui/registry.generated.ts',
  '/fresh-ui-themes/themes.generated.ts',
];

type Module = {
  specifier: string;
  dependencies?: { isDynamic?: boolean; code?: { specifier: string } }[];
};

async function loadModuleGraph(entry: string): Promise<{ modules: Module[] }> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['info', '--json', entry],
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  return JSON.parse(new TextDecoder().decode(result.stdout)) as { modules: Module[] };
}

function assertStaticGraphExcludesCarriers(entry: string, graph: { modules: Module[] }): void {
  const modules = new Map(graph.modules.map((module) => [module.specifier, module]));
  const seen = new Set<string>();
  function visit(specifier: string) {
    if (seen.has(specifier)) return;
    seen.add(specifier);
    for (const carrier of REGISTRY_CARRIERS) assert(!specifier.endsWith(carrier), specifier);
    for (const dependency of modules.get(specifier)?.dependencies ?? []) {
      if (dependency.code && !dependency.isDynamic) visit(dependency.code.specifier);
    }
  }
  visit(entry);
  assert(seen.size > 1, 'Traverse resolved static imports, not only the entrypoint');
}

Deno.test('CLI registry command graph keeps registry payload out of static startup', async () => {
  // Verify the thin CLI binary entrypoint keeps registry carriers out of its static graph.
  const binEntry = new URL('../../../../bin/netscript.ts', import.meta.url).href;
  const binGraph = await loadModuleGraph(binEntry);
  assertStaticGraphExcludesCarriers(binEntry, binGraph);

  // Verify the full CLI composition root keeps registry carriers off static startup while
  // keeping them reachable through the dynamic `ui` command path.
  const cliEntry = new URL('../../../public/composition/run-public-cli.ts', import.meta.url).href;
  const cliGraph = await loadModuleGraph(cliEntry);
  assertStaticGraphExcludesCarriers(cliEntry, cliGraph);
  for (const carrier of REGISTRY_CARRIERS) {
    assert(
      cliGraph.modules.some((module) => module.specifier.endsWith(carrier)),
      `${carrier} remains reachable through the dynamic command path`,
    );
  }
});
