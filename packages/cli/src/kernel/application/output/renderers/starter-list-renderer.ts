import type { JsonObject } from '../../../domain/core-types.ts';
import type { Starter } from '../../../domain/scaffold/starters.ts';

/** JSON shape emitted by `netscript init --list-starters --json`. */
export interface StarterListJsonOutput extends JsonObject {
  readonly command: 'init';
  readonly starters: readonly JsonObject[];
}

/** Render the starters as a machine-readable JSON object. */
export function renderStarterListJson(starters: readonly Starter[]): StarterListJsonOutput {
  return {
    command: 'init',
    starters: starters.map(({ id, aliases, name, description, databases }) => ({
      id,
      aliases: [...aliases],
      name,
      description,
      databases: [...databases],
    })),
  };
}

/** Render the starters as terminal lines. */
export function renderStarterList(starters: readonly Starter[]): readonly string[] {
  return [
    'Starters for netscript init <name> --from <starter>:',
    ...starters.flatMap(({ id, name, description, databases }) => [
      '',
      `  ${id}`,
      `    ${name}: ${description}`,
      `    Databases: ${databases.join(', ')} (default: ${databases[0]})`,
    ]),
  ];
}
