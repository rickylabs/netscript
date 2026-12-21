import { dir } from './evidence.ts';
export const commands: Record<string, string[]> = {
  docs: ['task', 'docs:links'],
  dto: ['run', '--allow-all', dir + '/verify-dto-bundle.ts'],
  effect: ['test', '--allow-all', '--unstable-kv', dir + '/effect-parity_test.ts'],
  mssql: ['run', '--allow-all', dir + '/probe-mssql-rqb.ts', '--orm', '1.0.0'],
  upstreams: ['run', '--allow-all', dir + '/verify-upstreams.ts'],
  transactions: ['run', '--allow-all', dir + '/verify-transactions.ts'],
  scoped: ['run', '--frozen', '--allow-all', dir + '/verify-scoped.ts'],
  graph: ['run', '--allow-all', dir + '/graph.ts'],
  studio: ['run', '--allow-all', dir + '/verify-studio-offline.ts'],
};

export const transactionCommands: string[] = ['effect', 'transactions', 'scoped'];
export const deferredCommands: string[] = Object.keys(commands).filter((id) =>
  !transactionCommands.includes(id)
);
export const sealedSources: string[] = [
  'executor/builders.ts',
  'executor/log.ts',
  'executor/validate.ts',
  'lifetime/witness.ts',
  'lifetime/fault.ts',
  'lifetime/driver.ts',
  'lifetime/scope.ts',
];
