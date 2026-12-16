const commands = import.meta.resolve('@netscript/database/commands');
const postgres = import.meta.resolve('@netscript/database/commands/postgres');
const modules = new Map([
  ['../../../commands.ts', commands],
  ['../../../commands-postgres.ts', postgres],
  ['@netscript/database/commands', commands],
  ['@netscript/database/commands/postgres', postgres],
  [
    '@netscript/database/commands/prisma',
    import.meta.resolve('@netscript/database/commands/prisma'),
  ],
]);

// Relocate the fixture's static imports without rewriting package names in error assertions.
export function resolveCommandFixtureImports(source: string): string {
  return source.replace(
    /^(import .+ from )'([^'\r\n]+)';$/gm,
    (line, clause: string, specifier: string) => {
      const url = modules.get(specifier);
      return url ? clause + JSON.stringify(url) + ';' : line;
    },
  );
}
