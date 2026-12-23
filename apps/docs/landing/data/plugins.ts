/** What each plugin brings into an app. A test compares this with the manifests of the plugins. */

/** The places where a plugin can plug into an app. */
export const LAYERS = [
  'Pages',
  'SDK',
  'API',
  'Processes',
  'Streams',
  'Tables',
  'Settings',
  'Checks',
  'Your files',
] as const;

export type Layer = (typeof LAYERS)[number];

export interface Plugin {
  readonly label: string;
  /** Its name, when that is not the label of the choice. */
  readonly name?: string;
  readonly package: string;
  readonly command: string;
  readonly parts: Readonly<Partial<Record<Layer, readonly string[]>>>;
}

export const PLUGINS: readonly Plugin[] = [
  {
    label: 'Jobs',
    package: '@netscript/plugin-workers',
    command: 'netscript plugin install workers',
    parts: {
      API: ['workers-api'],
      Processes: ['workers-combined', 'workers-worker', 'workers-scheduler'],
      Streams: ['workers.jobs', 'workers.tasks', 'workers.workflows'],
      Tables: ['ns_workers'],
      Settings: ['workers'],
      Checks: ['workers-health', 'doctor'],
      'Your files': ['jobs/', 'tasks/'],
    },
  },
  {
    label: 'Sagas',
    package: '@netscript/plugin-sagas',
    command: 'netscript plugin install sagas',
    parts: {
      API: ['sagas-api'],
      Processes: ['sagas-runner'],
      Tables: ['ns_sagas'],
      Settings: ['sagas'],
      Checks: ['doctor'],
      'Your files': ['sagas/'],
    },
  },
  {
    label: 'Triggers',
    package: '@netscript/plugin-triggers',
    command: 'netscript plugin install triggers',
    parts: {
      API: ['triggers-api'],
      Processes: ['trigger-processor'],
      Tables: ['ns_triggers'],
      Settings: ['triggers'],
      Checks: ['triggers-health'],
      'Your files': ['triggers/'],
    },
  },
  {
    label: 'Streams',
    package: '@netscript/plugin-streams',
    command: 'netscript plugin install streams',
    parts: {
      API: ['streams'],
      Checks: ['streams-health'],
      'Your files': ['streams/'],
    },
  },
  {
    label: 'Auth',
    package: '@netscript/plugin-auth',
    command: 'netscript plugin install auth',
    parts: {
      SDK: ['bearer'],
      API: ['auth-api'],
      Tables: ['ns_auth'],
      Settings: ['auth'],
      Checks: ['auth-backend'],
      'Your files': ['auth/'],
    },
  },
  {
    label: 'Notifications',
    package: '@netscript/plugin-notifications',
    command: 'netscript plugin install notifications',
    parts: {
      Pages: ['notifications-inspector'],
      SDK: ['client'],
      API: ['notifications-api'],
      Processes: ['notifications-processor'],
      Streams: ['notifications.inbox'],
      Settings: ['notifications'],
      Checks: ['doctor'],
      'Your files': ['notifications/'],
    },
  },
  {
    label: 'AI',
    package: '@netscript/plugin-ai',
    command: 'netscript plugin install ai',
    parts: {
      Settings: ['ai'],
      'Your files': ['routes/chat.tsx', 'ai/tools/', 'ai/agents/', 'ai/models.ts'],
    },
  },
  {
    label: 'Yours',
    name: 'Billing',
    package: '@acme/plugin-billing',
    command: 'netscript plugin new billing',
    parts: {
      Pages: ['invoices'],
      SDK: ['client'],
      API: ['billing-api'],
      Processes: ['invoice-sender'],
      Streams: ['billing.invoices'],
      Tables: ['ns_billing'],
      Settings: ['billing'],
      Checks: ['doctor'],
      'Your files': ['billing/'],
    },
  },
];

/** What the lines of the definition of a plugin mean, by the names in the sample. */
export const DEFINITION: Readonly<Record<string, string>> = {
  pages: 'Pages and panels in the app',
  sdk: 'Its calls in the typed client',
  api: 'An API in its own process',
  worker: 'A worker for its jobs',
  stream: 'Live data for any page',
  tables: 'Its own PostgreSQL schema',
  settings: 'Settings you change while the app runs',
  checks: 'What plugin doctor checks for it',
  needs: 'The plugins it builds on',
};

/** The other plugin in the example, and names that a reader can try for its service. */
export const OTHER_PLUGIN = '@acme/plugin-invoices';
export const SERVICE_NAMES = ['billing-api', 'workers-api', 'invoice-api'] as const;

export interface NameCheck {
  readonly text: string;
  /** The error of the command line. */
  readonly error?: string;
}

/** The rule of `validatePluginComposition()`: one name has one owner in the whole app. */
export function checkServiceName(name: string): NameCheck {
  if (!name) return { text: 'A service needs a name.' };
  const owner = PLUGINS.find(({ parts }) => parts.API?.includes(name));
  if (!owner) return { text: 'The name is free. Both plugins start.' };
  return {
    text: 'NetScript stops before the first process starts, and names both plugins.',
    error: `Plugin "${OTHER_PLUGIN}" declares "services" identity "${name}" but plugin ` +
      `"${owner.package}" already owns it on the root-owned axis.`,
  };
}
