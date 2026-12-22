import { resolve } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import { formatError } from '../../kernel/domain/errors.ts';
import { CliExitError, RemoteError } from '../../kernel/domain/errors/cli-exit-error.ts';
import {
  DB_CLI_EXIT_CODES,
  DbCliExitError,
} from '../../kernel/domain/errors/db-cli-exit-codes.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../kernel/application/registries/template-registry.ts';
import { outputError, outputText } from '../../kernel/presentation/output/default-output.ts';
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
    const jsonRequested = runtime.args.includes('--json');
    if (error instanceof DbCliExitError && error.silent) {
      throw error;
    }
    const exitError = error instanceof CliExitError
      ? error
      : error instanceof DbError
      ? new DbCliExitError(DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR, error.message, {
        cause: error,
        context: { code: error.code },
        silent: jsonRequested,
      })
      : new RemoteError(1, formatError(error), { cause: error });

    if (jsonRequested && (runtime.args[0] === 'db' || runtime.args[0] === 'plugin')) {
      outputText(
        JSON.stringify({
          ok: false,
          kind: error instanceof DbError ? 'db_error' : 'usage_error',
          ...(error instanceof DbError ? { code: error.code } : {}),
          exitCode: exitError.exitCode,
          message: exitError.message,
        }),
      );
      throw new DbCliExitError(
        exitError.exitCode as 0 | 1 | 2 | 3 | 4,
        exitError.message,
        { cause: exitError, silent: true },
      );
    }

    runtime.error(`Error: ${exitError.message}`);
    for (const [key, value] of Object.entries(exitError.context ?? {})) {
      runtime.error(`  ${key}: ${value}`);
    }
    throw exitError;
  }
}

/**
 * Execute the full public CLI from `bin/netscript.ts` with static `@std/path` resolution
 * (ensuring JSR rewrites bare imports cleanly at publish time) and return the process exit code.
 */
export async function executePublicCliBinary(
  args: readonly string[],
  cwd: () => string,
): Promise<number> {
  try {
    await runPublicCli({
      args,
      cwd,
      resolvePath: (path) => resolve(cwd(), path ?? '.'),
      error: outputError,
    });
    return 0;
  } catch (error) {
    if (error instanceof DbCliExitError) {
      return error.exitCode;
    }
    if (error instanceof CliExitError) {
      return error.exitCode;
    }
    outputError(`Error: ${formatError(error)}`);
    return 1;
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
