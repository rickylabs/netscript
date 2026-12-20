// Advance widths of Host Grotesk for the characters from space to tilde, in thousandths of an em.
// Reading them from a table keeps the build free of a browser.
// deno-fmt-ignore
const ADVANCE = [310,280,350,800,650,860,710,200,390,390,460,590,220,490,220,470,650,650,650,650,650,650,650,650,650,650,220,220,590,590,590,500,890,670,600,710,690,540,520,730,680,230,400,630,520,860,690,760,590,790,640,610,590,630,710,1010,640,640,540,390,470,390,590,670,400,560,600,550,600,560,330,620,570,210,210,530,210,900,570,580,600,600,380,500,360,540,550,810,570,590,470,390,230,390,590];

/** Width of a text in pixels at the given size. */
export function measure(text: string, size: number, mono = false): number {
  if (mono) return text.length * size * 0.6;
  let sum = 0;
  for (const char of text) sum += ADVANCE[char.charCodeAt(0) - 32] ?? 600;
  return sum / 1000 * size;
}
