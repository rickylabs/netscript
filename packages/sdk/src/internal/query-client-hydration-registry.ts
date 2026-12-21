/** Read and write client configuration without retaining request-scoped caches. @module */
import type { QueryClientHydrationConfig } from '../query-client/hydration.ts';

/** A client owns its configuration for as long as the client is reachable. */
export const queryClientHydration: WeakMap<object, QueryClientHydrationConfig> = new WeakMap();
