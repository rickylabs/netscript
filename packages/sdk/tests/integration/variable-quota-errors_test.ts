import { assert, assertEquals } from '@std/assert';
import { implement } from '@orpc/server';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { createService } from '@netscript/service';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { z } from 'zod';
import { createServiceClient, isDefinedError, safe } from '../../src/client/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
} from '../../src/in-process/mod.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/root-snapshot.ts';

const contract = {
  ping: baseContract.meta(routeMeta({ method: 'POST', path: '/ping' }))
    .meta(accessMeta({ authentication: 'none' })).output(z.string()),
};
const api = implement(contract);
const serviceName = 'quota';
const rpcPath = buildServiceRpcPath({ routerName: serviceName });

for (const anonymous of ['deny', 1] as const) {
  const denied = anonymous === 'deny';
  const code = denied ? 'UNAUTHORIZED' : 'SERVICE_UNAVAILABLE';
  Deno.test(`variable quota ${code} is a defined SDK error over HTTP and in process`, async () => {
    let attempts = 0;
    captureInProcessRootSnapshot();
    try {
      const server = await createService(api.router({ ping: api.ping.handler(() => 'pong') }), {
        name: serviceName,
      }).withProcedureRateLimit({
        store: {
          supportsVariableFixedWindow: true,
          reserve() {
            attempts++;
            throw new Error('private store detail');
          },
        },
        limit: () => 1,
        windowMs: 60000,
        anonymous,
      }).withRPC({ rpcPath }).serve({ hostname: '127.0.0.1', port: 0, handleSignals: false });
      try {
        const options = { contract, serviceName, propagateTraceContext: false };
        const clients = [
          createServiceClient({
            ...options,
            resolveServiceUrl: () => `http://127.0.0.1:${server.addr.port}`,
          }),
          createInProcessServiceClient({ ...options, app: server.app }),
        ];
        for (const client of clients) {
          const result = await safe(client.ping());
          assert(!result.isSuccess && isDefinedError(result.error));
          assertEquals(result.error.code, code);
          assertEquals(result.error.status, denied ? 401 : 503);
          assertEquals(result.error.data, { reason: denied ? 'missing_token' : 'quota.error' });
        }
        assertEquals(attempts, denied ? 0 : 2);
      } finally {
        await server.stop();
      }
    } finally {
      resetInProcessRootSnapshotForTest();
    }
  });
}
