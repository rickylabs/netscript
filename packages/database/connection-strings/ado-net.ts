import {
  AdoNetConnectionStringSyntaxError,
  tokenizeAdoNetConnectionString,
} from '../adapters/connection-strings/tokenize-ado-net.ts';

const shared = new Map([
  ['server', 'host'],
  ['host', 'host'],
  ['port', 'port'],
  ['database', 'database'],
  ['user id', 'user'],
  ['userid', 'user'],
  ['uid', 'user'],
  ['username', 'user'],
  ['password', 'password'],
  ['pwd', 'password'],
]);

export function invalid(): never {
  throw new AdoNetConnectionStringSyntaxError();
}

/** Canonicalize keys before checking duplicates. Preserve quoted credentials byte for byte. */
export function readSettings(
  input: string,
  dialectKeys: ReadonlyMap<string, string>,
): Map<string, string> {
  if (typeof input !== 'string' || input.includes('\0') || !input.isWellFormed()) invalid();
  const settings = new Map<string, string>();
  for (const { key, value } of tokenizeAdoNetConnectionString(input)) {
    const field = shared.get(key) ?? dialectKeys.get(key);
    if (!field || settings.has(field)) invalid();
    settings.set(field, value);
  }
  return settings;
}

export function required(settings: ReadonlyMap<string, string>, name: string): string {
  const value = settings.get(name);
  if (value === undefined || (name !== 'password' && !value.trim())) invalid();
  return value;
}

export function port(value: string): number {
  const number = Number(value);
  if (!/^[0-9]+$/.test(value) || number < 1 || number > 65535) invalid();
  return number;
}

/** Accept one host. Remove IPv6 brackets for the driver's host field. */
export function host(value: string): string {
  if (value.includes(':')) {
    const bracketed = value.startsWith('[') ? value : '[' + value + ']';
    if (!/^\[[a-f\d:.]+\]$/i.test(bracketed) || !URL.canParse('http://' + bracketed)) invalid();
    return bracketed.slice(1, -1);
  }
  if (
    value.length > 253 ||
    value.split('.').some((label) => !/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label))
  ) invalid();
  return value;
}
