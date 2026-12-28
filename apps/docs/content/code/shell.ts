/**
 * Which words of a command name what to do, as `plugin install` in `netscript plugin install ai`.
 * No grammar and no import, so the browser can use it too.
 */

/** For each program, the subcommands that have subcommands of their own. */
const GROUPS: Readonly<Record<string, readonly string[]>> = {
  aspire: [],
  az: ['acr', 'aks', 'containerapp', 'containerapp env', 'group', 'webapp'],
  azd: ['env'],
  deno: [],
  docker: ['compose', 'image', 'network', 'volume'],
  dotnet: ['nuget', 'tool'],
  gh: ['issue', 'pr', 'release', 'repo', 'run', 'workflow'],
  git: ['remote', 'stash', 'worktree'],
  kubectl: ['config', 'rollout'],
  netscript: [
    'agent',
    'agent drift',
    'config',
    'config override',
    'config runtime',
    'contract',
    'contract version',
    'db',
    'deploy',
    'deploy azure-aca',
    'deploy azure-aks',
    'deploy azure-app-service',
    'deploy cloud-run',
    'deploy compose',
    'deploy deno-deploy',
    'deploy desktop',
    'deploy desktop release',
    'deploy docker',
    'deploy kubernetes',
    'generate',
    'marketplace',
    'plugin',
    'plugin ai',
    'plugin ai mcp',
    'plugin auth',
    'plugin auth backend',
    'plugin auth provider',
    'plugin auth secret',
    'plugin auth session',
    'plugin db',
    'plugin resource',
    'service',
    'service ref',
    'tokens',
    'ui:migrate',
    'ui:preset',
    'ui:registry',
  ],
  npm: [],
  pnpm: [],
};
const NAME = /^[a-z][a-z-]*(?::[a-z]+)?$/;

export interface CommandWords {
  /** The program that the next words belong to. */
  start(program: string): void;
  /** The colour of the next word that is not an option. */
  next(word: string): 'keyword' | 'string' | '';
  /** After an option each word is a value. */
  end(): void;
}

export function commandWords(): CommandWords {
  let groups: readonly string[] | undefined;
  /** The subcommands so far. */
  let path = '';
  const start = (program: string): void => {
    groups = GROUPS[program.replace(/^.*\//, '')];
    path = '';
  };
  const end = (): void => {
    groups = undefined;
  };
  return {
    start,
    end,
    next(word) {
      if (groups && NAME.test(word) && (!path || groups.includes(path))) {
        path += (path && ' ') + word;
        return 'keyword';
      }
      end();
      if (!/^(?:https?:\/\/|jsr:|npm:)/.test(word)) return '';
      // The CLI runs from its address too: `deno run jsr:@netscript/cli init`.
      if (/^jsr:@netscript\/cli\b/.test(word)) start('netscript');
      return 'string';
    },
  };
}
