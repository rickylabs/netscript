/**
 * The address of a link, when it is relative or has a protocol that cannot run a script. A row with
 * another address shows its name as text.
 */
export function safeHref(href: string | undefined): string | undefined {
  // Browsers ignore control characters and spaces around and in a protocol.
  // deno-lint-ignore no-control-regex
  const [, protocol] = /^([^/?#]*?):/.exec(href?.replace(/[\0- ]/g, '') ?? '') ?? [];
  return protocol === undefined || /^(https?|mailto|tel)$/i.test(protocol) ? href : undefined;
}
