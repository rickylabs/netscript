/** Exercise the installed legacy Prisma fragment path independently of database compiler settings. */
import { basename } from '@std/path';
import { sagasPlugin } from '../../../../plugins/sagas/mod.ts';

function stripAdoptedModel(schemaSource: string, modelName: string): string {
  const pattern = new RegExp(`model\\s+${modelName}\\s*\\{[\\s\\S]*?\\n\\}\\s*`, 'm');
  return schemaSource.replace(pattern, '');
}

const declarations = [
  ...(sagasPlugin.contributions.databaseSchemas ?? []),
  ...(sagasPlugin.contributions.migrations ?? []),
];
const fixture = await Deno.readTextFile(
  new URL('../../../database/tests/fixtures/command-store/schema.prisma', import.meta.url),
);
const copiedModel = Deno.args[1] === 'adopt'
  ? fixture.slice(fixture.indexOf('model NetScriptCommandOutbox {'))
  : '';

const installed = await Promise.all(declarations.map(async ({ path }) => {
  const raw = await Deno.readTextFile(
    new URL('../../../../plugins/sagas/' + path, import.meta.url),
  );
  const content = copiedModel && path.endsWith('.prisma')
    ? stripAdoptedModel(raw, 'NetScriptCommandOutbox')
    : raw;
  return {
    name: basename(path),
    content,
  };
}));

await Deno.writeTextFile(Deno.args[0], JSON.stringify({ copiedModel, installed }));
