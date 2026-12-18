/** Browser observation shared by the runtime probe and real-DOM contract tests. */

/**
 * Resolve the already-loaded `@netscript/fresh/query` module URL from the browser
 * resource timeline. Published JSR dev servers rewrite `@netscript/fresh/query`
 * imports to a concrete `/.fresh/jsr/.../application/query/mod.ts` URL, while a
 * direct `/@id/@netscript/fresh/query` request has no importer and cannot resolve
 * a JSR package in the Vite dev server; the fallback keeps local-source probes
 * and older dev servers working.
 */
export function queryModuleResolverExpression(fallbackPath: string): string {
  return `(async () => {
    const candidates = [
      ...performance.getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => /\\/application\\/query\\/mod\\.ts(?:\\?|$)/.test(name)),
      ${JSON.stringify(fallbackPath)},
    ];
    for (const candidate of candidates) {
      try {
        const module = await import(candidate);
        if (module && typeof module.getIslandQueryClient === 'function') return module;
      } catch {
        // Try the next candidate when this runtime does not expose the URL.
      }
    }
    return null;
  })()`;
}

export function islandHydrationObservationExpression(fallbackQueryPath: string): string {
  return `(async () => {
    const surface = document.querySelector('main [data-query-result]');
    const freshIslandElement = surface?.tagName.toLowerCase() ?? null;
    const queryModule = await ${queryModuleResolverExpression(fallbackQueryPath)};
    if (!queryModule) {
      return { queryClientFound: false, listQueryFound: false, freshIslandElement };
    }
    const { getIslandQueryClient } = queryModule;
    const queryClient = getIslandQueryClient();
    const queries = queryClient.getQueryCache().getAll();
    const listQuery = queries.find((query) =>
      Array.isArray(query.queryKey) && query.queryKey[0] === 'users' && query.queryKey[1] === 'list'
    );
    return {
      queryClientFound: queryClient !== null,
      listQueryFound: listQuery !== undefined,
      freshIslandElement,
    };
  })()`;
}
