import { createORPCErrorConstructorMap } from '@orpc/contract';
import {
  commandBaseContract,
  type CommandErrorConstructors,
  throwCommandContractError,
} from '@netscript/contracts/commands';
import type { Principal } from '@netscript/service';

export const policy: { mapConflict: typeof throwCommandContractError } = {
  mapConflict: throwCommandContractError,
};
export const errors: CommandErrorConstructors = createORPCErrorConstructorMap(
  commandBaseContract['~orpc'].errorMap,
);
export const principal: Principal = {
  subject: 'subject',
  scheme: 'custom',
  roles: ['editor'],
  scopes: [],
  claims: { tenant: 'alpha' },
};
export const context: { principal: Principal; requestId: string; idempotencyKey: string } = {
  principal,
  requestId: 'local-id',
  idempotencyKey: '1234567890abcdef',
};
export const invocation: {
  context: typeof context;
  errors: typeof errors;
  input: { value: string };
} = { context, errors, input: { value: 'test' } };
