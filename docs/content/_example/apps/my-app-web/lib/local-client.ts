import type { InProcessServiceApp } from '@netscript/sdk/in-process';

declare const app: InProcessServiceApp;
declare const input: { email: string };
declare const context: { signal: AbortSignal };

import { createServiceClient } from '@netscript/sdk/client';
import { createInProcessTransport } from '@netscript/sdk/in-process';
import { MembersContractV1 } from '@my-app/contracts';

const client = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
  transport: createInProcessTransport({ app }),
});

const result = await client.invite(input, { context });

export { result };
