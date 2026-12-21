import {
  defineQueryDataSerializerHandler,
  type QueryDataSerializerOptions,
  type SsrStreamingMode,
} from '@netscript/sdk/query-client/hydration';
import type {
  CreateServiceQueryUtilsOptions,
  NetScriptQueryClientOptions,
} from '@netscript/sdk/query-client';

class Price {
  constructor(readonly cents: number) {}
}
const price = defineQueryDataSerializerHandler({
  condition(value): value is Price {
    return value instanceof Price;
  },
  serialize(value) {
    // @ts-expect-error the predicate gives the encoder Price, not any
    const _invalid: string = value.cents;
    return value.cents;
  },
  deserialize(wire) {
    // @ts-expect-error the decoder must narrow untrusted data
    const _invalid: number = wire;
    if (typeof wire !== 'number') throw new TypeError();
    return new Price(wire);
  },
});
const serializer: QueryDataSerializerOptions = { handlers: { price, date: undefined } };
const _client: NetScriptQueryClientOptions = { hydration: serializer, retry: false };
const mode: SsrStreamingMode = 'server';
const _options: CreateServiceQueryUtilsOptions = {
  serializer,
  ssrStreaming: mode,
  prefix: 'catalog',
};
// @ts-expect-error a service key prefix is one string
const _oldPath: CreateServiceQueryUtilsOptions = { path: ['catalog'] };
