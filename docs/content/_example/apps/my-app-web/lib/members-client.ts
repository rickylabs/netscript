import { MembersContractV1 } from '@my-app/contracts';
import { scaffoldServiceClient } from './scaffold-service-context.ts';

/** The members service as the signed-in user, in this process or over HTTP. */
export const membersClient = (request: Request) =>
  scaffoldServiceClient(MembersContractV1, 'members', 'members', request);
