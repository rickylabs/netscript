/** Reads the records of the CLI from its command definitions. */
import type { CliCommand, CliOption } from '../../../.llm/tools/docs/cli-command-tree.ts';
import type { CommandRecord, OptionRecord } from './types.ts';

/** Key of the page of a command: `netscript ui:add` is at `reference/cli/ui-add`. */
export function commandKey(words: readonly string[]): string {
  // A file name on Windows has no colon.
  return ['reference/cli', words.join('-').replaceAll(':', '-')].join('/').replace(/\/$/, '');
}

/** Every command below `root`, parents first. */
export function readCommands(root: CliCommand): readonly CommandRecord[] {
  const records: CommandRecord[] = [];
  const visit = (command: CliCommand, words: readonly string[]): void => {
    records.push(readCommand(command, words));
    for (const child of command.getCommands()) visit(child, [...words, child.getName()]);
  };
  for (const command of root.getCommands()) visit(command, [command.getName()]);
  return records;
}

function readCommand(command: CliCommand, words: readonly string[]): CommandRecord {
  const name = ['netscript', ...words].join(' ');
  return {
    command: name,
    key: commandKey(words),
    description: command.getDescription().trim(),
    usage: withoutTypes(`${name} ${command.getUsage()}`).trim(),
    arguments: command.getArguments().map((argument) => ({
      name: argument.name,
      type: argument.variadic ? `${argument.type}[]` : argument.type,
      required: !argument.optional,
      description: argument.description?.trim() ?? '',
    })),
    options: command.getOptions().map(readOption),
    examples: command.getExamples().map(({ name, description }) => ({ name, text: description })),
    aliases: command.getAliases(),
    commands: command.getCommands().map((child) => ({
      command: `${name} ${child.getName()}`,
      key: commandKey([...words, child.getName()]),
      description: child.getDescription().trim(),
    })),
  };
}

function readOption(option: CliOption): OptionRecord {
  // A function computes its value at run time, so the reference cannot name one.
  const value = typeof option.default === 'function' ? undefined : option.default;
  return {
    name: option.name,
    flags: withoutTypes(`${option.flags.join(', ')} ${option.typeDefinition ?? ''}`).trim(),
    type: option.args.map(({ type }) => type).join(' ') || 'boolean',
    required: option.required === true,
    ...(value === undefined ? {} : { default: JSON.stringify(value) }),
    description: option.description.trim(),
  };
}

/** Write `<port:number>` as `<port>`, as a reader types it. */
function withoutTypes(usage: string): string {
  return usage.replace(/([<[](?:\.{3})?[\w-]+):[\w[\]-]+?(?=[>\]])/g, '$1');
}
