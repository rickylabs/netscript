/** Where the values of a design come from, and which files of a project get them. */

export interface TokenSource {
  readonly name: string;
  readonly text: string;
  /** Nothing for the command that the theme of the reader decides. */
  readonly command?: string;
}

export const SOURCES: readonly TokenSource[] = [
  {
    name: 'Figma',
    text:
      'Your designers change the variables of our Figma library, and a plugin saves them as one ' +
      'file. The command puts that file into your project.',
    command: 'netscript ui:apply --preset theme.json',
  },
  {
    name: 'Builder',
    text:
      'This short code has everything you picked above. The theme builder reads it, and so does ' +
      'the command line.',
  },
  {
    name: 'Files',
    text:
      'Write your own values into tokens/semantic.tokens.json. They come last, so they win over ' +
      'every theme.',
    command: 'netscript tokens build',
  },
  {
    name: 'Registry',
    text:
      'Publish the theme and the components of your company once. Every project installs them ' +
      'under your own name.',
    command: "netscript ui:registry add @acme 'https://ui.acme.example/r/{name}.json'",
  },
];

/** The reader has just changed the theme, so the code of it comes first. */
export const FIRST_SOURCE = 1;

export const presetCommand = (code: string): string => `netscript ui:apply --preset ${code}`;

export interface TokenTarget {
  readonly name: string;
  readonly file: string;
}

export const TOKEN_TARGETS: readonly TokenTarget[] = [
  { name: 'Pages and components', file: 'assets/tokens.css' },
  { name: 'Charts', file: '@netscript/charts' },
  { name: 'A2UI views and MCP Apps', file: 'assets/mcp-ui-styles.json' },
  { name: 'Your coding agent', file: 'DESIGN.md' },
];
