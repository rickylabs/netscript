import type { Line } from './types.ts';

// Advance widths of Host Grotesk for the characters from space to tilde, in thousandths of an em.
// Reading them from a table keeps the build free of a browser.
// deno-fmt-ignore
const ADVANCE = [310,280,350,800,650,860,710,200,390,390,460,590,220,490,220,470,650,650,650,650,650,650,650,650,650,650,220,220,590,590,590,500,890,670,600,710,690,540,520,730,680,230,400,630,520,860,690,760,590,790,640,610,590,630,710,1010,640,640,540,390,470,390,590,670,400,560,600,550,600,560,330,620,570,210,210,530,210,900,570,580,600,600,380,500,360,540,550,810,570,590,470,390,230,390,590];

/** Width of a text in pixels at the given size. */
export function measure(text: string, size: number, mono = false): number {
  // Some screens draw the code font in whole pixels.
  if (mono) return text.length * Math.max(size * 0.62, Math.round(size * 0.61));
  let sum = 0;
  for (const char of text) sum += ADVANCE[char.charCodeAt(0) - 32] ?? 600;
  return sum / 1000 * size;
}

/** The sizes of the text in a drawing. The classes of the marks use the same names. */
export const SIZES = { title: 15, detail: 13, label: 13.5, group: 13.5 } as const;

/** Width of a line. The code font is wider, so it is a little smaller, but never below 13. */
export const lineWidth = (line: Line, size: number): number =>
  line.code ? measure(line.text, Math.max(13, size - 1), true) : measure(line.text, size);

function greedy(line: Line, size: number, width: number): Line[] {
  const out: Line[] = [];
  for (const word of line.text.split(' ')) {
    const last = out.at(-1);
    const longer = last && { ...last, text: `${last.text} ${word}` };
    if (longer && lineWidth(longer, size) <= width) out[out.length - 1] = longer;
    else out.push({ text: word, code: line.code });
  }
  return out;
}

/** Every way to put the words on `count` lines that fit. */
function* splits(words: readonly string[], count: number): Generator<string[]> {
  if (count === 1) return yield [words.join(' ')];
  for (let n = 1; n <= words.length - count + 1; n++) {
    for (const rest of splits(words.slice(n), count - 1)) {
      yield [words.slice(0, n).join(' '), ...rest];
    }
  }
}

/** Break a line that is wider than `width` into lines of about the same length. */
export function wrap(line: Line, size: number, width: number): Line[] {
  // A name from code keeps its line as long as it sticks out only a little.
  if (line.code && lineWidth(line, size) <= width * 1.2) return [line];
  const lines = greedy(line, size, width);
  if (lines.length === 1) return lines;
  const cost = (texts: string[]): number => {
    const long = texts.map((text) => lineWidth({ ...line, text }, size));
    if (Math.max(...long) > width) return Infinity;
    // A break after a comma reads better than one before a bracket or beside a sign.
    return texts.slice(1).reduce((sum, next, i) => {
      if (/[,;:]$/.test(texts[i])) return sum - 130;
      return /^[(/+&→]/.test(next) || /[/+&→]$/.test(texts[i]) ? sum + 60 : sum;
    }, Math.max(...long) - Math.min(...long));
  };
  let best: string[] | undefined;
  for (const texts of splits(line.text.split(' '), lines.length)) {
    if (cost(texts) < (best ? cost(best) : Infinity)) best = texts;
  }
  return best?.map((text) => ({ ...line, text })) ?? lines;
}
