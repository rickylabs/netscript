// deno-fmt-ignore-file The line breaks of the region belong to the page.

// #region sample
import { safe } from '@netscript/sdk/client';
import { members } from './clients.ts';
import type { Session } from './session.ts';

export async function sendInvitation(email: string, context: Session) {
  const { error, isDefined } = await safe(members.invite({ email }, { context }));

  if (isDefined && error.code === 'ALREADY_MEMBER') {
    return `${error.data.name} is already a member.`;
  }
  if (error) throw error;
  return `Invitation sent to ${email}.`;
}
// #endregion
