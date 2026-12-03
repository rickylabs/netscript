import { componentContracts } from '../contracts.ts';

const components = componentContracts.components.map((component) => JSON.stringify(component));
await Deno.writeTextFile(
  new URL('../contracts.json', import.meta.url),
  [
    '{',
    `  "schemaVersion": ${componentContracts.schemaVersion},`,
    '  "components": [',
    components.map((component) => `    ${component}`).join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n'),
);
