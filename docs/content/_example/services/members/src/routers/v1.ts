/** Thin members contract bindings for v1. */
import { notFound } from '@netscript/contracts';
import type { ServiceHandlerContext } from '@netscript/service';
import { v1 } from '@my-app/contracts';
import type { MembersApplication } from '../application/member.ts';
import { getById } from './get-member.ts';
import { invite } from './invite.ts';

/** Only verified identity claims may name an event actor. */
function actor(context: ServiceHandlerContext) {
  const principal = context.principal;
  if (!principal) return { name: 'Anonymous', kind: 'anonymous' as const };
  return {
    name: typeof principal.claims.name === 'string' && principal.claims.name.trim()
      ? principal.claims.name
      : principal.subject,
    kind: 'authenticated' as const,
  };
}

export function createMembersV1(application: MembersApplication) {
  return {
    session: v1.members.$context<ServiceHandlerContext>().session
      .handler(({ context }) => ({ authenticated: Boolean(context.principal) })),
    invite,
    list: v1.members.list.handler(({ input }) => application.list(input)),
    getById,
    create: v1.members.$context<ServiceHandlerContext>().create.handler(({ input, context }) =>
      application.create(input, actor(context))
    ),
    update: v1.members.$context<ServiceHandlerContext>().update.handler(
      async ({ input, errors, context }) => {
        const record = await application.update(input.id, input.data, actor(context));
        if (!record) {
          notFound({ errors, resourceId: input.id, message: `Member ${input.id} not found` });
        }
        return record;
      },
    ),
    delete: v1.members.delete.handler(async ({ input, errors }) => {
      const record = await application.delete(input.id);
      if (!record) {
        notFound({ errors, resourceId: input.id, message: `Member ${input.id} not found` });
      }
      return record;
    }),
  };
}
