import { createServiceClient, safe } from '@netscript/sdk/client';
import { MembersContractV1 } from '@my-app/contracts';

const members = createServiceClient({
  contract: MembersContractV1,
  serviceName: 'members',
});

export async function findMember(id: string) {
  const result = await safe(members.getById({ id }));
  if (result.isSuccess) return result.data;

  if (result.isDefined && result.error.code === 'NOT_FOUND') {
    return null;
  }
  throw result.error;
}
