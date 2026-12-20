import { baseContract, SuccessSchema } from '@netscript/contracts';
import { z } from 'zod';
import { createServiceClient, safe } from '../src/client/mod.ts';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true
  : false;
type Assert<T extends true> = T;

const contract = {
  invite: baseContract.errors({
    ALREADY_MEMBER: { status: 409 },
    QUOTA: { status: 429, data: z.object({ limit: z.number() }) },
  }).input(z.object({ name: z.string() })).output(SuccessSchema),
};

async function checkMixedErrors() {
  const client = createServiceClient({ serviceName: 'members', contract });
  const result = await safe(client.invite({ name: 'alice' }));
  if (result.isDefined) {
    const error = result.error;
    if (error.code === 'ALREADY_MEMBER') {
      type _NoPayload = Assert<Equal<typeof error.data, undefined>>;
      type _Status = Assert<Equal<typeof error.status, number>>;
    } else if (error.code === 'QUOTA') {
      type _Quota = Assert<Equal<typeof error.data, { limit: number }>>;
      // @ts-expect-error -- data must retain the schema's limit type.
      const _badLimit: string = error.data.limit;
    }
  }
}
void checkMixedErrors;
