/** The targets of `netscript deploy`, and how each of them runs the processes. */

/** The processes of the example, in the order of the figure. */
export const PROCESSES = ['Web app', 'Service', 'Job service', 'Worker'] as const;

/** Who runs which processes: a name, and the first and the last process on that machine. */
export type Machine = readonly [name: string, first: number, last: number];

export interface Target {
  readonly name: string;
  readonly text: string;
  /** What stands between `netscript deploy` and the verb. */
  readonly group?: string;
  readonly verbs: readonly string[];
  /** The verb that starts it. */
  readonly start: string;
  readonly machines: readonly Machine[];
}

const CLUSTER = ['plan', 'up', 'down'];
const HOST = [...CLUSTER, 'status', 'logs'];

const together = (name: string): Machine[] => [[name, 0, 3]];
const apart = (name: string): Machine[] => PROCESSES.map((_, index) => [name, index, index]);

export const TARGETS: readonly Target[] = [
  {
    name: 'Linux server',
    text: 'Each process is one binary, and systemd runs it.',
    verbs: ['build', 'install', 'uninstall'],
    start: 'install',
    machines: together('One Linux server'),
  },
  {
    name: 'Windows server',
    text: 'Each process is one binary, and it runs as a Windows service.',
    verbs: ['build', 'install', 'uninstall', 'start', 'stop', 'status', 'logs'],
    start: 'install',
    machines: together('One Windows server'),
  },
  {
    name: 'Docker',
    text: 'Each process is a container, built and started from your project.',
    group: 'docker',
    verbs: HOST,
    start: 'up',
    machines: together('One Docker host'),
  },
  {
    name: 'Docker Compose',
    text: 'All containers of the project run on one host.',
    group: 'compose',
    verbs: HOST,
    start: 'up',
    machines: together('One Docker host'),
  },
  {
    name: 'Kubernetes',
    text:
      'Aspire writes the manifests. Each process is its own workload, so you scale the worker without the web app.',
    group: 'kubernetes',
    verbs: CLUSTER,
    start: 'up',
    machines: apart('workload'),
  },
  {
    name: 'Deno Deploy',
    text:
      'The web app and the services run at the edge. The worker stays on a server that runs all the time.',
    group: 'deno-deploy',
    verbs: HOST,
    start: 'up',
    machines: [['at the edge', 0, 0], ['at the edge', 1, 1], ['your server', 2, 3]],
  },
  {
    name: 'Google Cloud Run',
    text: 'NetScript builds the Docker image, pushes it and starts it as a Cloud Run service.',
    group: 'cloud-run',
    verbs: CLUSTER,
    start: 'up',
    machines: apart('in your image'),
  },
  {
    name: 'Azure App Service',
    text: 'Each process is a web app in your Azure plan.',
    group: 'azure-app-service',
    verbs: CLUSTER,
    start: 'up',
    machines: apart('app'),
  },
  {
    name: 'Azure Container Apps',
    text: 'Each process is a container app, and Azure scales each of them by itself.',
    group: 'azure-aca',
    verbs: CLUSTER,
    start: 'up',
    machines: apart('container'),
  },
  {
    name: 'Azure Kubernetes Service',
    text: 'The same workloads as on any other cluster, in your Azure subscription.',
    group: 'azure-aks',
    verbs: CLUSTER,
    start: 'up',
    machines: apart('workload'),
  },
];

/** Kubernetes shows each process on its own. */
export const FIRST_TARGET = 4;

export function commandOf({ group, start }: Target, verb?: string): string {
  return ['netscript deploy', group, verb ?? start].filter(Boolean).join(' ');
}

export function describeMachines({ machines }: Target): string {
  const names = machines.map(([name]) => name).join(', ');
  return `${PROCESSES.join(', ')}: ${names}. They share PostgreSQL and Redis.`;
}

export const DEPLOY_NOTES = [
  [
    'Deno, Node.js or Bun',
    'The web app and the services inside it run on all three, without a change in your code.',
  ],
  [
    'Desktop',
    'netscript deploy desktop packs the same pages into an app that people install, and signs its updates.',
  ],
  [
    'Own permissions',
    'On Deno, each process can use only the network, the files and the variables that you grant.',
  ],
  [
    'Shutdown in order',
    'createRuntimeHost() stops the requests first, then workers, queues and database connections.',
  ],
] as const;
