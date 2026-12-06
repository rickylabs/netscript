import { formatError } from '../../kernel/domain/errors.ts';
import { CliExitError, RemoteError } from '../../kernel/domain/errors/cli-exit-error.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../kernel/application/registries/template-registry.ts';
import { createPublicCli, type PublicCliCommand, type PublicCliHost } from './create-public-cli.ts';

let cachedDefaultReservedPluginSubcommands: ReadonlySet<string> | undefined;

/** Runtime hooks supplied by the public CLI binary. */
export interface PublicCliRuntime extends PublicCliHost {
  /** Raw CLI arguments. */
  readonly args: readonly string[];

  /** Write an error line. */
  readonly error: (message: string) => void;
}

/** Run the public CLI with consistent error formatting. */
export async function runPublicCli(runtime: PublicCliRuntime): Promise<void> {
  try {
    // Hydrate the template registry once per CLI process before dispatching to
    // any command. Sync template reads (`readTemplateAssetSync`) require this and
    // would otherwise throw for commands/adapters that do not self-hydrate.
    await DEFAULT_TEMPLATE_REGISTRY.hydrate();
    const cli = createPublicCli(runtime);
    await cli.parse(
      normalizePluginItemArgs([...runtime.args], collectReservedPluginSubcommands(cli)),
    );
  } catch (error) {
    const exitError = error instanceof CliExitError
      ? error
      : new RemoteError(1, formatError(error), { cause: error });
    runtime.error(`Error: ${exitError.message}`);
    for (const [key, value] of Object.entries(exitError.context ?? {})) {
      runtime.error(`  ${key}: ${value}`);
    }
    throw exitError;
  }
}

/**
 * Derive built-in `plugin` subcommand names directly from the Cliffy command tree so newly added
 * built-in verbs never collide with the `plugin <name> add <item>` shorthand.
 */
export function collectReservedPluginSubcommands(cli: PublicCliCommand): ReadonlySet<string> {
  const pluginCommand = cli.getCommand?.('plugin');
  if (!pluginCommand) return new Set();
  const names = new Set<string>();
  for (const subcommand of pluginCommand.getCommands(true)) {
    names.add(subcommand.getName());
    for (const alias of subcommand.getAliases()) {
      names.add(alias);
    }
  }
  return names;
}

function defaultReservedPluginSubcommands(): ReadonlySet<string> {
  if (!cachedDefaultReservedPluginSubcommands) {
    cachedDefaultReservedPluginSubcommands = collectReservedPluginSubcommands(
      createPublicCli({
        cwd: () => '.',
        resolvePath: (path) => path ?? '.',
      }),
    );
  }
  return cachedDefaultReservedPluginSubcommands;
}

/** Normalize `plugin <name> add <item>` for the static command tree without intercepting built-in verbs. */
export function normalizePluginItemArgs(
  args: string[],
  reservedSubcommands: ReadonlySet<string> = defaultReservedPluginSubcommands(),
): string[] {
  return args[0] === 'plugin' &&
      args.length >= 4 &&
      args[2] === 'add' &&
      !reservedSubcommands.has(args[1])
    ? ['plugin', 'item-add', args[1], args[3], ...args.slice(4)]
    : args;
}
