import { type ChatModelProviderPort, createAgentLoop } from '@netscript/ai/agent';
import type { Message } from '@netscript/ai/contracts';
import { createToolRegistry, defineAiTool } from '@netscript/ai/tools';
import { z } from 'zod';
import { membersClient } from './members-client.ts';

export function assistant(
  request: Request,
  modelProvider: ChatModelProviderPort,
  messages: Message[],
) {
  const inviteMember = defineAiTool('invite_member')
    .describe('Invite a person to the team by email.')
    .parameters({ type: 'object', properties: { email: { type: 'string' } } })
    .input(z.object({ email: z.email() }))
    .server(async (input) => {
      const { client, context } = await membersClient(request);
      return client.invite(input, { context });
    });
  const tools = createToolRegistry([inviteMember]);
  const agent = createAgentLoop({ modelProvider, tools, defaultMaxSteps: 4 });
  return agent.run({ model: 'anthropic:claude-sonnet-5-5', messages, tools: tools.list() });
}
