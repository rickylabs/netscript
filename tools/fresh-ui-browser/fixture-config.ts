/**
 * Write the Deno config that builds fixtures from the registry sources with the dependency catalog
 * of the workspace, and return its path.
 */
export async function writeFixtureConfig(): Promise<string> {
  const configUrl = new URL('./gap.deno.json', import.meta.url);
  const config: { imports: Record<string, string>; catalog?: unknown } = JSON.parse(
    await Deno.readTextFile(configUrl),
  );
  const workspace: { catalog: Record<string, string> } = JSON.parse(
    await Deno.readTextFile(new URL('../../deno.json', import.meta.url)),
  );
  // Referencing a workspace entry from a standalone config also resolves its catalog imports.
  // Derive the catalog each run so browser fixtures cannot pin a second dependency inventory.
  config.catalog = workspace.catalog;
  // This browser tool is outside the workspace; materialize its SSR renderer from the one root catalog.
  config.imports['preact-render-to-string'] = `npm:preact-render-to-string@${
    workspace.catalog['preact-render-to-string']
  }`;
  for (const [name, target] of Object.entries(config.imports)) {
    if (target.startsWith('.')) config.imports[name] = new URL(target, configUrl).href;
  }
  await Deno.mkdir('test-results', { recursive: true });
  const path = 'test-results/gap.bundle.deno.json';
  await Deno.writeTextFile(path, JSON.stringify(config));
  return path;
}
