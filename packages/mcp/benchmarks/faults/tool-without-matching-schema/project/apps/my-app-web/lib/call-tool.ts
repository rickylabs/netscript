import { createToolRegistry, defineAiTool } from '@netscript/ai/tools';
import { z } from 'zod';

const inviteMember = defineAiTool('invite_member')
  .describe('Invite a person to the team by email.')
  .parameters({ type: 'object', properties: { address: { type: 'string' } } })
  .input(z.object({ email: z.email() }))
  .server((input) => input);

// A model reads the parameters, so it sends `address`.
await createToolRegistry([inviteMember]).dispatch('invite_member', { address: 'ada@example.com' });
