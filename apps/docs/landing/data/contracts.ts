/** Requests to one procedure, and what the contract makes of them. The answers are recordings. */

export interface Request {
  /** The name of the line in the code that decides. */
  readonly line: string;
  readonly label: string;
  /** How many steps the request passes. It stops at the next one. */
  readonly passes: number;
  readonly status: number;
  readonly code: string;
  readonly text: string;
  readonly input: string;
  readonly answer: string;
}

export const STEPS = ['Route', 'Access rule', 'Input', 'Handler', 'Output'] as const;

const INPUT = '{ email: "jonas@example.com" }';

export const REQUESTS: readonly Request[] = [
  {
    line: 'a401',
    label: 'No session',
    passes: 1,
    status: 401,
    code: 'UNAUTHORIZED',
    text: 'The contract requires a session. Your handler never runs.',
    input: INPUT,
    answer: '{ error: "UNAUTHORIZED", message: "missing-credential" }',
  },
  {
    line: 'a403',
    label: 'No role',
    passes: 1,
    status: 403,
    code: 'FORBIDDEN',
    text:
      'The user has a session, but not the role the contract asks for. Your handler never runs.',
    input: INPUT,
    answer: '{ error: "FORBIDDEN", message: "authz.missing-role:admin" }',
  },
  {
    line: 'a400',
    label: 'Bad input',
    passes: 2,
    status: 400,
    code: 'BAD_REQUEST',
    text: 'The input does not match the schema. The response names the field.',
    input: '{ email: "jonas" }',
    answer: '{ code: "BAD_REQUEST", data: { issues: [{ path: ["email"], message: "Invalid email ' +
      'address" }] } }',
  },
  {
    line: 'a409',
    label: 'Declared error',
    passes: 3,
    status: 409,
    code: 'ALREADY_MEMBER',
    text:
      'Your handler throws an error that the contract declares. The client gets it typed, data ' +
      'included.',
    input: '{ email: "maya@acme.example" }',
    answer: '{ code: "ALREADY_MEMBER", data: { name: "Maya Rossi" } }',
  },
  {
    line: 'a200',
    label: 'Valid',
    passes: 5,
    status: 200,
    code: 'OK',
    text: 'Your handler ran, and its output matches the schema.',
    input: INPUT,
    answer: '{ id: "c5a6ab52-ae06-4e5b-a652-2480f29d3225", email: "jonas@example.com" }',
  },
];

/** The request that the page shows first. */
export const FIRST_REQUEST = 1;
