import { assert, assertEquals } from '@std/assert';
import { implement, ORPCError } from '@orpc/server';
import { baseContract } from '@netscript/contracts';
import { createService } from '@netscript/service';
import { ReadCacheUnavailable } from '@netscript/kv/singleflight';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { z } from 'zod';
import { createServiceClient, isDefinedError, safe } from '../../src/client/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
} from '../../src/in-process/mod.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/root-snapshot.ts';

const contract = {
  ping: baseContract.route({ method: 'POST', path: '/ping' })
    .meta({ access: { authentication: 'none' } }).output(z.string()),
};
const api = implement(contract);
const serviceName = 'cache';
const rpcPath = buildServiceRpcPath({ routerName: serviceName });

Deno.test('read cache outage is a declared SDK error over HTTP and in process', async () => {
  captureInProcessRootSnapshot();
  try {
    const server = await createService(
      api.router({
        ping: api.ping.handler(() => {
          throw new ReadCacheUnavailable('storage');
        }),
      }),
      { name: serviceName },
    ).withRPC({ rpcPath }).serve({
      hostname: '127.0.0.1',
      port: 0,
      handleSignals: false,
    });
    try {
      const options = { contract, serviceName, propagateTraceContext: false };
      const clients = [
        createServiceClient({
          ...options,
          resolveServiceUrl: () => `http://127.0.0.1:${server.addr.port}`,
        }),
        createInProcessServiceClient({ ...options, app: server.app }),
      ];
      const results = [];
      for (const client of clients) {
        const result = await safe(client.ping());
        assert(!result.isSuccess && result.error instanceof ORPCError);
        results.push([
          result.error.code,
          result.error.status,
          isDefinedError(result.error),
          result.error.data,
        ]);
      }
      assertEquals(results, Array(2).fill(['SERVICE_UNAVAILABLE', 503, true, {}]));
    } finally {
      await server.stop();
    }
  } finally {
    resetInProcessRootSnapshotForTest();
  }
});
