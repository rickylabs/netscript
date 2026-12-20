import { replaceOnce, replaceSection } from '../edit-source.ts';

/** Send readers of the project guide to the guide of the starter. */
export const projectGuide = (source: string): string =>
  replaceOnce(
    source,
    'A NetScript application scaffolded with',
    'Run `deno task setup`, then `deno task aspire:start`. ' +
      'Read [the starter guide](starter/README.md).\n\n' +
      'A NetScript application scaffolded with',
  );

/** Name the files of the starter in the guide for agents, because the example pages are gone. */
export function agentGuide(
  source: string,
  files: readonly (readonly [path: string, purpose: string])[],
  extend: string,
): string {
  const listed = replaceSection(
    source,
    'inspect these local canonical examples:',
    '## Default architecture',
    `inspect these files:\n\n${
      files.map(([path, purpose]) => `- \`${path}\` - ${purpose}`).join('\n')
    }\n\n`,
  );
  return replaceSection(listed, '## Copy versus delete', 'Before finishing,', `${extend}\n\n`);
}
