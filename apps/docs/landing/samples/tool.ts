// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { type ChatModelProviderPort, createAgentLoop } from '@netscript/ai/agent';
import type { Message, ToolParameters } from '@netscript/ai/contracts';
import { createToolRegistry, defineAiTool } from '@netscript/ai/tools';
import { baseContract } from '@netscript/contracts';
import { createBearerSdkClientContribution } from '@netscript/plugin-auth-core/sdk';
import { createServiceClient } from '@netscript/sdk/client';
import { createOtelAiTelemetryPort } from '@netscript/telemetry/ai';
import { z } from 'zod';
import { type Session, sessionOf } from './session.ts';

declare const model: string;
declare const modelProvider: ChatModelProviderPort;
/** The JSON schema of the input, as the model reads it. */
declare function schemaParams(schema: z.ZodType): ToolParameters;

const Name = z.object({ name: z.string() });
const Invitation = z.object({ id: z.uuid(), email: z.email() });
const contract = {
  invite: baseContract
    .input(z.object({ email: z.email() }))
    .errors({ ALREADY_MEMBER: { status: 409, data: Name } })
    .output(Invitation),
};
const userSession = createBearerSdkClientContribution<Session>({
  context: { accessToken: 'required' },
  resolveCredential: ({ context }) => context.accessToken,
  responseCache: { mode: 'direct-only' },
});
const invitation = z.object({ email: z.email() });
const action = z.object({
  id: z.uuid(),
  toolName: z.string(),
  input: invitation,
  status: z.enum(['pending', 'approved', 'refused']),
});
const members = createServiceClient({
  contract,
  serviceName: 'members',
  contributions: [userSession],
});
const actions = createServiceClient({
  contract: {
    propose: baseContract
      .input(z.object({ toolName: z.string(), input: invitation }))
      .output(action),
    decide: baseContract
      .input(z.object({ actionId: z.string(), decision: z.enum(['approve', 'refuse']) }))
      .output(action),
  },
  serviceName: 'assistant',
  contributions: [userSession],
});

// #region sample
const Invite = z.object({ email: z.email() });

export function assistant(request: Request, messages: Message[]) {
  const context = sessionOf(request); //@session

  const inviteMember = defineAiTool('invite_member')
    .describe('Invite a person to the team by email.')
    .parameters(schemaParams(Invite)) //@model
    .input(Invite) //@schema
    .server((input) => //@wait
      actions.propose({ toolName: 'invite_member', input }, { context })); //@wait

  const tools = createToolRegistry([inviteMember]);
  const telemetry = createOtelAiTelemetryPort();
  return createAgentLoop({ modelProvider, tools, telemetry }) //@loop
    .run({ model, messages, tools: tools.list() }, { maxSteps: 8 });
}

// The Approve button calls this.
export async function approve(request: Request, actionId: string) {
  const context = sessionOf(request);
  const { input } = await actions.decide({ actionId, decision: 'approve' }, { context });
  return members.invite(input, { context }); //@call
}
// #endregion
