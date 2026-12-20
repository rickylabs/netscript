import { implement } from '@orpc/server';
import { baseContract } from '@netscript/contracts';
import { createService } from '@netscript/service';
import {
  createContractAuthorizer,
  createStaticCredentialAuthenticator,
} from '@netscript/service/auth';
import { z } from 'zod';

const contract = {
  remove: baseContract
    .route({ method: 'DELETE', path: '/members/{id}' })
    .meta({ access: { authentication: 'required', authorization: { roles: ['admin'] } } })
    .input(z.object({ id: z.string() }))
    .output(z.object({ removed: z.boolean() })),
};
const router = { remove: implement(contract).remove.handler(() => ({ removed: true })) };
const authenticator = createStaticCredentialAuthenticator({
  credentials: { 'test-viewer': { subject: 'ada', roles: ['viewer'] } },
});
const app = createService(router, { name: 'members' })
  .withRPC()
  .withAuthn({ authenticator })
  .withAuthz({ authorizer: createContractAuthorizer(contract) })
  .build();

const response = await app.fetch(
  new Request('http://members/api/rpc/remove', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-viewer' },
    body: JSON.stringify({ json: { id: '1' } }),
  }),
);
console.log(response.status, await response.text());
