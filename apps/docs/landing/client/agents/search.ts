/** Finds functions by their name, their description and their module. */
import type { FunctionEntry } from '../../data/agents.ts';

export interface Indexed {
  readonly entry: FunctionEntry;
  /** The words of its name and of its description, in lower case. */
  readonly name: readonly string[];
  readonly text: readonly string[];
}

const LIMIT = 5;
/** A word in the name counts most, then a word in the description, then the module. */
const SCORES = {
  name: { word: 60, start: 45, inside: 25 },
  text: { word: 22, start: 16 },
  module: 10,
  /** A function with many words in its name is about something narrower. */
  extraWord: -3,
} as const;

/** Split at the ends of words and before the capitals of a name. */
export function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z\d]+/)
    .filter(Boolean);
}

export function indexFunctions(entries: readonly FunctionEntry[]): Indexed[] {
  return entries.map((entry) => ({ entry, name: wordsOf(entry[1]), text: wordsOf(entry[2]) }));
}

/** The best results for a text of one or more words. Each result has all of them. */
export function searchFunctions(entries: readonly Indexed[], text: string): Indexed[] {
  const asked = wordsOf(text);
  if (asked.length === 0) return [];
  return entries
    .map((found) => ({ found, score: scoreOf(found, asked) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.found.entry[1].length - b.found.entry[1].length)
    .slice(0, LIMIT)
    .map(({ found }) => found);
}

function scoreOf({ entry: [module, name], name: words, text }: Indexed, asked: string[]): number {
  // The functions that an app starts with come first.
  let score = /^define/.test(name) ? 24 : /^(?:create|use)/.test(name) ? 12 : 0;
  for (const word of asked) {
    const inName = words.includes(word)
      ? SCORES.name.word
      : words.some((other) => other.startsWith(word))
      ? SCORES.name.start
      : name.toLowerCase().includes(word)
      ? SCORES.name.inside
      : 0;
    const inText = text.includes(word)
      ? SCORES.text.word
      : text.some((other) => other.startsWith(word))
      ? SCORES.text.start
      : 0;
    const inModule = module.includes(word) ? SCORES.module : 0;
    if (!inName && !inText && !inModule) return 0;
    score += inName + inText + inModule;
  }
  return score + words.length * SCORES.extraWord;
}
