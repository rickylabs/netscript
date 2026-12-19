import type { Problems } from './problems.ts';

/** The values of the version tokens, by the name between the braces. */
export interface VersionTokens {
  /** The version that this copy of the docs describes. */
  readonly version: string;
  readonly 'version.stable': string;
  readonly 'version.deno': string;
  readonly 'version.aspire': string;
}

// Also matches a version token with spaces, which would otherwise reach the page as text. Other
// braces with spaces, such as `style={{ color }}` in a code sample, are not tokens.
const TOKEN = /\{\{(\s*version[\w.-]*\s*|[\w.-]+)\}\}/g;

/** Replace the tokens in the text, the code blocks and the front matter of one file. */
export function replaceTokens(
  source: string,
  tokens: VersionTokens,
  file: string,
  problems: Problems,
): string {
  return source.split('\n').map((text, index) =>
    text.replace(TOKEN, (match, name: string) => {
      if (Object.hasOwn(tokens, name)) return tokens[name as keyof VersionTokens];
      const known = Object.keys(tokens).map((token) => `{{${token}}}`).join(', ');
      // A name that starts with "version" is a token with or without spaces.
      const sample = name.trim().startsWith('version')
        ? ''
        : ` In a code sample, write {{ ${name} }} with spaces.`;
      problems.add(
        file,
        index + 1,
        `The token ${match} is unknown. Use one of ${known}.${sample}`,
      );
      return match;
    })
  ).join('\n');
}

/** Read the versions of the required tools, which `.github/toolchain.env` has for the whole repository. */
export function readToolVersions(
  toolchain: string,
): Pick<VersionTokens, 'version.deno' | 'version.aspire'> {
  const value = (name: string): string => {
    const found = new RegExp(`^${name}=v?(\\S+)$`, 'm').exec(toolchain)?.[1];
    if (!found) {
      throw new Error(`.github/toolchain.env has no ${name}. Add a line "${name}=<version>".`);
    }
    return found;
  };
  return {
    'version.deno': value('NETSCRIPT_DENO_VERSION'),
    'version.aspire': value('NETSCRIPT_ASPIRE_CLI_VERSION'),
  };
}
