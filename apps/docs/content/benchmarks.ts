import receipts from './benchmark-data.json' with { type: 'json' };
export { receipts };
/** The files of the runs behind the order API. */
export const RUN_RECEIPTS =
  'https://github.com/rickylabs/laravel-framework-benchmarking-2026/tree/main/results/2026-12-netscript-010-spike';
export const sections: { title: string; note: string; id: string }[] = [
  {
    'title': 'Head to head',
    'note': 'Select a stack in any chart to compare it across the page.',
    'id': 'head-to-head',
  },
  {
    'title': 'Latency',
    'note':
      'The strong part of each bar covers the fastest half of the requests. The tall mark is p99.',
    'id': 'latency',
  },
  {
    'title': 'Start and warm-up',
    'note': 'The restart test measures throughput in 15-second intervals on 2 vCPU.',
    'id': 'start-and-warm-up',
  },
  {
    'title': 'Memory and CPU',
    'note': 'Compare requests per second against memory, CPU time, latency or image size.',
    'id': 'memory-and-cpu',
  },
  {
    'title': 'Operations and cache',
    'note':
      'Reads make up 75% of the load. In the full application a write runs a transaction and adds an event to the outbox.',
    'id': 'operations-and-cache',
  },
  {
    'title': 'Scaling',
    'note':
      '1 and 2 vCPU use one and two physical cores. 4 vCPU adds the second hardware thread of both.',
    'id': 'scaling',
  },
  {
    'title': 'Runtimes',
    'note': 'The same Fresh app runs on Bun, Node.js and Deno without code changes.',
    'id': 'runtimes',
  },
  {
    'title': 'Built-in features',
    'note':
      'The framework team maintains built-in features. A third party supplies a package. The application implements custom code.',
    'id': 'built-in-features',
  },
];
