import { findMember } from '@app/lib/find-member.ts';
import { define } from '@app/utils.ts';

export const handler = define.handlers({
  GET: async (ctx) => {
    const member = await findMember(ctx.params.id);
    return { data: { member }, status: member ? 200 : 404 };
  },
});

export default define.page<typeof handler>(({ data }) => (
  <main>
    <h1>{data.member?.name ?? 'Member not found'}</h1>
    {data.member && <p>{data.member.email}</p>}
  </main>
));
