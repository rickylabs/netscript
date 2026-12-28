/** The client: where a service runs, and what that changes for its caller. */

export interface Transport {
  readonly value: 'in' | 'out';
  readonly label: string;
  readonly call: string;
  readonly processes: string;
}

export const TRANSPORTS: readonly Transport[] = [
  {
    value: 'in',
    label: 'In process',
    call: 'A function call. The request never leaves the process.',
    processes: 'One. The web app and the service start and stop together.',
  },
  {
    value: 'out',
    label: 'HTTP',
    call: 'An HTTP request, POST /api/rpc/v1/members/invite, in the same trace.',
    processes: 'Two. You deploy and scale the service by itself.',
  },
];
