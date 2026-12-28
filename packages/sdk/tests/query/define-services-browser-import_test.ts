interface InfoDependency {
  readonly specifier: string;
}

interface InfoModule {
  readonly dependencies?: readonly InfoDependency[];
  readonly specifier: string;
}

interface InfoGraph {
  readonly modules: readonly InfoModule[];
}

const sdkRoot = new URL('../../mod.ts', import.meta.url);
const sdkPresets = new URL('../../src/presets/mod.ts', import.meta.url);
const sdkClient = new URL('../../src/client/mod.ts', import.meta.url);
const sdkPorts = new URL('../../src/ports/mod.ts', import.meta.url);
const sdkInProcess = new URL('../../src/in-process/mod.ts', import.meta.url);
const queryEntry = new URL('../../src/query/mod.ts', import.meta.url);

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

async function readInfoGraph(entry: URL): Promise<InfoGraph> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['info', '--json', entry.href],
    stderr: 'piped',
    stdout: 'piped',
  }).output();

  if (!output.success) {
    throw new Error(
      `deno info failed for ${entry.href} (exit ${output.code}):\n${decode(output.stderr)}`,
    );
  }

  return JSON.parse(decode(output.stdout));
}

function findBrowserUnsafeEdges(graph: InfoGraph): readonly string[] {
  const unsafeEdges = new Set<string>();

  for (const module of graph.modules) {
    if (
      module.specifier.includes('/packages/kv/') ||
      module.specifier.startsWith('jsr:@netscript/kv') ||
      module.specifier.startsWith('jsr:/@netscript/kv') ||
      module.specifier.startsWith('node:') ||
      module.specifier.includes('/packages/logger/') ||
      module.specifier.includes('/src/in-process/')
    ) {
      unsafeEdges.add(module.specifier);
    }

    for (const dependency of module.dependencies ?? []) {
      if (
        dependency.specifier === '@netscript/kv' ||
        dependency.specifier.startsWith('node:') ||
        dependency.specifier.includes('/in-process/')
      ) {
        unsafeEdges.add(`${module.specifier} -> ${dependency.specifier}`);
      }
    }
  }

  return [...unsafeEdges].sort();
}

Deno.test('defineServices entries remain browser-safe and do not install the server cache', async () => {
  const childSource = `
    const sdk = await import(${JSON.stringify(sdkRoot.href)});
    if (typeof sdk.defineServices !== 'function') {
      throw new Error('SDK root no longer exports defineServices');
    }

    const query = await import(${JSON.stringify(queryEntry.href)});
    const rootHasProvider = query.hasCacheProvider();
    if (rootHasProvider !== false) {
      throw new Error(
        'Expected root defineServices import to leave hasCacheProvider() false; observed ' +
          String(rootHasProvider),
      );
    }

    const presets = await import(${JSON.stringify(sdkPresets.href)});
    if (typeof presets.defineServices !== 'function') {
      throw new Error('SDK presets entry does not export defineServices');
    }
    if (query.hasCacheProvider() !== false) {
      throw new Error('SDK presets import installed a cache provider');
    }
  `;
  const child = await new Deno.Command(Deno.execPath(), {
    args: ['eval', '--quiet', childSource],
    stderr: 'piped',
    stdout: 'piped',
  }).output();

  if (!child.success) {
    throw new Error(
      `fresh Deno child rejected a defineServices entry (exit ${child.code}):\n${
        decode(child.stderr)
      }`,
    );
  }

  for (const entry of [sdkRoot, sdkPresets, sdkClient, sdkPorts]) {
    const unsafeEdges = findBrowserUnsafeEdges(await readInfoGraph(entry));
    if (unsafeEdges.length > 0) {
      throw new Error(
        `${entry.pathname} reaches server-only browser-unsafe edges:\n${unsafeEdges.join('\n')}`,
      );
    }
  }

  // @netscript/sdk/in-process is a server/host subpath permitted node:async_hooks and
  // node:crypto, while staying free of @netscript/kv, @netscript/logger, and hono.
  const inProcessGraph = await readInfoGraph(sdkInProcess);
  const disallowedInProcessEdges = new Set<string>();
  for (const module of inProcessGraph.modules) {
    if (
      module.specifier.includes('/packages/kv/') ||
      module.specifier.startsWith('jsr:@netscript/kv') ||
      module.specifier.includes('/packages/logger/') ||
      module.specifier.includes('hono')
    ) {
      disallowedInProcessEdges.add(module.specifier);
    }
  }
  if (disallowedInProcessEdges.size > 0) {
    throw new Error(
      `${sdkInProcess.pathname} reaches disallowed runtime edges:\n${
        [...disallowedInProcessEdges].sort().join('\n')
      }`,
    );
  }

  // @netscript/sdk/cache/db-invalidation uses @netscript/kv/singleflight (pure TS)
  // and structural ports, so it must remain strictly free of ioredis and node:* static edges.
  const dbInvalidationEntry = new URL('../../src/cache/db-invalidation.ts', import.meta.url);
  const dbInvalidationGraph = await readInfoGraph(dbInvalidationEntry);
  const disallowedInvalidationEdges = new Set<string>();
  for (const module of dbInvalidationGraph.modules) {
    if (
      module.specifier.startsWith('node:') ||
      module.specifier.includes('ioredis')
    ) {
      disallowedInvalidationEdges.add(module.specifier);
    }
    for (const dependency of module.dependencies ?? []) {
      if (
        dependency.specifier.startsWith('node:') ||
        dependency.specifier.includes('ioredis')
      ) {
        disallowedInvalidationEdges.add(`${module.specifier} -> ${dependency.specifier}`);
      }
    }
  }
  if (disallowedInvalidationEdges.size > 0) {
    throw new Error(
      `${dbInvalidationEntry.pathname} reaches disallowed ioredis/node edges:\n${
        [...disallowedInvalidationEdges].sort().join('\n')
      }`,
    );
  }
});
