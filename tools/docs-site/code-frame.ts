/** The frame of a block of code. The Markdown fences and the code component share it. */
import { codeFilename, LANGUAGE_LABELS } from './code-languages.ts';

const escape = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

const COPY =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">' +
  '<rect x="8.75" y="8.75" width="11.5" height="11.5" rx="3"/><path d="M15.25 5.9A2.4 2.4 0 0 0 12.85 3.75H6.15A2.4 2.4 0 0 0 3.75 6.15V12.85A2.4 2.4 0 0 0 5.9 15.25"/></svg>';

/** A line that turns back below itself. */
const WRAP =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">' +
  '<path d="M3.75 5.75H20.25M3.75 12H16.75A3.25 3.25 0 0 1 16.75 18.5H12.25M14.75 16L12.25 18.5L14.75 21M3.75 18.5H8.25"/></svg>';

const SHELL = new Set(['bash', 'sh', 'shell', 'powershell', 'ps1']);

export interface CodeFrame {
  readonly className: string;
  /** The path of the file, when there is one, the button that wraps lines and the one that copies. */
  readonly header: string;
}

/** `label` names a panel of tabs for a reader without script. */
export function codeFrame(
  source: string,
  language: string,
  filename?: string,
  label?: string,
): CodeFrame {
  const file = filename || codeFilename(source);
  const isCommand = !file && SHELL.has(language) && !source.trim().includes('\n');
  const what = file ?? (isCommand ? 'command' : `${LANGUAGE_LABELS[language] ?? language} code`);
  return {
    className: `ns-code-block${isCommand ? ' is-command' : ''}`,
    header: '<div class="ns-code-header" data-twin-ignore data-pagefind-ignore>' +
      (label ? `<span class="ns-code-label">${escape(label)}</span>` : '') +
      (file ? `<span class="ns-code-path">${escape(file)}</span>` : '') +
      // One command is a field with a single line, so there is nothing to wrap.
      (isCommand
        ? ''
        : '<button type="button" class="ns-wrap-btn js-only" data-code-wrap aria-pressed="false" ' +
          `aria-label="Wrap long lines" title="Wrap long lines">${WRAP}</button>`) +
      '<button type="button" class="ns-copy-btn js-only" data-code-copy aria-label="Copy ' +
      `${escape(what)}">${COPY}</button></div>`,
  };
}
