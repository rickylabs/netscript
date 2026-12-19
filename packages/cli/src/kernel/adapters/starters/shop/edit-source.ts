/**
 * Replace one piece of a generated file.
 *
 * The starter edits files that the ordinary scaffold has just written. A missing piece means that
 * the scaffold changed, so the starter stops instead of writing a half-finished application.
 */
export function replaceOnce(source: string, before: string, after: string): string {
  const index = source.indexOf(before);
  if (index < 0) throw new Error(`The shop starter expects this text in the scaffold: ${before}`);
  const end = index + before.length;
  if (source.indexOf(before, end) >= 0) {
    throw new Error(`The shop starter expects this text only once in the scaffold: ${before}`);
  }
  return source.slice(0, index) + after + source.slice(end);
}

/** Replace the text from `start` up to, and without, `end`. */
export function replaceSection(
  source: string,
  start: string,
  end: string,
  replacement: string,
): string {
  const from = source.indexOf(start);
  const to = from < 0 ? -1 : source.indexOf(end, from + start.length);
  if (to < 0) {
    throw new Error(`The shop starter expects a section from "${start}" to "${end}".`);
  }
  return source.slice(0, from) + replacement + source.slice(to);
}

/** Replace everything from `start` to the end of the file. */
export function replaceToEnd(source: string, start: string, replacement: string): string {
  const from = source.indexOf(start);
  if (from < 0) throw new Error(`The shop starter expects this text in the scaffold: ${start}`);
  return source.slice(0, from) + replacement;
}
