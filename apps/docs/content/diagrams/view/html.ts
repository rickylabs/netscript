/** The small pieces of HTML that every view of a diagram uses. */
import type { Line } from '../types.ts';

export const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** A line of a label. A name from code is set as code. */
export const words = (line: Line): string =>
  line.code ? `<code>${escapeHtml(line.text)}</code>` : escapeHtml(line.text);

export const classes = (...names: (string | false | undefined)[]): string =>
  `class="${names.filter(Boolean).join(' ')}"`;
