import { dir } from './evidence.ts';
export const commands: Record<string, string[]> = {
  docs: ['task', 'docs:links'],
  dto: ['run', '--allow-all', dir + '/verify-dto-bundle.ts'],
  effect: ['test', '--allow-all', '--unstable-kv', dir + '/effect-parity_test.ts'],
  mssql: ['run', '--allow-all', dir + '/probe-mssql-rqb.ts', '--orm', '1.0.0'],
  upstreams: ['run', '--allow-all', dir + '/verify-upstreams.ts'],
  transactions: ['run', '--allow-all', dir + '/verify-transactions.ts'],
  graph: ['run', '--allow-all', dir + '/graph.ts'],
  studio: ['run', '--allow-all', dir + '/verify-studio-offline.ts'],
};
