import { oc } from '@orpc/contract';
import { z } from 'zod';
import { defineSdkClientContribution } from '../../src/client/mod.ts';
import type { CreateServiceClientOptions, SdkClientTransportPolicy } from '../../src/ports/mod.ts';
import { type DefineServiceConfig, defineServices } from '../../src/presets/mod.ts';

const contract = {
  list: oc.input(z.object({ limit: z.number() })).output(z.array(z.string())),
};
const directOnly = defineSdkClientContribution<{ session: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'app:session',
  context: { session: 'required' },
  headerKeys: ['x-session'],
  responseCache: { mode: 'direct-only' },
  prepare: ({ context }) => ({ headers: { 'x-session': context.session } }),
});
const jar = () => new Request('https://example.test');

declare const inBrowser: boolean;
declare const widened: SdkClientTransportPolicy;
declare const maybeWidened: SdkClientTransportPolicy | undefined;
declare const timeoutOrInclude: { timeout: number } | { credentials: 'include' };
declare const timeoutOrOmit: { timeout: number } | { credentials: 'omit' };
declare const maybeInclude: { credentials?: 'omit' | 'include' };
declare const maybeOmit: { credentials?: 'omit' | 'same-origin' };
declare const maybeJar: { cookieJar?: () => Request };
/** Configurations that a helper returns, so the option itself is optional. */
declare const helper: {
  include: { contract: typeof contract; transportPolicy?: { credentials: 'include' } };
  omit: { contract: typeof contract; transportPolicy?: { credentials: 'omit' } };
  jar: { contract: typeof contract; transportPolicy?: { cookieJar: () => Request } };
  widened: { contract: typeof contract; transportPolicy?: SdkClientTransportPolicy };
  directOnly: { contract: typeof contract; contributions?: readonly [typeof directOnly] };
};

const services = defineServices({
  plain: { contract },
  timeout: { contract, transportPolicy: { timeout: 1_000 } },
  omit: { contract, transportPolicy: { credentials: 'omit' } },
  sameOrigin: { contract, transportPolicy: { credentials: 'same-origin' } },
  policyUndefined: { contract, transportPolicy: undefined },
  policyMaybeOmit: { contract, transportPolicy: maybeOmit },
  policyTimeoutOrOmit: { contract, transportPolicy: timeoutOrOmit },
  jarUndefined: { contract, transportPolicy: { cookieJar: undefined } },
  jarUndefinedOmit: { contract, transportPolicy: { cookieJar: undefined, credentials: 'omit' } },
  spreadOmit: {
    contract,
    ...(inBrowser ? { transportPolicy: { credentials: 'omit' as const } } : {}),
  },
  helperOmit: helper.omit,

  include: { contract, transportPolicy: { credentials: 'include' } },
  jar: { contract, transportPolicy: { cookieJar: jar } },
  jarUndefinedInclude: {
    contract,
    transportPolicy: { cookieJar: undefined, credentials: 'include' },
  },
  policyMaybeInclude: { contract, transportPolicy: maybeInclude },
  policyMaybeJar: { contract, transportPolicy: maybeJar },
  policyTimeoutOrInclude: { contract, transportPolicy: timeoutOrInclude },
  policyWidened: { contract, transportPolicy: widened },
  policyMaybeWidened: { contract, transportPolicy: maybeWidened },
  spreadInclude: {
    contract,
    ...(inBrowser ? { transportPolicy: { credentials: 'include' as const } } : {}),
  },
  spreadWidened: { contract, ...(maybeWidened ? { transportPolicy: maybeWidened } : {}) },
  helperInclude: helper.include,
  helperJar: helper.jar,
  helperWidened: helper.widened,

  directOnly: { contract, contributions: [directOnly] as const },
  spreadDirectOnly: {
    contract,
    ...(inBrowser ? { contributions: [directOnly] as const } : {}),
  },
  helperDirectOnly: helper.directOnly,
});

type Equal<TLeft, TRight> = [TLeft] extends [TRight] ? [TRight] extends [TLeft] ? true : false
  : false;
/** Every other service may be absent from `queries` and `queryUtils` at runtime. */
type Served =
  | 'plain'
  | 'timeout'
  | 'omit'
  | 'sameOrigin'
  | 'policyUndefined'
  | 'policyMaybeOmit'
  | 'policyTimeoutOrOmit'
  | 'jarUndefined'
  | 'jarUndefinedOmit'
  | 'spreadOmit'
  | 'helperOmit';
const queries: Equal<keyof typeof services.queries, Served> = true;
const queryUtils: Equal<keyof typeof services.queryUtils, Served> = true;
void [queries, queryUtils, services.clients.include, services.clients.helperJar];
void services.queries.spreadOmit.list({ limit: 20 });

// A client option that the preset does not declare would be dropped without an error.
const undeclared: Equal<
  Exclude<
    keyof CreateServiceClientOptions<typeof contract>,
    keyof DefineServiceConfig<typeof contract>
  >,
  never
> = true;
void undeclared;

defineServices({
  // @ts-expect-error an unknown credentials mode is rejected
  invalid: { contract, transportPolicy: { credentials: 'always' } },
});
