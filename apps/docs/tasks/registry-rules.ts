/** Layouts and parts of the registry components that no page of the documentation shows. */
const UNUSED = [
  /\[data-layout='chat'\]|__(?:session|composer|thread|rail|mobile-rail|sidebar-env|sidebar-footer|nav-divider|nav-count|nav-chevron)\b/,
  /\[data-sidebar-presentation='(?:top|collapsed)'\]|\[data-collapsible='icon'\]|\[data-variant='(?:floating|inset)'\]/,
  /\[data-side='right'\]|\.ns-sheet__(?:header|footer)|\[data-scope='sheet'\]\[data-part='(?:title|description)'\]/,
  /\.ns-card__(?:action|footer)|\.ns-card(?:\[data-variant='\w+'\])?\[data-(?:size|state)=/,
];

/** The parts of a list of selectors. A comma inside brackets does not end a selector. */
function selectorsOf(list: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of list) {
    if (char === '(' || char === '[') depth++;
    if (char === ')' || char === ']') depth--;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts;
}

/**
 * The rules of the registry that the documentation shows, from its minified CSS. The registry
 * repeats each colour of the theme in OKLCH, which the documentation does not need.
 */
export function usedRules(css: string): string {
  let result = '';
  let rest = css;
  for (let open = rest.indexOf('{'); open >= 0; open = rest.indexOf('{')) {
    let end = open + 1;
    for (let depth = 1; depth > 0 && end < rest.length; end++) {
      if (rest[end] === '{') depth++;
      if (rest[end] === '}') depth--;
    }
    // Declarations can stand before a nested rule.
    const start = rest.lastIndexOf(';', open) + 1;
    const prelude = rest.slice(start, open);
    const body = rest.slice(open + 1, end - 1);
    const selectors = prelude.startsWith('@')
      ? prelude.includes('(color:oklch') ? [] : [prelude]
      : selectorsOf(prelude).filter((selector) => !UNUSED.some((part) => part.test(selector)));
    const content = body.includes('{') ? usedRules(body) : body;
    result += rest.slice(0, start);
    if (selectors.length && content) result += selectors.join(',') + '{' + content + '}';
    rest = rest.slice(end);
  }
  return result + rest;
}
