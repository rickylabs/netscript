const priority = { Symbol: 0, Command: 1, File: 1, Error: 2, Title: 3, Heading: 4, Text: 5 };
export interface Hit {
  kind: keyof typeof priority;
  name: string;
  page: string;
  url: string;
  summary: string;
  scope: string;
  keywords?: string;
  /** Where a page stands in its area, or what a symbol is. */
  place?: string;
  /** The level of a heading. */
  level?: number;
}

const VARIABLE_PART =
  /"[^"]*"|'[^']*'|services__\S+|\(https?\)|#[0-9a-f]{3,8}\b|(?:[a-z]:)?\/\S+|:\d+\b/gi;
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'which',
  'can',
  'i',
  'to',
  'from',
  'for',
  'of',
  'in',
  'on',
  'at',
  'is',
  'be',
  'not',
]);

export function normalizeError(message: string): string {
  return message
    .replace(/\r?\n\s*at\s+[\s\S]*$/, '')
    .replace(/\s*\(?\bat\s+(?:https?:\/\/|file:\/\/|(?:[a-z]:)?\/|\S+:\d+)[^)\n]*\)?/gi, '')
    .toLowerCase()
    .replace(VARIABLE_PART, '*')
    .replace(/\b(preset|theme|service|port|command|option):\s*[^\s,;)]+/g, '$1: *')
    .replace(/\s+/g, ' ')
    .trim();
}

function errorWords(normalized: string): string[] {
  return normalized
    .replace(/^error:\s*/, '')
    .split(/[^a-z0-9_-]+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function matchesError(
  hitName: string,
  queryPattern: string,
  queryWords: readonly string[],
): boolean {
  if (queryPattern.length <= 12) return false;
  const target = normalizeError(hitName);
  const stripLead = (s: string) => s.replace(/^error:\s*/, '');
  const a = stripLead(target);
  const b = stripLead(queryPattern);
  if (a === b || a.startsWith(b) || b.startsWith(a)) return true;
  if (queryWords.length < 3) return false;
  const targetWords = new Set(errorWords(target));
  const shared = queryWords.filter((w) => targetWords.has(w)).length;
  return shared >= 3 && shared / queryWords.length >= 0.8;
}

/**
 * Split an error message into [text, marked] segments so fixed words from a pasted
 * variant are underlined while substituted variable values stay unmarked.
 */
export function highlightErrorParts(
  hitName: string,
  query: string,
): readonly (readonly [string, boolean])[] | null {
  const queryWords = new Set(errorWords(normalizeError(query)));
  if (!queryWords.size) return null;
  const parts: [string, boolean][] = [];
  let markedAny = false;
  let last = 0;
  // Walk variable spans so quoted values, env vars, paths, and hex colors stay unmarked.
  const variableSpans: [number, number][] = [];
  for (const match of hitName.matchAll(VARIABLE_PART)) {
    if (match.index !== undefined) variableSpans.push([match.index, match.index + match[0].length]);
  }
  const insideVariable = (pos: number) =>
    variableSpans.some(([start, end]) => pos >= start && pos < end);
  for (const match of hitName.matchAll(/[A-Za-z0-9_-]+/g)) {
    const start = match.index ?? 0;
    const word = match[0];
    if (start > last) parts.push([hitName.slice(last, start), false]);
    const mark = !insideVariable(start) && queryWords.has(word.toLowerCase());
    if (mark) markedAny = true;
    parts.push([word, mark]);
    last = start + word.length;
  }
  if (last < hitName.length) parts.push([hitName.slice(last), false]);
  if (!markedAny) return null;
  // Merge adjacent runs of the same mark state (including spaces between two marked words).
  const merged: [string, boolean][] = [];
  for (const [text, mark] of parts) {
    const prev = merged.at(-1);
    if (prev && prev[1] === mark) prev[0] += text;
    else merged.push([text, mark]);
  }
  return merged;
}

/**
 * Whether the text search found a word of the query. Pagefind shortens a word that no page has, so
 * "zzz" also finds the name `z`.
 */
export function findsWord(excerpt: string, query: string): boolean {
  const starts = (query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.slice(0, 3));
  return Array.from(excerpt.matchAll(/<mark>(.*?)<\/mark>/gs))
    .some(([, found]) => starts.some((start) => found.toLowerCase().includes(start)));
}

export function rank(index: readonly Hit[], query: string): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/).filter((w) => !STOP_WORDS.has(w));
  const pattern = normalizeError(query);
  const queryErrorWords = errorWords(pattern);
  const scored: [number, Hit][] = [];
  for (const hit of index) {
    const name = readable(hit.name, q);
    let score: number;
    if (name === q || (hit.kind === 'Error' && matchesError(hit.name, pattern, queryErrorWords))) {
      score = priority[hit.kind];
    } else if (
      words.length && hit.keywords && words.every((w) => hit.keywords!.toLowerCase().includes(w))
    ) score = hit.scope === 'Guides' ? 4.5 : 5;
    // A page about the word stands before the names that begin with it.
    else if (hit.kind === 'Title' && wordStart(name, q)) score = 5.5;
    else if (name.startsWith(q)) score = 6;
    else if (name.includes(q)) score = 7;
    else if (
      q.length >= 6 && !q.includes(' ') && hit.kind === 'Title' &&
      (name + ' ' + hit.url).split(/[^a-z]+/).some((word) => missingLetter(q, word))
    ) score = 8;
    else continue;
    scored.push([score, hit]);
  }
  if (words.length > 1 && !index.some((hit) => readable(hit.name, q).includes(q))) {
    scored.push(...spreadWords(index, words));
  }
  const seen = new Set<string>();
  // Of two names that match alike, the one that ends with the word is about it.
  const ends = ({ name }: Hit) => Number(!wordEnd(readable(name, q), q));
  return scored.sort(([a, x], [b, y]) => a - b || ends(x) - ends(y)).flatMap(([, hit]) => {
    if (seen.has(hit.url)) return [];
    seen.add(hit.url);
    return [hit];
  });
}

/** A name as the query writes it: "fresh ui" also means `fresh-ui`. */
function readable(name: string, query: string): string {
  const text = name.toLowerCase();
  return query.includes(' ') ? text.replaceAll('-', ' ') : text;
}

/**
 * The hits of a question whose words stand in different places, such as "drizzle rls": each word is
 * in the name, on the page, in its place or in its sentence. They follow every other hit.
 */
function* spreadWords(index: readonly Hit[], words: readonly string[]): Generator<[number, Hit]> {
  for (const hit of index) {
    const name = hit.name.toLowerCase();
    const text = [name, hit.page, hit.place, hit.summary].join(' ').toLowerCase();
    if (!words.every((word) => text.includes(word))) continue;
    yield [10 - words.filter((word) => name.includes(word)).length / words.length, hit];
  }
}

/** Whether the name ends with the query as a whole word. */
function wordEnd(name: string, query: string): boolean {
  return name.endsWith(query) && wordStart(name.slice(-query.length - 1), query);
}

/** Whether a word of the name begins with the query. */
function wordStart(name: string, query: string): boolean {
  const start = name.indexOf(query);
  return start === 0 || (start > 0 && !/[\p{L}\p{N}]/u.test(name[start - 1]));
}

// A missing letter in a task word must never outrank a literal name.
function missingLetter(query: string, word: string): boolean {
  if (word.length !== query.length + 1) return false;
  let i = 0;
  while (i < query.length && query[i] === word[i]) i++;
  return query.slice(i) === word.slice(i + 1);
}
