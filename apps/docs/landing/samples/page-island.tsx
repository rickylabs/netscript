// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { baseContract } from '@netscript/contracts';
import { useMutation, useQuery } from '@netscript/fresh/query';
import { createServiceClient } from '@netscript/sdk/client';
import { createQueryFactories } from '@netscript/sdk/query';
import type { JSX } from 'preact';
import { z } from 'zod';

const path = z.object({ workspace: z.string() });
const invitation = z.object({ email: z.email(), sentAt: z.string() });
const inviteList = z.object({ workspace: z.string(), items: z.array(invitation) });
type InviteList = z.infer<typeof inviteList>;
const contracts = {
  invites: { list: baseContract.input(path).output(inviteList) },
  members: { invite: baseContract.input(path.extend({ email: z.email() })).output(invitation) },
};
const api = createQueryFactories({
  invites: {
    contract: contracts.invites,
    client: createServiceClient({ contract: contracts.invites, serviceName: 'invites' }),
  },
  members: {
    contract: contracts.members,
    client: createServiceClient({ contract: contracts.members, serviceName: 'members' }),
  },
});
declare function InviteBox(
  props: InviteList & { send: (input: { workspace: string; email: string }) => void },
): JSX.Element;

// #region sample
export function Invites(props: InviteList) {
  const { workspace } = props;
  const { data } = useQuery({
    ...api.invites.list.queryOptions({ workspace }),
    initialData: props,
  });
  const { mutate } = useMutation(
    api.members.invite.mutationOptions(),
  );
  return <InviteBox {...(data ?? props)} send={mutate} />;
}
// #endregion
