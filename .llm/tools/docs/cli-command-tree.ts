/** Loads the command definitions of the public CLI without running a command. */
import { resolve } from 'jsr:@std/path@^1';

/** What the tools read from a command definition. */
export interface CliCommand {
  getName(): string;
  getDescription(): string;
  getUsage(): string;
  getAliases(): readonly string[];
  getArguments(): readonly CliArgument[];
  getOptions(): readonly CliOption[];
  getExamples(): readonly { readonly name: string; readonly description: string }[];
  getCommands(): readonly CliCommand[];
}

export interface CliArgument {
  readonly name: string;
  readonly type: string;
  readonly optional?: boolean;
  readonly variadic?: boolean;
  readonly description?: string;
}

export interface CliOption {
  readonly name: string;
  readonly description: string;
  readonly flags: readonly string[];
  readonly typeDefinition?: string;
  readonly default?: unknown;
  readonly required?: boolean;
  readonly args: readonly { readonly type: string }[];
}

interface CommandTreeModule {
  readonly createPublicCommandRegistry: () => {
    readonly program: (input: Record<string, unknown>) => CliCommand;
  };
}

interface DependenciesModule {
  readonly createPublicCommandDependencies: (host: unknown) => unknown;
}

const FEATURES = '../../../packages/cli/src/public/features/root/';

/**
 * Load the root command of `netscript`, without the hidden commands.
 *
 * The modules are imported by a computed address, so that a type check of a tool does not include
 * the whole CLI. The process needs the workspace configuration for the imports of the CLI.
 */
export async function loadPublicCommandTree(): Promise<CliCommand> {
  const load = (file: string) => import(new URL(FEATURES + file, import.meta.url).href);
  const [tree, dependencies] = await Promise.all([
    load('public-command-tree.ts') as Promise<CommandTreeModule>,
    load('public-command-dependencies.ts') as Promise<DependenciesModule>,
  ]);
  const host = {
    cwd: () => Deno.cwd(),
    resolvePath: (path?: string) => resolve(Deno.cwd(), path ?? '.'),
  };
  return tree.createPublicCommandRegistry().program({
    name: 'netscript',
    version: 'docs',
    description: 'NetScript commands',
    context: { host, dependencies: dependencies.createPublicCommandDependencies(host) },
  });
}
