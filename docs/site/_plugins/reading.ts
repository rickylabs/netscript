/**
 * Prepares a compiled article for reading on every width. It runs after the Markdown twins, so it
 * changes the page and never the text that an agent reads.
 */

/** Inline code up to this length never breaks, and neither does a phrase of a few words. */
const SHORT_NAME = 24;
const SHORT_PHRASE = 30;
/** A longer name always has its places to break. */
const LONG_NAME = 36;
/** A name between the two breaks only where its own line is narrower than the name. */
const STEPS = [27, 29, 31, LONG_NAME];

/** A table with more columns than this scrolls in a frame of its own. */
const MOST_COLUMNS = 3;

const ARROW = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4.5 12H19M13.2 6.2L19 12L13.2 17.8"></path></svg>';

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * Split a path after each slash, dot and bracket. An extension stays with its name, and the numbers
 * of a version stay together.
 */
function splitPath(name: string): string[] {
  const parts = name.match(/@[\w-]+\/[^/.(]+[/.(]?|\.{0,2}\/[^/.(]*[/.(]?|[^/.(]+[/.(]?|[/.(]/g) ??
    [name];
  return parts.reduce<string[]>((joined, part) => {
    const isExtension = /^(?:tsx?|json|mjs|css|md|sql)\b/.test(part) &&
      joined.at(-1)?.endsWith('.');
    const isVersion = /^\d/.test(part) && /\d\.$/.test(joined.at(-1) ?? '');
    if (isExtension || isVersion) joined[joined.length - 1] += part;
    else joined.push(part);
    return joined;
  }, []);
}

/** Split a part that is still long: a list after its commas, a name before its words. */
function splitPart(part: string): string[] {
  if (part.length <= SHORT_NAME) return [part];
  if (part.startsWith('@') && part.length > SHORT_PHRASE) {
    const name = part.indexOf('/') + 1;
    return [part.slice(0, name), ...splitPart(part.slice(name))];
  }
  const items = part.split(/(?<=[,|&={])/);
  if (items.length > 1) return items.flatMap(splitPart);
  return part.length > LONG_NAME ? part.split(/(?<=[a-z])(?=[A-Z])|(?<=[_-])(?=\w)/) : [part];
}

const join = (parts: string[]) => parts.map(escape).join('<wbr>');

/** The markup of one word of inline code with the places where it can break. */
export function breakName(name: string): string {
  if (name.length > LONG_NAME) {
    return splitPath(name).flatMap(splitPart).map((part) =>
      `<span class="w">${escape(part)}</span>`
    ).join('<wbr>');
  }
  if (name.length <= SHORT_NAME) return `<span class="w">${escape(name)}</span>`;
  const parts = splitPath(name);
  const step = STEPS.find((length) => name.length <= length);
  return `<span class="w k${step}">${
    join(parts.length > 1 ? parts : name.split(/(?<=[a-z])(?=[A-Z])|(?<=_)(?=\w)/))
  }</span>`;
}

/** The markup of inline code, or `undefined` when the text needs no help. */
export function breakCode(text: string): string | undefined {
  if (text.includes(' ') && text.length <= SHORT_PHRASE) {
    const step = text.length > SHORT_NAME && STEPS.find((length) => text.length <= length);
    return `<span class="w${step ? ' k' + step : ''}">${escape(text)}</span>`;
  }
  if (text.length <= SHORT_NAME && !/[^\w$]/.test(text)) return undefined;
  return text.split(' ').map(breakName).join(' ');
}

/** Add what the styles need: places to break, the heads of table cells, and drawn arrows. */
export function prepareReading(document: Document): void {
  const article = document.querySelector('.ns-prose');
  if (!article) return;

  for (const code of article.querySelectorAll('code, .ns-file-path__value')) {
    if (code.children.length || code.closest('pre, .ns-api-table__identity, .ns-api-table__type')) {
      continue;
    }
    const html = breakCode(code.textContent);
    if (html) code.innerHTML = html;
  }

  // The name of a component is one long word.
  const title = article.querySelector('h1');
  if (title && !title.children.length && /^\w{16,}$/.test(title.textContent)) {
    title.innerHTML = join(title.textContent.split(/(?<=[a-z])(?=[A-Z])/));
  }

  // On a phone, a row stands as a list, and each value has the name of its column beside it.
  for (
    const table of article.querySelectorAll(
      'table:not([class]), .ns-api-table[data-variant="generic"]',
    )
  ) {
    const heads = [...table.querySelectorAll('thead th')].map((head) => head.textContent.trim());
    if (!heads.length) continue;
    table.classList.add('stack');
    if (heads.length > MOST_COLUMNS) {
      const frame = document.createElement('div');
      frame.className = 'ns-table-frame';
      table.replaceWith(frame);
      frame.append(table);
    }
    for (const row of table.querySelectorAll('tbody tr')) {
      for (const [index, cell] of [...row.children].entries()) {
        if (!index || !heads[index]) continue;
        cell.setAttribute('data-label', heads[index]);
        const value = document.createElement('span');
        value.append(...cell.childNodes);
        cell.append(value);
      }
    }
  }

  for (const table of article.querySelectorAll('.ns-api-table[data-variant="object"]')) {
    const head = table.querySelector('th');
    if (head?.textContent === 'Name · Type') head.textContent = 'Name';
    for (const name of table.querySelectorAll('.ns-api-table__name')) {
      // Some tables name an idea and not an identifier. It is set as text.
      if (!name.textContent.trim().includes(' ') || /[(<{:&]/.test(name.textContent)) continue;
      name.classList.add('is-text');
      name.nextElementSibling?.classList.add('is-text');
    }
  }

  for (const arrow of article.querySelectorAll('.ns-card__arrow')) arrow.innerHTML = ARROW;

  for (const [index, link] of [...article.querySelectorAll('.ns-learning-path__link')].entries()) {
    const [number, label] = link.children;
    if (!number || !label) throw new Error(`Chapter ${index + 1} has no name`);
    number.textContent = String(Number(number.textContent));
    label.textContent = label.textContent.replace(/^\d+ · /, '');
  }
}
